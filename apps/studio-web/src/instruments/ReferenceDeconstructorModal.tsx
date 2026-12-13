import React, { useEffect, useRef, useState } from "react";
import {
  ALL_GENRE_MAP,
  analyzeReferenceMidi,
  analyzeReferenceProject,
  type LayerRole,
  type MusicalMode,
  type OmpProject,
  type ReferenceAnalysisReport,
} from "@omp/core";

interface ReferenceDeconstructorModalProps {
  project: OmpProject;
  canApply: boolean;
  onClose: () => void;
  onApplyReferenceOriginal: (report: ReferenceAnalysisReport) => string | void;
}

const MODE_NAMES: Record<MusicalMode, string> = {
  major: "大调",
  minor: "小调",
  dorian: "多利亚",
  lydian: "利底亚",
  phrygian: "弗里吉亚",
  mixolydian: "混合利底亚",
  "pentatonic-major": "大调五声",
  "pentatonic-minor": "小调五声",
  "harmonic-minor": "和声小调",
  "phrygian-dominant": "属弗里吉亚",
  "miyako-bushi": "都节音阶",
};

const ROLE_NAMES: Record<LayerRole, string> = {
  melody: "主旋律",
  harmony: "和声",
  bass: "低音",
  drums: "打击",
};

const DRUM_ROWS = [
  ["kick", "Kick"],
  ["snare", "Snare"],
  ["hat", "Hi-Hat"],
] as const;

const CHORDS_PER_PAGE = 16;

interface MidiPattern {
  offset: number;
  length: number;
}

interface MidiPatternFile {
  name: string;
  bytes: Uint8Array;
  patterns: MidiPattern[];
}

function readMidiPatterns(bytes: Uint8Array): MidiPattern[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 14 || view.getUint32(0) !== 0x4d546864 || view.getUint16(8) !== 2) return [];

  // Type 2 stores independent sequences, so analyze one MTrk at a time.
  const headerLength = view.getUint32(4);
  const trackCount = view.getUint16(10);
  if (headerLength < 6 || trackCount === 0) throw new Error("MIDI Type 2 文件头无效。");
  const patterns: MidiPattern[] = [];
  for (let offset = 8 + headerLength; offset + 8 <= bytes.length && patterns.length < trackCount;) {
    const length = 8 + view.getUint32(offset + 4);
    if (offset + length > bytes.length) throw new Error("MIDI Type 2 数据块不完整。");
    if (view.getUint32(offset) === 0x4d54726b) patterns.push({ offset, length });
    offset += length;
  }
  if (patterns.length !== trackCount) throw new Error("MIDI Type 2 文件缺少轨道数据。");
  return patterns;
}

function analyzeMidiPattern(file: MidiPatternFile, index: number): ReferenceAnalysisReport {
  const { offset, length } = file.patterns[index]!;
  const midi = new Uint8Array(14 + length);
  midi.set(file.bytes.subarray(0, 14));
  const header = new DataView(midi.buffer);
  header.setUint32(4, 6);
  header.setUint16(8, 0);
  header.setUint16(10, 1);
  midi.set(file.bytes.subarray(offset, offset + length), 14);
  return analyzeReferenceMidi(midi, file.name);
}

