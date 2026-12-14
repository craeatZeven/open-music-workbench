import { Buffer } from "node:buffer";
import type { Readable, Writable } from "node:stream";
import { createDawTools, DawToolError, type DawToolOptions } from "./daw-tools.js";

type Frame = "line" | "length";
type Id = string | number | null;
type Message = Record<string, unknown>;
const supported = ["2025-03-26", "2024-11-05"];
const maxFrame = 8 * 1024 * 1024;
const headerEnd = Buffer.from("\r\n\r\n");

export interface DawMcpServerOptions extends DawToolOptions {
  input?: Readable;
  output?: Writable;
  stderr?: Writable;
}

function object(value: unknown): value is Message {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function createDawMcpServer(options: DawMcpServerOptions = {}) {
  const { input = process.stdin, output = process.stdout, stderr = process.stderr } = options;
  const tools = createDawTools(options);
  let buffer = Buffer.alloc(0);
  let length: number | undefined;
  let chain = Promise.resolve();
  let closed = false;

  async function write(frame: Frame, message: object) {
    const body = JSON.stringify(message);
    const data = frame === "line" ? body + "\n" : "Content-Length: " + Buffer.byteLength(body) + "\r\n\r\n" + body;
    await new Promise<void>((resolve, reject) => output.write(data, (error) => error ? reject(error) : resolve()));
  }

  function rpcError(id: Id, code: number, message: string) {
    return { jsonrpc: "2.0", id, error: { code, message } };
  }

  async function dispatch(message: unknown) {
    if (!object(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string" ||
        (Object.hasOwn(message, "id") && message.id !== null &&
          typeof message.id !== "number" && typeof message.id !== "string")) {
      return rpcError(null, -32600, "Invalid request");
    }
    if (!Object.hasOwn(message, "id")) return undefined;
    const id = message.id as Id;
    const params = message.params;
    const result = (value: object) => ({ jsonrpc: "2.0", id, result: value });
    switch (message.method) {
      case "initialize": {
        if (!object(params) || typeof params.protocolVersion !== "string") {
          return rpcError(id, -32602, "initialize requires protocolVersion");
        }
        return result({
          protocolVersion: supported.includes(params.protocolVersion) ? params.protocolVersion : supported[0],
          capabilities: { tools: {} }, serverInfo: { name: "omp-daw-mcp", version: "0.1.0" },
        });
      }
      case "ping":
        return result({});
      case "tools/list":
        return result({ tools: tools.list });
      case "tools/call": {
        if (!object(params) || typeof params.name !== "string") {
          return rpcError(id, -32602, "tools/call requires a tool name");
        }
        try {
          const value = await tools.call(params.name, params.arguments === undefined ? {} : params.arguments);
          return result({ content: [{ type: "text", text: JSON.stringify(value) }] });
        } catch (error) {
          if (error instanceof DawToolError && error.code === "UNKNOWN_TOOL") return rpcError(id, -32602, error.message);
          const code = error instanceof DawToolError ? error.code : "TOOL_FAILED";
          const text = JSON.stringify({ code, message: error instanceof Error ? error.message : String(error),
            details: error instanceof DawToolError ? error.details : undefined });
          return result({ isError: true, content: [{ type: "text", text }] });
        }
      }
      default:
        return rpcError(id, -32601, "Method not found");
    }
  }

  function report(error: unknown) {
    stderr.write("[omp-daw-mcp] " + String(error) + "\n");
  }

  function enqueue(frame: Frame, body?: Buffer) {
    chain = chain.then(async () => {
      let message: unknown;
      try {
        if (!body) throw new Error("Malformed frame");
        message = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
      } catch {
        await write(frame, rpcError(null, -32700, "Parse error"));
        return;
      }
      if (Array.isArray(message) && message.length) {
        const responses = [];
        for (const item of message) {
          const response = await dispatch(item);
          if (response) responses.push(response);
        }
        if (responses.length) await write(frame, responses);
      } else {
        const response = await dispatch(message);
        if (response) await write(frame, response);
      }
    }).catch(report);
  }

  function receive(chunk: Buffer | string) {
    buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    while (buffer.length) {
      if (length !== undefined) {
        if (buffer.length < length) return;
        const body = buffer.subarray(0, length);
        buffer = buffer.subarray(length);
        length = undefined;
        enqueue("length", body);
        continue;
      }

      if (buffer[0] === 67 || buffer[0] === 99) {
        const boundary = buffer.indexOf(headerEnd);
        if (boundary < 0 && buffer.length <= 8192) return;
        if (boundary >= 0 && boundary <= 8192) {
          const headers = buffer.subarray(0, boundary).toString("ascii").split("\r\n");
          const sizes = headers.filter((header) => /^content-length:/i.test(header));
          const match = sizes[0]?.match(/^content-length:\s*(\d+)\s*$/i);
          const size = match ? Number(match[1]) : -1;
          buffer = buffer.subarray(boundary + headerEnd.length);
          if (sizes.length === 1 && size >= 1 && size <= maxFrame) {
            length = size;
            continue;
          }
          enqueue("length");
          continue;
        }
      }

      const newline = buffer.indexOf(10);
      if (newline < 0) {
        if (buffer.length > maxFrame) {
          buffer = Buffer.alloc(0);
          enqueue("line");
        }
        return;
      }
      const body = buffer.subarray(0, newline);
      buffer = buffer.subarray(newline + 1);
      if (body.length > maxFrame) enqueue("line");
      else if (body.toString("utf8").trim()) enqueue("line", body);
    }
  }

  function close() {
    if (!closed) {
      closed = true;
      input.off("data", receive);
      input.off("end", onEnd);
      input.off("error", report);
    }
    return chain;
  }

  function onEnd() {
    if (length !== undefined) enqueue("length");
    else if (buffer.toString("utf8").trim()) enqueue("line", buffer);
    buffer = Buffer.alloc(0);
    void close();
  }

  input.on("data", receive);
  input.on("end", onEnd);
  input.on("error", report);
  return { close };
}
