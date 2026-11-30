import { randomBytes } from "node:crypto";
import path from "node:path";
import type { FastifyRequest, FastifyReply } from "fastify";

export function generateSessionToken(): string {
  return randomBytes(24).toString("hex");
}

const ALLOWED_HOST_PATTERNS = [
  /^127\.0\.0\.1(:\d+)?$/i,
  /^localhost(:\d+)?$/i,
];

const ALLOWED_ORIGIN_PATTERNS = [
  /^http:\/\/127\.0\.0\.1(:\d+)?$/i,
  /^http:\/\/localhost(:\d+)?$/i,
];

/**
 * Enforces local security baseline (Section 2.1):
 * - Rejects non-local Host headers (DNS Rebinding defense)
 * - Rejects cross-origin browser requests outside localhost/127.0.0.1
 * - Requires X-OMP-Token on mutating API routes
 */
export function enforceLocalSandboxSecurity(
  req: FastifyRequest,
  reply: FastifyReply,
  expectedToken: string,
): boolean {
  const host = req.headers.host ?? "";
  if (!ALLOWED_HOST_PATTERNS.some((re) => re.test(host))) {
    reply.code(403).send({ error: "Forbidden Host header (DNS Rebinding protection)" });
    return false;
  }

  const origin = req.headers.origin;
  if (origin && !ALLOWED_ORIGIN_PATTERNS.some((re) => re.test(origin))) {
    reply.code(403).send({ error: "Forbidden Origin header" });
    return false;
  }

  const isMutating = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method);
  if (isMutating && req.url.startsWith("/api/")) {
    const provided = req.headers["x-omp-token"];
    if (provided !== expectedToken) {
      reply.code(401).send({ error: "Invalid or missing X-OMP-Token session header" });
      return false;
    }
  }

  return true;
}

/**
 * Strictly confines file access inside the authorized song/workspace root directory,
 * blocking `..` traversal and cross-drive escapes on Windows.
 */
export function resolveSafeSubpath(rootDir: string, relativeTarget: string): string {
  const resolvedRoot = path.resolve(rootDir);
  const resolvedTarget = path.resolve(resolvedRoot, relativeTarget);
  const rel = path.relative(resolvedRoot, resolvedTarget);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`Sandbox path traversal blocked: ${relativeTarget}`);
  }
  return resolvedTarget;
}
