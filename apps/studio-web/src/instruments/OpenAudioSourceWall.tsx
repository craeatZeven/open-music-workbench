import React, { useMemo, useState } from "react";

interface OpenAudioSourceEntry {
  id: string;
  name: string;
  vendor: string;
  instrumentType: "piano" | "orchestra" | "drums" | "synth-fx" | "sfx-ir";
  loadFormat: "web-sf2" | "sfz" | "vst-lv2" | "wav-ir";
  licenseTier: "cc0" | "cc-by" | "gpl-mit" | "mix-only";
  spdx: string;
  sizeNote: string;
  zhGuide: string;
  url: string;
}

const CURATED_OPEN_AUDIO_SOURCES: OpenAudioSourceEntry[] = [
  {
    id: "fluidr3-gm",
    name: "FluidR3_GM 128 乐器真实采样库",
    vendor: "Frank Wen / MIDI.js",
    instrumentType: "orchestra",
    loadFormat: "web-sf2",
    licenseTier: "cc-by",
    spdx: "CC-BY-3.0",
    sizeNote: "网页已直连（按需加载）",
    zhGuide: "本工作台已内置直连 36 种高频乐器（钢琴/弦乐/古筝/尺八/管风琴/合唱等），也可下载完整 SF2 离线用。",
    url: "https://github.com/gleitz/midi-js-soundfonts",
  },
  {
    id: "salamander-piano",
    name: "Salamander Grand Piano V3 (Yamaha C5)",
    vendor: "Alexander Holm",
    instrumentType: "piano",
    loadFormat: "sfz",
    licenseTier: "cc-by",
    spdx: "CC-BY-3.0",
    sizeNote: "约 1.2 GB (48kHz 24-bit)",
    zhGuide: "开源界天花板级真实大三角钢琴，16 层力度采样 + 踏板共鸣，用免费 Sfizz 加载即可出唱片级钢琴声。",
    url: "https://sfzinstruments.github.io/pianos/salamander",
  },
  {
    id: "vsco2-ce",
    name: "VSCO 2 Community Edition 交响乐团",
    vendor: "Versilian Studios",
    instrumentType: "orchestra",
    loadFormat: "sfz",
    licenseTier: "cc0",
    spdx: "CC0-1.0",
    sizeNote: "约 1.8 GB",
    zhGuide: "完全零版权限制（CC0 甚至免署名）的真实交响管弦库，涵盖弦乐、木管、铜管、竖琴与定音鼓。",
    url: "https://versilian-studios.com/vsco-community/",
  },
  {
    id: "vpo-3",
    name: "Virtual Playing Orchestra 3",
    vendor: "Paul Battersby",
    instrumentType: "orchestra",
    loadFormat: "sfz",
    licenseTier: "cc-by",
    spdx: "CC-BY-3.0",
    sizeNote: "约 600 MB",
    zhGuide: "把多个开源管弦库精调平衡后的“即开即用交响套装”，内置连奏/断奏/颤音切换，非常适合游戏配乐。",
    url: "http://virtualplaying.com/virtual-playing-orchestra/",
  },
  {
    id: "sfizz-player",
    name: "Sfizz 免费开源 SFZ 采样器",
    vendor: "SFZTools",
    instrumentType: "synth-fx",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "BSD-2-Clause",
    sizeNote: "约 30 MB",
    zhGuide: "开源世界的“免费 Kontakt 替代品”，在 Ardour / Cubase / FL Studio 中加载一切 SFZ 采样库（含 Salamander 与 VSCO 2）。",
    url: "https://sfz.tools/sfizz/",
  },
  {
    id: "surge-xt",
    name: "Surge XT 旗舰开源合成器",
    vendor: "Surge Synth Team",
    instrumentType: "synth-fx",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "GPL-3.0-or-later",
    sizeNote: "约 120 MB",
    zhGuide: "媲美付费 Serum 的开源旗舰合成器，内置 2000+ 预设，波表/FM/氛围铺底/科幻音效一网打尽。",
    url: "https://surge-synthesizer.github.io/",
  },
  {
    id: "odin2-synth",
    name: "Odin 2 半模块化合成器",
    vendor: "TheWaveWarden",
    instrumentType: "synth-fx",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "GPL-3.0-or-later",
    sizeNote: "约 60 MB",
    zhGuide: "24 复音模拟感合成器，适合做厚实电影低音、温暖合成铜管与复古 Synthwave 音色。",
    url: "https://thewavewarden.com/pages/odin-2",
  },
  {
    id: "dexed-fm",
    name: "Dexed (经典 DX7 FM 合成器)",
    vendor: "Digital Suburban",
    instrumentType: "piano",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "GPL-3.0-or-later",
    sizeNote: "约 20 MB",
    zhGuide: "100% 复刻传奇 Yamaha DX7，City Pop 电钢琴、晶莹钟声与 80/90 年代日系 RPG 音色必备。",
    url: "https://asb2m10.github.io/dexed/",
  },
  {
    id: "dragonfly-reverb",
    name: "Dragonfly Reverb 音乐厅混响全家桶",
    vendor: "Michael Willis",
    instrumentType: "synth-fx",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "GPL-3.0-or-later",
    sizeNote: "约 15 MB",
    zhGuide: "免费开源口碑极佳的四件套混响（Hall / Room / Plate / Early Reflections），给干音色秒加影院级空间感。",
    url: "https://michaelwillis.github.io/dragonfly-reverb/",
  },
  {
    id: "airwindows",
    name: "Airwindows 300+ 零界面母带与染色插件",
    vendor: "Chris Johnson",
    instrumentType: "synth-fx",
    loadFormat: "vst-lv2",
    licenseTier: "gpl-mit",
    spdx: "MIT",
    sizeNote: "极轻量",
    zhGuide: "MIT 协议纯算法模拟磁带、电子管、母带限幅器集合（如 ToTape、Console、Monitoring），音质极干净。",
    url: "https://www.airwindows.com/",
  },
  {
    id: "salamander-drumkit",
    name: "Salamander Drumkit 原声架子鼓",
    vendor: "Alexander Holm",
    instrumentType: "drums",
    loadFormat: "sfz",
    licenseTier: "cc-by",
    spdx: "CC-BY-3.0",
    sizeNote: "约 500 MB",
    zhGuide: "真实录制的原声套鼓，含多力度踩镲、军鼓边击与房间麦克风，和本工作台鼓键位映射无缝对接。",
    url: "https://sfzinstruments.github.io/drums/salamander",
  },
  {
    id: "kenney-audio",
    name: "Kenney Game Audio 零版权游戏音效包",
    vendor: "Kenney",
    instrumentType: "sfx-ir",
    loadFormat: "wav-ir",
    licenseTier: "cc0",
    spdx: "CC0-1.0",
    sizeNote: "轻量按包下载",
    zhGuide: "完全 CC0 零版权的 UI/脚步/打击/环境 WAV 音效，可直接拖进本工作台的「外部音频轨」叠轨混音！",
    url: "https://kenney.nl/assets/category:Audio",
  },
  {
    id: "openair-ir",
    name: "OpenAIR 真实教堂/音乐厅脉冲响应库",
    vendor: "University of York",
    instrumentType: "sfx-ir",
    loadFormat: "wav-ir",
    licenseTier: "cc-by",
    spdx: "CC-BY-4.0 / CC0",
    sizeNote: "按场地单文件下载",
    zhGuide: "真实录制的古堡、大教堂、森林与音乐厅声学脉冲 WAV，装进卷积混响里立刻获得逼真空间回声。",
    url: "https://www.openair.hosted.york.ac.uk/",
  },
  {
    id: "sonniss-gdc",
    name: "Sonniss GDC 年度免费电影/游戏音效合集",
    vendor: "Sonniss",
    instrumentType: "sfx-ir",
    loadFormat: "wav-ir",
    licenseTier: "mix-only",
    spdx: "Commercial-Mix-Only",
    sizeNote: "数十 GB（按需挑单文件）",
    zhGuide: "海量免费商用电影级雨声/风声/金属/武器环境音；注意：只允许混入成品音频，不得原样再分发原始 WAV。",
    url: "https://sonniss.com/gameaudiogdc/",
  },
];

