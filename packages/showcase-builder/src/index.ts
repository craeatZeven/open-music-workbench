import JSZip from "jszip";
import {
  analyzeProjectTheory,
  exportProjectToMidi,
  type AssetsLock,
  type BomEvaluationReport,
  type OmpProject,
} from "@omp/core";

export interface ShowcaseQcSummary {
  passed: boolean;
  integratedLufs?: number | null;
  lraLu?: number | null;
  masterTruePeakDbtp?: number | null;
  previewTruePeakDbtp?: number | null;
  stemAlignmentOffsetSamples: number;
  stemFrameCountConsistent: boolean;
  warnings: string[];
}

export interface ShowcaseBuildInput {
  project: OmpProject;
  lock: AssetsLock;
  bomReport: BomEvaluationReport;
  qcSummary?: ShowcaseQcSummary;
  creditsMarkdown: string;
  licenseText?: string;
  /** Relative or remote (e.g. S3/Cloudflare R2) audio URL for master preview */
  masterPreviewAudioFile: string;
  waveformPeaks?: number[];
  /** Optional raw files to pack into downloadable stems+MIDI zip */
  openStemFiles?: Array<{ fileName: string; data: Uint8Array }>;
  /** Optional S3/R2 public base URL per ADR #6 */
  storageBaseUrl?: string;
}

