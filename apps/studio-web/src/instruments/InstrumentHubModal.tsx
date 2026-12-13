import React, { useMemo, useRef, useState } from "react";
import type { TrackLayer } from "@omp/core";
import { auditionCustomInstrument, getSharedAudioContext } from "../audio-engine.js";
import {
  INSTRUMENT_CATEGORIES,
  SAMPLE_INSTRUMENT_CATALOG,
  type InstrumentCategoryId,
} from "../sample-bank.js";
import {
  formatSf2InstrumentId,
  listLoadedSf2Banks,
  registerSf2File,
  removeLoadedSf2Bank,
} from "../sf2-loader.js";
import {
  detectAudioWorkletIsolationReadiness,
  formatSfzInstrumentId,
  listLoadedSfzInstruments,
  registerSfzFolderFiles,
  removeLoadedSfzInstrument,
} from "../sfz-loader.js";

export interface InstrumentHubModalProps {
  open: boolean;
  externalSf2BankId?: string;
  layers: TrackLayer[];
  initialTargetLayerId: string;
  onClose: () => void;
  onAssignInstrument: (layerId: string, instrumentId: string | undefined, displayName: string) => void;
  onToast: (msg: string) => void;
}

export function InstrumentHubModal(props: InstrumentHubModalProps) {
  const { open, externalSf2BankId, layers, initialTargetLayerId, onClose, onAssignInstrument, onToast } = props;
  const [hubTab, setHubTab] = useState<"gm" | "sf2" | "sfz">("gm");
  const [targetLayerId, setTargetLayerId] = useState<string>(initialTargetLayerId);
  const [category, setCategory] = useState<InstrumentCategoryId | "all">("all");
  const [search, setSearch] = useState<string>("");
  const [auditioningId, setAuditioningId] = useState<string | null>(null);
  const [sf2Version, setSf2Version] = useState<number>(0);
  const [sf2Loading, setSf2Loading] = useState<boolean>(false);
  const [sfzVersion, setSfzVersion] = useState<number>(0);
  const [sfzLoading, setSfzLoading] = useState<boolean>(false);
  const [dragActive, setDragActive] = useState<boolean>(false);
  const sf2InputRef = useRef<HTMLInputElement | null>(null);
  const sfzInputRef = useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (open && initialTargetLayerId) {
      setTargetLayerId(initialTargetLayerId);
    }
  }, [open, initialTargetLayerId]);

  React.useEffect(() => {
    if (externalSf2BankId) {
      setHubTab("sf2");
      setSearch("");
    }
  }, [externalSf2BankId]);

  const activeTarget = layers.find((l) => l.id === targetLayerId) ?? layers[0];

  const filteredGm = useMemo(() => {
    const q = search.trim().toLowerCase();
    return SAMPLE_INSTRUMENT_CATALOG.filter((item) => {
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.englishName.toLowerCase().includes(q) ||
        item.desc.toLowerCase().includes(q)
      );
    });
  }, [category, search]);

  const sf2Banks = useMemo(() => {
    void sf2Version;
    const banks = listLoadedSf2Banks();
    const externalBank = banks.find((bank) => bank.id === externalSf2BankId);
    return externalBank ? [externalBank, ...banks.filter((bank) => bank !== externalBank)] : banks;
  }, [sf2Version, externalSf2BankId]);

  const sfzInstruments = useMemo(() => {
    void sfzVersion;
    return listLoadedSfzInstruments();
  }, [sfzVersion]);

  const isolationStatus = useMemo(() => detectAudioWorkletIsolationReadiness(), []);

  if (!open || !activeTarget) return null;

  async function handleAudition(instrumentId: string) {
    setAuditioningId(instrumentId);
    try {
      await auditionCustomInstrument(instrumentId);
    } catch (err) {
      onToast(`⚠️ 试听失败：${(err as Error).message}`);
    } finally {
      window.setTimeout(() => {
        setAuditioningId((cur) => (cur === instrumentId ? null : cur));
      }, 950);
    }
  }

  async function handleSf2Files(files: FileList | File[]) {
    const sf2Files = Array.from(files).filter((f) => /\.sf2$/i.test(f.name));
    if (sf2Files.length === 0) {
      onToast("⚠️ 请选择后缀为 .sf2 的 SoundFont 2 音源文件");
      return;
    }
    setSf2Loading(true);
    try {
      for (const file of sf2Files) {
        const bank = await registerSf2File(file);
        setSf2Version((v) => v + 1);
        setHubTab("sf2");
        onToast(`📦 已载入 SF2 音源库「${bank.name}」（共 ${bank.presets.length} 个乐器预设）`);
      }
    } catch (err) {
      onToast(`⚠️ SF2 解析失败：${(err as Error).message}`);
    } finally {
      setSf2Loading(false);
    }
  }

  async function handleSfzFiles(files: FileList | File[]) {
    if (!files || files.length === 0) return;
    setSfzLoading(true);
    try {
      const ctx = getSharedAudioContext();
      const loadedList = await registerSfzFolderFiles(files, ctx);
      setSfzVersion((v) => v + 1);
      setHubTab("sfz");
      const first = loadedList[0];
      if (first) {
        onToast(
          `🎼 已载入 ${loadedList.length} 个 SFZ 音色（如「${first.name}」：${first.regions.length} 键区，${first.loadedSampleCount} 采样就绪）`,
        );
      }
    } catch (err) {
      onToast(`⚠️ SFZ 载入失败：${(err as Error).message}`);
    } finally {
      setSfzLoading(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div>
            <strong style={{ fontSize: 15.5, color: "#f8fafc" }}>
              🎻 真实乐器与 SF2 外部音源库
            </strong>
            <div style={{ fontSize: 11.5, color: "var(--muted)", marginTop: 2 }}>
              36 种开箱即用真实采样（FluidR3_GM · CC-BY-3.0）+ 支持直接拖入任意外部 .sf2 免费音源
            </div>
          </div>
          <button className="btn" onClick={onClose}>
            ✕ 关闭
          </button>
        </div>

        {/* Target Track Selector + Sub-Tabs */}
        <div className="modal-toolbar">
          <div className="seg">
            <button className={hubTab === "gm" ? "active" : ""} onClick={() => setHubTab("gm")}>
              🎻 内置 36 种真实乐器
            </button>
            <button className={hubTab === "sf2" ? "active" : ""} onClick={() => setHubTab("sf2")}>
              📦 导入 .sf2 {sf2Banks.length > 0 ? `(${sf2Banks.length})` : ""}
            </button>
            <button className={hubTab === "sfz" ? "active" : ""} onClick={() => setHubTab("sfz")}>
              🎼 导入 .sfz 音色包 {sfzInstruments.length > 0 ? `(${sfzInstruments.length})` : ""}
            </button>
          </div>

          <div className="row" style={{ gap: 7 }}>
            <span style={{ fontSize: 11.5, color: "var(--muted)" }}>装配到音轨：</span>
            <select
              className="select"
              style={{ fontSize: 12, padding: "4px 9px" }}
              value={activeTarget.id}
              onChange={(e) => setTargetLayerId(e.target.value)}
            >
              {layers.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
            {activeTarget.instrumentId && (
              <button
                className="btn"
                style={{ fontSize: 11, padding: "4px 8px" }}
                onClick={() => onAssignInstrument(activeTarget.id, undefined, "恢复跟随全局音色")}
              >
                恢复默认
              </button>
            )}
          </div>
        </div>

        {hubTab === "gm" ? (
          <>
            <div className="modal-filters">
              <div className="quick-chips" style={{ flex: 1 }}>
                <button
                  className={`quick-preset-chip ${category === "all" ? "chip-selected" : ""}`}
                  onClick={() => setCategory("all")}
                >
                  全部 ({SAMPLE_INSTRUMENT_CATALOG.length})
                </button>
                {INSTRUMENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    className={`quick-preset-chip ${category === cat.id ? "chip-selected" : ""}`}
                    onClick={() => setCategory(cat.id)}
                  >
                    {cat.icon} {cat.label}
                  </button>
                ))}
              </div>
              <input
                className="input"
                style={{ width: 190, fontSize: 12 }}
                placeholder="搜乐器，如 八音盒 / 吉他 / 管风琴..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </div>

            <div className="modal-grid">
              {filteredGm.map((item) => {
                const fullId = `gm:${item.id}`;
                const isEquipped = activeTarget.instrumentId === fullId;
                const isAud = auditioningId === fullId;
                return (
                  <div key={item.id} className={`inst-card ${isEquipped ? "equipped" : ""}`}>
                    <div>
                      <div className="inst-card-top">
                        <strong>
                          {item.icon} {item.name}
                        </strong>
                        {isEquipped && <span className="inst-equipped-tag">当前已装</span>}
                      </div>
                      <div className="inst-en">{item.englishName}</div>
                      <div className="inst-desc">{item.desc}</div>
                    </div>
                    <div className="row" style={{ gap: 6, marginTop: 8 }}>
                      <button
                        className="btn"
                        style={{ flex: 1, justifyContent: "center", fontSize: 11.5 }}
                        onClick={() => void handleAudition(fullId)}
                      >
                        {isAud ? "🔊 试听中..." : "▶ 试听"}
                      </button>
                      <button
                        className={`btn ${isEquipped ? "btn-gold" : "btn-primary"}`}
                        style={{ flex: 1, justifyContent: "center", fontSize: 11.5 }}
                        onClick={() => {
                          onAssignInstrument(activeTarget.id, fullId, item.name);
                          void handleAudition(fullId);
                        }}
                      >
                        {isEquipped ? "✓ 已装配" : "装到此轨"}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : hubTab === "sfz" ? (
          <div className="sf2-pane">
            <div className="alert" style={{ marginBottom: 10, fontSize: 12 }}>
              <strong>
                {isolationStatus.wasmSfizzReady
                  ? "🟢 COOP/COEP + AudioWorklet 跨源隔离已就绪（Sfizz WASM Ready）"
                  : "🟡 纯前端 WebAudio SFZ 多力度采样引擎（跨源隔离未开启时自动运行）"}
              </strong>
              <div style={{ color: "var(--muted)", marginTop: 3 }}>{isolationStatus.hint}</div>
            </div>

            <div className="sf2-dropzone" onClick={() => sfzInputRef.current?.click()}>
              <input
                ref={sfzInputRef}
                type="file"
                multiple
                accept=".sfz,.wav,.ogg,.flac,.mp3"
                style={{ display: "none" }}
                onChange={(e) => {
                  if (e.target.files?.length) void handleSfzFiles(e.target.files);
                  e.target.value = "";
                }}
              />
              <div style={{ fontSize: 22 }}>🎼</div>
              <strong style={{ fontSize: 13.5 }}>
                {sfzLoading
                  ? "⏳ 正在解析 SFZ 键区与多力度层采样..."
                  : "点击选择本地开源 SFZ 文件及配套 WAV/OGG 采样（支持 VSCO 2 / Salamander / VCSL）"}
              </strong>
              <div style={{ fontSize: 11.5, color: "var(--muted)" }}>
                支持 <code>&lt;control&gt;</code>、<code>#define</code>、<code>lokey/hikey</code>、<code>lovel/hivel</code> 多力度层与 48kHz WAV 导出
              </div>
            </div>

            {sfzInstruments.length > 0 && (
              <div className="sf2-banks-list">
                {sfzInstruments.map((inst) => {
                  const fullId = formatSfzInstrumentId(inst.id);
                  const isEquipped = activeTarget.instrumentId === fullId;
                  return (
                    <div key={inst.id} className="sf2-bank-card">
                      <div className="sf2-bank-head">
                        <div>
                          <strong>🎼 {inst.name}</strong>
                          <span style={{ fontSize: 11, color: "var(--muted)", marginLeft: 8 }}>
                            {inst.regions.length} 键区 · {inst.loadedSampleCount}/{inst.uniqueSamplePaths.length} 采样已载入
                          </span>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <button className="gear-btn" onClick={() => void handleAudition(fullId)}>
                            ▶ 试听
                          </button>
                          <button
                            className="gear-btn"
                            style={{
                              color: isEquipped ? "#fbbf24" : "#bae6fd",
                              background: isEquipped ? "rgba(245,158,11,0.18)" : "rgba(56,189,248,0.14)",
                            }}
                            onClick={() => {
                              onAssignInstrument(activeTarget.id, fullId, `${inst.name} (SFZ)`);
                              void handleAudition(fullId);
                            }}
                          >
                            {isEquipped ? "已装" : "装配"}
                          </button>
                          <button
                            className="gear-btn"
                            onClick={() => {
                              removeLoadedSfzInstrument(inst.id);
                              setSfzVersion((v) => v + 1);
                              onToast(`🗑️ 已卸载 SFZ「${inst.name}」`);
                            }}
                          >
                            卸载
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : (
          <div className="sf2-pane">
            <input
              ref={sf2InputRef}
              type="file"
              accept=".sf2"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files?.length) void handleSf2Files(e.target.files);
                e.target.value = "";
              }}
            />

            <div
              className={`sf2-dropzone ${dragActive ? "active" : ""}`}
              onClick={() => sf2InputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) void handleSf2Files(e.dataTransfer.files);
              }}
            >
              <strong style={{ fontSize: 14, color: "#f8fafc" }}>
                {sf2Loading ? "⏳ 正在解析 SoundFont 2 (.sf2) 采样区..." : "📦 点击或拖入任意 .sf2 免费音源文件"}
              </strong>
              <span style={{ fontSize: 12, color: "var(--muted)" }}>
                纯本地浏览器内存解析（绝不上传服务器），支持多音区采样与原生循环延音，实时试听与 48kHz WAV 导出全部生效！
              </span>
              <div className="row" style={{ justifyContent: "center", gap: 10, marginTop: 4 }} onClick={(e) => e.stopPropagation()}>
                <a
                  href="https://wangshubianqu.com/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="quick-link-btn"
                >
                  去汪叔音频软件情报找免费 SF2 音源 ↗
                </a>
                <a
                  href="https://musical-artifacts.com/artifacts?formats=sf2"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="quick-link-btn"
                >
                  Musical Artifacts 开源 SF2 仓库 ↗
                </a>
              </div>
            </div>

            {sf2Banks.length === 0 ? (
              <div className="alert" style={{ textAlign: "center", color: "var(--muted)" }}>
                还没有导入外部 .sf2 文件。把你在网上下载的任意免费钢琴、古风二胡/琵琶、管弦或电音 .sf2 文件拖到上方即可立即演奏！
              </div>
            ) : (
              <div className="sf2-banks-list">
                {sf2Banks.map((bank) => {
                  const q = search.trim().toLowerCase();
                  const visiblePresets = bank.presets.filter(
                    (p) => !q || p.name.toLowerCase().includes(q),
                  );
                  return (
                    <div key={bank.id} className="sf2-bank-card">
                      <div className="row" style={{ justifyContent: "space-between", marginBottom: 8 }}>
                        <div>
                          <strong style={{ fontSize: 13.5 }}>📦 {bank.name}</strong>
                          <span style={{ fontSize: 11.5, color: "var(--muted)", marginLeft: 8 }}>
                            {bank.fileName} · {bank.presets.length} 个乐器预设 · {bank.samples.length} 条采样
                          </span>
                        </div>
                        <div className="row" style={{ gap: 6 }}>
                          <input
                            className="input"
                            style={{ width: 150, fontSize: 11.5, padding: "4px 8px" }}
                            placeholder="筛选预设名..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                          />
                          <button
                            className="gear-btn"
                            onClick={() => {
                              removeLoadedSf2Bank(bank.id);
                              setSf2Version((v) => v + 1);
                              onToast(`🗑️ 已卸载 SF2「${bank.name}」`);
                            }}
                          >
                            卸载
                          </button>
                        </div>
                      </div>
                      <div className="sf2-preset-grid">
                        {visiblePresets.slice(0, 80).map((preset) => {
                          const fullId = formatSf2InstrumentId(bank.id, preset.presetIndex);
                          const isEquipped = activeTarget.instrumentId === fullId;
                          return (
                            <div key={fullId} className={`sf2-preset-row ${isEquipped ? "equipped" : ""}`}>
                              <span className="sf2-preset-name" title={preset.name}>
                                <code>
                                  {String(preset.bank).padStart(3, "0")}:{String(preset.program).padStart(3, "0")}
                                </code>{" "}
                                {preset.name}
                              </span>
                              <div className="row" style={{ gap: 4, flexShrink: 0 }}>
                                <button
                                  className="gear-btn"
                                  onClick={() => void handleAudition(fullId)}
                                >
                                  ▶
                                </button>
                                <button
                                  className="gear-btn"
                                  style={{
                                    color: isEquipped ? "#fbbf24" : "#bae6fd",
                                    background: isEquipped ? "rgba(245,158,11,0.18)" : "rgba(56,189,248,0.14)",
                                  }}
                                  onClick={() => {
                                    onAssignInstrument(activeTarget.id, fullId, preset.name);
                                    void handleAudition(fullId);
                                  }}
                                >
                                  {isEquipped ? "已装" : "装配"}
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