export interface OpenAudioSourceWallProps {
  onOpenInstrumentHub: () => void;
}

export function OpenAudioSourceWall({ onOpenInstrumentHub }: OpenAudioSourceWallProps) {
  const [instFilter, setInstFilter] = useState<string>("all");
  const [formatFilter, setFormatFilter] = useState<string>("all");
  const [licenseFilter, setLicenseFilter] = useState<string>("all");
  const [keyword, setKeyword] = useState<string>("");

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    return CURATED_OPEN_AUDIO_SOURCES.filter((item) => {
      if (instFilter !== "all" && item.instrumentType !== instFilter) return false;
      if (formatFilter !== "all" && item.loadFormat !== formatFilter) return false;
      if (licenseFilter !== "all" && item.licenseTier !== licenseFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.vendor.toLowerCase().includes(q) ||
        item.zhGuide.toLowerCase().includes(q)
      );
    });
  }, [instFilter, formatFilter, licenseFilter, keyword]);

  return (
    <div className="source-wall-panel">
      <div className="row" style={{ justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
        <div>
          <h3 style={{ fontSize: 15, margin: 0 }}>📚 免费开源音源与插件筛选库（按乐器 × 加载格式 × 版权协议）</h3>
          <p style={{ fontSize: 12, color: "var(--muted)", margin: "4px 0 0" }}>
            全部为正版免费/开源音源；挑中 <code>.sf2</code> 文件可直接拖进工作台发声，挑中 <code>SFZ / VST3</code> 可交由本机 Ardour + Sfizz 渲染。
          </p>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-gold" onClick={onOpenInstrumentHub}>
            🎻 打开网页 36+ 乐器 / 导入 .sf2
          </button>
          <a
            href="https://wangshubianqu.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="btn"
            style={{ borderColor: "rgba(56,189,248,0.45)", color: "#bae6fd" }}
            title="每日 12 点更新免费/限免音源、厂商筛选与英文插件翻译图"
          >
            🧭 汪叔音频软件情报（含翻译图）↗
          </a>
        </div>
      </div>

      {/* Multi-Dimensional Filter Bar */}
      <div className="source-filter-bar">
        <select
          className="select"
          value={instFilter}
          onChange={(e) => setInstFilter(e.target.value)}
        >
          <option value="all">乐器品类：全部</option>
          <option value="piano">🎹 钢琴与键盘</option>
          <option value="orchestra">🎻 交响管弦</option>
          <option value="drums">🥁 鼓组与打击</option>
          <option value="synth-fx">🎛️ 合成器 / 采样器 / 混响</option>
          <option value="sfx-ir">🌧️ 环境音效 / 声学脉冲</option>
        </select>

        <select
          className="select"
          value={formatFilter}
          onChange={(e) => setFormatFilter(e.target.value)}
        >
          <option value="all">加载方式：全部格式</option>
          <option value="web-sf2">🌐 网页直用 / SF2</option>
          <option value="sfz">📦 SFZ（需免费 Sfizz）</option>
          <option value="vst-lv2">🎛️ VST3 / LV2 独立插件</option>
          <option value="wav-ir">🎙️ WAV 音效（可直拖进音轨）</option>
        </select>

        <select
          className="select"
          value={licenseFilter}
          onChange={(e) => setLicenseFilter(e.target.value)}
        >
          <option value="all">版权协议：全部</option>
          <option value="cc0">🟢 CC0 零署名可商用</option>
          <option value="cc-by">🔵 CC-BY 署名可商用</option>
          <option value="gpl-mit">🟣 MIT / BSD / GPL 开源软件</option>
          <option value="mix-only">🟠 仅限混入成品（禁原样再分发）</option>
        </select>

        <input
          className="input"
          style={{ flex: 1, minWidth: 160 }}
          placeholder="关键词搜索，如 钢琴 / 交响 / 混响 / 雨声..."
          value={keyword}
          onChange={(e) => setKeyword(e.target.value)}
        />
      </div>

      <div className="source-cards-grid">
        {filtered.map((item) => (
          <div key={item.id} className="source-card">
            <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
              <strong style={{ fontSize: 13, color: "#f8fafc" }}>{item.name}</strong>
              <span
                className="pill"
                style={{
                  fontSize: 10.5,
                  color:
                    item.licenseTier === "cc0"
                      ? "#6ee7b7"
                      : item.licenseTier === "mix-only"
                        ? "#fde68a"
                        : "#93c5fd",
                }}
              >
                {item.spdx}
              </span>
            </div>
            <div style={{ fontSize: 11, color: "var(--muted)", marginTop: 3 }}>
              厂商：{item.vendor} · 体积：{item.sizeNote}
            </div>
            <div style={{ fontSize: 12, color: "#cbd5e1", lineHeight: 1.5, marginTop: 6, flex: 1 }}>
              {item.zhGuide}
            </div>
            <div className="row" style={{ justifyContent: "space-between", marginTop: 10 }}>
              <span className="pill" style={{ fontSize: 10.5 }}>
                {item.loadFormat === "web-sf2"
                  ? "🌐 网页 / SF2"
                  : item.loadFormat === "sfz"
                    ? "📦 SFZ (Sfizz)"
                    : item.loadFormat === "vst-lv2"
                      ? "🎛️ VST3 / LV2"
                      : "🎙️ WAV 采样"}
              </span>
              <a
                href={item.url}
                target="_blank"
                rel="noopener noreferrer"
                className="quick-link-btn"
              >
                正版官网直达 ↗
              </a>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