export interface ShowcaseBuildArtifacts {
  indexHtml: string;
  showcaseDataJson: string;
  openPackageZipBytes: Uint8Array;
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Compiles a zero-database, Faircamp-inspired single-track static Open Music Showcase page
 * complete with synchronized Liberal Music Theory anatomy view, BOM transparency card,
 * one-click TASL citation copy, and a self-contained LICENSE+CREDITS+MIDI+Stems ZIP archive.
 */
export async function listZipEntries(zipBytes: Uint8Array): Promise<string[]> {
  const loaded = await JSZip.loadAsync(zipBytes);
  return Object.keys(loaded.files);
}

export async function compileSingleTrackShowcase(
  input: ShowcaseBuildInput,
): Promise<ShowcaseBuildArtifacts> {
  const theory = analyzeProjectTheory(input.project);
  const { midiBytes, noteUuidMap } = exportProjectToMidi(input.project);

  // Build self-contained ZIP download bundle with injected LICENSE & CREDITS.md
  const zip = new JSZip();
  zip.file("CREDITS.md", input.creditsMarkdown);
  zip.file(
    "LICENSE.txt",
    input.licenseText ||
      `Composition License: ${input.lock.chosenProjectLicenses.composition}\nMaster Audio License: ${input.lock.chosenProjectLicenses.master}\nSee CREDITS.md for per-deliverable SPDX terms and TASL attributions.\n`,
  );
  zip.file("project.omp.json", JSON.stringify(input.project, null, 2));
  zip.file("assets.lock.json", JSON.stringify(input.lock, null, 2));
  zip.file("handoff/arrangement.mid", midiBytes);
  zip.file("handoff/note-uuid-map.json", JSON.stringify(noteUuidMap, null, 2));

  if (input.openStemFiles) {
    for (const stem of input.openStemFiles) {
      zip.file(`stems/${stem.fileName}`, stem.data);
    }
  }

  const openPackageZipBytes = await zip.generateAsync({
    type: "uint8array",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const basePrefix = input.storageBaseUrl
    ? input.storageBaseUrl.replace(/\/+$/, "") + "/"
    : "";
  const audioSrc = `${basePrefix}${input.masterPreviewAudioFile}`;
  const zipDownloadHref = `${basePrefix}downloads/${input.project.id}-open-pack.zip`;

  const totalTicks = input.project.sections.reduce((acc, s) => {
    const beats = s.timeSignature[0] * (4 / s.timeSignature[1]);
    return acc + Math.round(input.project.ppq * beats) * s.barCount;
  }, 0);
  const totalSeconds = (totalTicks / input.project.ppq) * (60 / input.project.bpm);

  const taslCopySnippet = `${input.project.title} by ${input.project.artist} — Licensed under ${input.lock.chosenProjectLicenses.master} (${input.bomReport.opennessBadge}).`;

  const payload = {
    project: input.project,
    theory,
    bomReport: input.bomReport,
    qcSummary: input.qcSummary ?? null,
    totalTicks,
    totalSeconds,
    waveformPeaks: input.waveformPeaks ?? [],
    taslCopySnippet,
  };
  const showcaseDataJson = JSON.stringify(payload, null, 2);
  const safeInlineJson = JSON.stringify(payload).replace(/</g, "\\u003c");

  const badgeColor =
    input.bomReport.opennessBadge === "100% Reproducible"
      ? "#10b981"
      : input.bomReport.opennessBadge === "Open Stems"
        ? "#38bdf8"
        : "#f59e0b";

  const indexHtml = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(input.project.title)} — 开源音乐展厅</title>
  <style>
    :root {
      --bg: #0b0f19;
      --card: #131b2e;
      --card-alt: #19233c;
      --border: #263454;
      --text: #f1f5f9;
      --muted: #94a3b8;
      --emerald: #10b981;
      --sky: #38bdf8;
      --amber: #f59e0b;
      --violet: #a855f7;
      --rose: #f43f5e;
    }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
      background: radial-gradient(circle at top right, #172554 0%, var(--bg) 55%);
      color: var(--text);
      line-height: 1.6;
      padding: 32px 20px 64px;
    }
    .container { max-width: 1080px; margin: 0 auto; display: flex; flex-direction: column; gap: 24px; }
    .card {
      background: rgba(19, 27, 46, 0.92);
      border: 1px solid var(--border);
      border-radius: 16px;
      padding: 24px;
      box-shadow: 0 12px 32px rgba(0,0,0,0.35);
    }
    .hero { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 20px; align-items: flex-start; }
    h1 { font-size: 28px; font-weight: 700; letter-spacing: -0.02em; }
    .subtitle { color: var(--muted); font-size: 15px; margin-top: 4px; }
    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 14px; }
    .badge {
      display: inline-flex; align-items: center; gap: 6px;
      padding: 4px 12px; border-radius: 999px; font-size: 12px; font-weight: 600;
      background: var(--card-alt); border: 1px solid var(--border);
    }
    .badge-primary { border-color: ${badgeColor}; color: ${badgeColor}; background: rgba(16,185,129,0.1); }
    .btn {
      display: inline-flex; align-items: center; gap: 8px;
      padding: 10px 18px; border-radius: 10px; font-weight: 600; font-size: 14px;
      text-decoration: none; cursor: pointer; border: 1px solid var(--border);
      background: var(--card-alt); color: var(--text); transition: 0.15s ease;
    }
    .btn:hover { border-color: var(--sky); transform: translateY(-1px); }
    .btn-download { background: linear-gradient(135deg, #0284c7, #2563eb); border: none; }
    .player-bar { display: flex; flex-direction: column; gap: 14px; }
    audio { width: 100%; height: 42px; border-radius: 8px; }
    .section-strip { display: grid; grid-auto-flow: column; gap: 4px; margin-top: 8px; }
    .sec-block {
      background: var(--card-alt); border: 1px solid var(--border);
      border-radius: 8px; padding: 6px 10px; font-size: 12px; color: var(--muted);
    }
    .chord-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 10px; margin-top: 12px; }
    .chord-card {
      background: var(--card-alt); border: 1px solid var(--border); border-radius: 10px;
      padding: 10px 12px; cursor: pointer; transition: 0.15s;
    }
    .chord-card.active { border-color: var(--sky); box-shadow: 0 0 0 2px rgba(56,189,248,0.28); background: #1e293b; }
    .chord-sym { font-size: 17px; font-weight: 700; }
    .chord-roman { font-size: 12px; color: var(--sky); font-weight: 600; }
    .chord-fn { font-size: 11px; color: var(--muted); margin-top: 4px; }
    .roll-wrap { overflow-x: auto; margin-top: 14px; border: 1px solid var(--border); border-radius: 12px; background: #090d16; padding: 12px; }
    canvas { display: block; width: 100%; height: 180px; }
    .legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 10px; }
    .dot { width: 10px; height: 10px; border-radius: 50%; display: inline-block; margin-right: 5px; }
    table { width: 100%; border-collapse: collapse; margin-top: 12px; font-size: 13px; }
    th, td { text-align: left; padding: 10px 12px; border-bottom: 1px solid var(--border); }
    th { color: var(--muted); font-weight: 600; }
    .disclaimer { font-size: 12px; color: var(--muted); border-top: 1px solid var(--border); padding-top: 14px; margin-top: 12px; }
    #noteTooltip {
      min-height: 38px; margin-top: 10px; padding: 8px 12px; border-radius: 8px;
      background: var(--card-alt); font-size: 13px; color: var(--text);
    }
  </style>
</head>
<body>
  <div class="container">
    <section class="card hero">
      <div>
        <h1>${escapeHtml(input.project.title)}</h1>
        <p class="subtitle">${escapeHtml(input.project.artist)} · ${input.project.bpm} BPM · ${escapeHtml(input.project.description)}</p>
        <div class="badges">
          <span class="badge badge-primary">🏅 开源等级：${escapeHtml(input.bomReport.opennessBadge)}</span>
          ${input.bomReport.requiresShareAlikeTag ? `<span class="badge" style="color:#f59e0b;border-color:#f59e0b">🔁 ShareAlike 相同方式共享</span>` : ""}
          ${input.bomReport.theoryAnnotatedBadge ? `<span class="badge" style="color:#a855f7;border-color:#a855f7">🎼 Theory Annotated 自由派乐理解剖</span>` : ""}
          <span class="badge">母带协议：${escapeHtml(input.lock.chosenProjectLicenses.master)}</span>
          ${
            input.qcSummary
              ? `<span class="badge">🎚️ QC：${input.qcSummary.integratedLufs != null ? `${input.qcSummary.integratedLufs.toFixed(1)} LUFS` : "PCM Verified"} · 偏移 ${input.qcSummary.stemAlignmentOffsetSamples} smp</span>`
              : ""
          }
        </div>
      </div>
      <div style="display:flex;gap:10px;flex-wrap:wrap">
        <button class="btn" id="copyTaslBtn">📋 复制 TASL 署名</button>
        <a class="btn btn-download" href="${escapeHtml(zipDownloadHref)}" download>📦 下载开源分轨与 MIDI 包 (.zip)</a>
      </div>
    </section>

    <section class="card player-bar">
      <h2 style="font-size:17px">🎧 母带试听与时间轴联动</h2>
      <audio id="masterAudio" controls preload="metadata" src="${escapeHtml(audioSrc)}"></audio>
      <div class="section-strip" id="sectionStrip"></div>
    </section>

    <section class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
        <h2 style="font-size:17px">🎼 自由派乐理解剖视图（点击和弦可跳转播放）</h2>
        <a href="https://music-theory.aizcutei.com/" target="_blank" rel="noopener noreferrer" style="color:var(--sky);font-size:13px">参考理论体系：《自由派音乐理论》(SoundQuest) ↗</a>
      </div>
      <div class="chord-grid" id="chordGrid"></div>
      <div class="roll-wrap">
        <canvas id="melodyCanvas" width="980" height="180"></canvas>
      </div>
      <div class="legend">
        <span><i class="dot" style="background:#10b981"></i>和弦核音 (Chord Tone · 稳定)</span>
        <span><i class="dot" style="background:#38bdf8"></i>可用张力音 (Tension · 色彩)</span>
        <span><i class="dot" style="background:#f59e0b"></i>避免摩擦音 (Avoid · 强解决倾向)</span>
        <span><i class="dot" style="background:#a855f7"></i>离调/借用变化音 (Chromatic/Borrowed)</span>
      </div>
      <div id="noteTooltip">💡 移动鼠标悬停于上方旋律音符块，即可查看「调主音音级 × 当拍和弦度数 × 解决倾向」双轴分析。</div>
    </section>

    <section class="card">
      <h2 style="font-size:17px">🛡️ 开源音频 BOM 与许可证透明度清单</h2>
      <table>
        <thead>
          <tr><th>交付物</th><th>授予协议</th><th>ShareAlike</th><th>溯源与传染链</th></tr>
        </thead>
        <tbody>
          ${input.bomReport.deliverables
            .map(
              (d) => `<tr>
                <td>${escapeHtml(d.label)}</td>
                <td><code>${escapeHtml(d.chosenLicense ?? "-")}</code></td>
                <td>${d.requiresShareAlike ? "是" : "否"}</td>
                <td>${escapeHtml(d.taintSources.length ? d.taintSources.join("；") : "作者原创 (Own-Original)")}</td>
              </tr>`,
            )
            .join("")}
        </tbody>
      </table>
      <p class="disclaimer">${escapeHtml(input.bomReport.disclaimer)}</p>
    </section>
  </div>

  <script id="showcase-data" type="application/json">${safeInlineJson}</script>
  <script>
    const data = JSON.parse(document.getElementById('showcase-data').textContent);
    const audio = document.getElementById('masterAudio');
    const copyBtn = document.getElementById('copyTaslBtn');
    copyBtn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(data.taslCopySnippet);
      copyBtn.textContent = '✅ 已复制署名文本';
      setTimeout(() => { copyBtn.textContent = '📋 复制 TASL 署名'; }, 2000);
    });