export function ReferenceDeconstructorModal({
  project,
  canApply,
  onClose,
  onApplyReferenceOriginal,
}: ReferenceDeconstructorModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const analysisRequest = useRef(0);
  const [report, setReport] = useState<ReferenceAnalysisReport | null>(null);
  const [patternFile, setPatternFile] = useState<MidiPatternFile | null>(null);
  const [patternIndex, setPatternIndex] = useState(0);
  const [chordPage, setChordPage] = useState(0);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [composeError, setComposeError] = useState("");

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  async function analyze(file?: File) {
    const request = ++analysisRequest.current;
    setBusy(true);
    setReport(null);
    setPatternFile(null);
    setPatternIndex(0);
    setChordPage(0);
    setError("");
    setComposeError("");
    try {
      if (!file) {
        setReport(analyzeReferenceProject(project));
        return;
      }
      if (!/\.mid$/i.test(file.name)) throw new Error("请选择 .mid 文件。");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (analysisRequest.current !== request) return;
      const patterns = readMidiPatterns(bytes);
      if (patterns.length) {
        const nextFile = { name: file.name, bytes, patterns };
        setPatternFile(nextFile);
        setReport(analyzeMidiPattern(nextFile, 0));
      } else {
        setReport(analyzeReferenceMidi(bytes, file.name));
      }
    } catch (err) {
      if (analysisRequest.current === request) setError(err instanceof Error ? err.message : "参考曲分析失败。");
    } finally {
      if (analysisRequest.current === request) setBusy(false);
    }
  }

  function selectPattern(index: number) {
    if (!patternFile) return;
    setPatternIndex(index);
    setChordPage(0);
    setReport(null);
    setError("");
    setComposeError("");
    try {
      setReport(analyzeMidiPattern(patternFile, index));
    } catch (err) {
      setError(err instanceof Error ? err.message : "MIDI 序列分析失败。");
    }
  }

  const genre = report ? ALL_GENRE_MAP[report.closestGenreId] : null;
  const chordStart = chordPage * CHORDS_PER_PAGE;
  const chordEnd = Math.min(chordStart + CHORDS_PER_PAGE, report?.chords.length ?? 0);

  return (
    <dialog ref={dialogRef} className="reference-modal" aria-labelledby="reference-title" onClose={onClose}>
      <header className="reference-head">
        <div>
          <h2 id="reference-title">参考歌拆解</h2>
          <p>看清和声、律动与段落，再用骨架写一首新曲。</p>
        </div>
        <button type="button" className="btn" onClick={() => dialogRef.current?.close()}>关闭</button>
      </header>

      <div className="reference-body">
        <div
          className={`reference-import${dragActive ? " drag-active" : ""}`}
          onDragOver={(event) => {
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            setDragActive(true);
          }}
          onDragLeave={(event) => {
            if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) {
              setDragActive(false);
            }
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            const file = event.dataTransfer.files[0];
            if (file) void analyze(file);
          }}
        >
          <div>
            <button type="button" className="btn" onClick={() => inputRef.current?.click()}>选择 .mid 文件</button>
            <input
              ref={inputRef}
              type="file"
              accept=".mid"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) void analyze(file);
              }}
            />
            <p>也可拖入 MIDI 文件，解析全程在本机浏览器内进行。</p>
          </div>
          <button type="button" className="btn" onClick={() => void analyze()}>分析当前曲目骨架</button>
        </div>
        {patternFile && patternFile.patterns.length > 1 && (
          <label className="reference-pattern">
            MIDI Type 2 独立序列
            <select className="select" value={patternIndex} onChange={(event) => selectPattern(Number(event.target.value))}>
              {patternFile.patterns.map(({ offset }, index) => <option key={offset} value={index}>序列 {index + 1}</option>)}
            </select>
          </label>
        )}
        {busy && <p className="reference-status" role="status">正在分析 MIDI…</p>}
        {error && <p className="reference-error" role="alert">{error}</p>}

        {report && genre && (
          <>
            {report.fileName && <p className="reference-source">{report.fileName}</p>}
            <dl className="reference-metrics" aria-label="参考曲指标">
              <div><dt>速度</dt><dd>{report.bpm} BPM</dd></div>
              <div><dt>拍号</dt><dd>{report.timeSignature.join("/")}</dd></div>
              <div><dt>估算调性</dt><dd>{report.estimatedTonic} {MODE_NAMES[report.estimatedMode]}</dd></div>
              <div><dt>小节</dt><dd>{report.totalBars}</dd></div>
              <div><dt>最接近流派</dt><dd>{genre.icon} {genre.name}</dd></div>
            </dl>

            <section className="reference-section" aria-label="和弦进行">
              <div className="reference-section-head">
                <h3>和弦进行</h3>
                {report.chords.length > CHORDS_PER_PAGE && (
                  <div className="reference-chord-nav">
                    <button type="button" className="btn" aria-label="上一组和弦" disabled={chordPage === 0} onClick={() => setChordPage(chordPage - 1)}>‹</button>
                    <span>{chordStart + 1}–{chordEnd} / {report.totalBars}</span>
                    <button type="button" className="btn" aria-label="下一组和弦" disabled={chordEnd >= report.chords.length} onClick={() => setChordPage(chordPage + 1)}>›</button>
                  </div>
                )}
              </div>
              <ol className="reference-chords" start={chordStart + 1} tabIndex={0}>
                {report.chords.slice(chordStart, chordEnd).map(({ bar, symbol, romanNumeral }) => (
                  <li key={bar}>
                    <small>第 {bar} 小节</small>
                    <strong>{symbol}</strong>
                    <span>{romanNumeral}</span>
                  </li>
                ))}
              </ol>
            </section>

            <section className="reference-section">
              <div className="reference-section-head">
                <h3>16 步鼓组指纹</h3>
                <span>Swing {Math.round(report.drumFingerprint.swing * 100)}%</span>
              </div>
              <div className="reference-drum-scroll" tabIndex={0} aria-label="鼓组各步平均力度">
                <table className="reference-drum-grid">
                  <thead>
                    <tr>
                      <th scope="col">鼓件</th>
                      {report.drumFingerprint.kick.map((_, step) => <th key={step} scope="col">{step + 1}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {DRUM_ROWS.map(([lane, label]) => (
                      <tr key={lane}>
                        <th scope="row">{label}</th>
                        {report.drumFingerprint[lane].map((velocity, step) => {
                          const percent = Math.round(velocity * 100);
                          return (
                            <td key={step} title={`第 ${step + 1} 步 · 力度 ${percent}%`}>
                              <span className="reference-drum-cell" style={{ "--hit": velocity } as React.CSSProperties}>
                                <span className="phase5-sr-only">{percent}%</span>
                              </span>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="reference-section">
              <h3>分段能量弧线</h3>
              <ol className="reference-energy" tabIndex={0}>
                {report.structure.map((section) => {
                  const energy = Math.round(section.energy * 100);
                  return (
                    <li key={section.startBar}>
                      <div className="reference-energy-name">
                        <strong>{section.name}</strong>
                        <small>第 {section.startBar}–{section.startBar + section.barCount - 1} 小节</small>
                      </div>
                      <div className="reference-energy-meter">
                        <meter min={0} max={100} value={energy} aria-label={`${section.name}能量`} />
                        <span>{energy}%</span>
                      </div>
                      <div className="reference-role-list">
                        {section.activeRoles.length
                          ? section.activeRoles.map((role) => <span key={role}>{ROLE_NAMES[role]}</span>)
                          : <small>留白</small>}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </section>

            <section className="reference-section reference-insights">
              <h3>大师拆解报告</h3>
              <ul>{report.insights.map((insight, i) => <li key={i}>{insight}</li>)}</ul>
            </section>
          </>
        )}
      </div>

      {report && (
        <footer className="reference-foot">
          <div>
            <p>仅借鉴结构、律动与和声骨架，主旋律 100% 原创。</p>
            {composeError && <p className="reference-error" role="alert">{composeError}</p>}
          </div>
          <button
            type="button"
            className="btn btn-gold"
            disabled={!canApply}
            onClick={() => setComposeError(onApplyReferenceOriginal(report) ?? "")}
          >
            ✨ 学骨架写 100% 原创曲
          </button>
        </footer>
      )}
    </dialog>
  );
}