    const secStrip = document.getElementById('sectionStrip');
    data.project.sections.forEach(sec => {
      const div = document.createElement('div');
      div.className = 'sec-block';
      div.style.gridColumn = 'span ' + sec.barCount;
      div.textContent = sec.name + ' (' + sec.keyTonic + ' ' + sec.keyMode + ' · ' + sec.barCount + '小节)';
      secStrip.appendChild(div);
    });

    const chordGrid = document.getElementById('chordGrid');
    const chordEls = data.theory.chords.map(ch => {
      const el = document.createElement('div');
      el.className = 'chord-card';
      el.innerHTML = '<div class="chord-sym">' + ch.symbol + '</div>' +
        '<div class="chord-roman">' + ch.romanNumeral + ' · ' + ch.functionKind + '</div>' +
        '<div class="chord-fn">' + ch.functionSummary + '</div>';
      el.addEventListener('click', () => {
        const secTime = (ch.startTick / data.project.ppq) * (60 / data.project.bpm);
        audio.currentTime = secTime;
        audio.play().catch(() => {});
      });
      chordGrid.appendChild(el);
      return { el, ch };
    });

    const canvas = document.getElementById('melodyCanvas');
    const ctx = canvas.getContext('2d');
    const tooltip = document.getElementById('noteTooltip');
    const roleColors = {
      'chord-tone': '#10b981',
      'available-tension': '#38bdf8',
      'avoid-note': '#f59e0b',
      'chromatic-borrowed': '#a855f7'
    };
    const notes = data.theory.melodyNotes;
    const minMidi = notes.length ? Math.min(...notes.map(n => n.midi)) - 3 : 60;
    const maxMidi = notes.length ? Math.max(...notes.map(n => n.midi)) + 3 : 84;

    function drawRoll(playTick) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      const total = Math.max(1, data.totalTicks);
      // Bar lines
      ctx.strokeStyle = '#1e293b';
      for (let t = 0; t <= total; t += data.project.ppq * 4) {
        const x = (t / total) * canvas.width;
        ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, canvas.height); ctx.stroke();
      }
      // Notes
      const pitchSpan = Math.max(12, maxMidi - minMidi);
      notes.forEach(n => {
        const x = (n.startTick / total) * canvas.width;
        const w = Math.max(6, (n.durationTicks / total) * canvas.width - 2);
        const y = canvas.height - ((n.midi - minMidi + 1) / pitchSpan) * (canvas.height - 20) - 10;
        ctx.fillStyle = roleColors[n.chordRole] || '#38bdf8';
        ctx.beginPath();
        ctx.roundRect(x, y, w, 12, 4);
        ctx.fill();
      });
      // Playhead
      if (playTick >= 0) {
        const px = (playTick / total) * canvas.width;
        ctx.strokeStyle = '#f43f5e';
        ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, canvas.height); ctx.stroke();
        ctx.lineWidth = 1;
      }
    }

    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const mx = (e.clientX - rect.left) * scaleX;
      const my = (e.clientY - rect.top) * scaleY;
      const total = Math.max(1, data.totalTicks);
      const pitchSpan = Math.max(12, maxMidi - minMidi);
      const hit = notes.find(n => {
        const x = (n.startTick / total) * canvas.width;
        const w = Math.max(6, (n.durationTicks / total) * canvas.width - 2);
        const y = canvas.height - ((n.midi - minMidi + 1) / pitchSpan) * (canvas.height - 20) - 10;
        return mx >= x && mx <= x + w && my >= y - 3 && my <= y + 15;
      });
      if (hit) {
        tooltip.textContent = '🎵 ' + hit.pitchName + ' (当拍和弦 ' + (hit.activeChordSymbol || '-') + ') | 调内音级: ' +
          hit.keyScaleDegree + ' · 弦上度数: ' + hit.chordIntervalDegree + ' · 倾向: ' + hit.gravitation +
          ' — ' + hit.explanation + (hit.resolutionHint ? ' [' + hit.resolutionHint + ']' : '');
      }
    });

    function syncTick() {
      const currentTick = (audio.currentTime / 60) * data.project.bpm * data.project.ppq;
      chordEls.forEach(({ el, ch }) => {
        const active = currentTick >= ch.startTick && currentTick < ch.startTick + ch.durationTicks;
        el.classList.toggle('active', active);
      });
      drawRoll(currentTick);
      if (!audio.paused) requestAnimationFrame(syncTick);
    }
    audio.addEventListener('play', () => requestAnimationFrame(syncTick));
    audio.addEventListener('timeupdate', syncTick);
    drawRoll(0);
  </script>
</body>
</html>`;

  return {
    indexHtml,
    showcaseDataJson,
    openPackageZipBytes,
  };
}
