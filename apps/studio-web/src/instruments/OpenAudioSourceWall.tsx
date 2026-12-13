import React, { useEffect, useState } from "react";
import { ALL_GENRE_BLUEPRINTS, ALL_GENRE_MAP, type AllGenreId } from "@omp/core";

const INSTRUMENT_TYPES = {
  piano: "钢琴与键盘",
  orchestra: "交响管弦",
  drums: "鼓组与打击",
  guitar: "吉他 / 贝斯 / 箱头",
  "synth-fx": "合成器 / 采样器 / 混响",
  vocal: "AI 演唱",
  "sfx-ir": "环境音效",
} as const;

const FORMAT_NAMES = {
  sf2: "SF2 · 工作台",
  sfz: "SFZ · 工作台 / Sfizz",
  plugin: "VST3 / LV2 · DAW",
  vocal: "歌声合成 · 桌面",
  community: "社区采样包",
  wav: "WAV · 外部音轨",
} as const;

const LICENSE_NAMES = {
  cc0: "CC0",
  attribution: "CC BY / BY-SA",
  open: "开源许可",
  publisher: "厂商或社区许可",
} as const;

interface OpenAudioSourceEntry {
  name: string;
  instrumentType: keyof typeof INSTRUMENT_TYPES;
  format: keyof typeof FORMAT_NAMES;
  licenseTier: keyof typeof LICENSE_NAMES;
  license: string;
  genres: readonly AllGenreId[] | "all";
  guide: string;
  url: string;
  extraLink?: { label: string; url: string };
}

const CURATED_OPEN_AUDIO_SOURCES: readonly OpenAudioSourceEntry[] = [
  {
    name: "MuseScore General HQ",
    instrumentType: "orchestra", format: "sf2", licenseTier: "open", license: "MIT", genres: "all",
    guide: "完整 GM 音色库，涵盖弦乐、民族乐器和鼓组。选择非压缩 SF2，通过乐器面板导入。",
    url: "https://musescore.org/en/handbook/3/soundfonts-and-sfz-files",
  },
  {
    name: "GeneralUser GS",
    instrumentType: "orchestra", format: "sf2", licenseTier: "publisher", license: "GeneralUser GS 许可", genres: "all",
    guide: "轻量 GM/GS 音色库，解压后可导入工作台。随附许可列出了采样来源和再分发条件。",
    url: "https://www.schristiancollins.com/generaluser",
  },
  {
    name: "FluidR3_GM",
    instrumentType: "orchestra", format: "sf2", licenseTier: "open", license: "MIT（原版 SF2）", genres: "all",
    guide: "工作台内置 56+ 乐器与鼓组，其中含 FluidR3 GM 按需加载音色。原版 SF2 可下载后离线使用。",
    url: "https://github.com/Jacalz/fluid-soundfont",
  },
  {
    name: "Salamander Grand Piano V3",
    instrumentType: "piano", format: "sfz", licenseTier: "attribution", license: "CC-BY-3.0",
    genres: ["pop-modern", "jazz-bossa-folk", "classical-neoclassical", "japan-anime-ost"],
    guide: "多力度 Yamaha C5 三角钢琴。解压后导入包含 SFZ 和采样的完整目录。",
    url: "https://sfzinstruments.github.io/pianos/salamander/",
  },
  {
    name: "VSCO 2 Community Edition 交响乐团",
    instrumentType: "orchestra", format: "sfz", licenseTier: "cc0", license: "CC0-1.0",
    genres: ["film-epic-trailer", "jrpg-boss", "classical-neoclassical", "japan-anime-ost"],
    guide: "弦乐、木管、铜管与打击，适合分轨写作。下载完整 SFZ 音源包。",
    url: "https://versilian-studios.com/vsco-community/",
  },
  {
    name: "Virtual Playing Orchestra 3",
    instrumentType: "orchestra", format: "sfz", licenseTier: "attribution", license: "多来源许可",
    genres: ["metal-symphonic", "film-epic-trailer", "jrpg-boss", "classical-neoclassical", "celtic-tango-world"],
    guide: "独奏与声部合奏管弦包。将采样和所选 SFZ 脚本包解压到同一目录。",
    url: "https://virtualplaying.com/virtual-playing-orchestra/",
  },
  {
    name: "Salamander Drumkit",
    instrumentType: "drums", format: "sfz", licenseTier: "attribution", license: "CC-BY-SA-3.0",
    genres: ["pop-modern", "rock-alt", "metal-symphonic", "rnb-neosoul-funk", "jazz-bossa-folk"],
    guide: "多力度原声架子鼓，适合流行、摇滚及爵士编配。",
    url: "https://sfzinstruments.github.io/drums/salamander/",
  },
  {
    name: "Karoryfer Shinyguitar",
    instrumentType: "guitar", format: "sfz", licenseTier: "attribution", license: "CC-BY-4.0",
    genres: ["rock-alt", "rnb-neosoul-funk", "jazz-bossa-folk", "ambient-postrock"],
    guide: "空心电吉他采样，适合清音和弦、爵士与指弹段落。",
    url: "https://shop.karoryfer.com/pages/free-shinyguitar",
  },
  {
    name: "Karoryfer Meatbass",
    instrumentType: "guitar", format: "sfz", licenseTier: "cc0", license: "CC0-1.0",
    genres: ["edm-house-future", "hiphop-trap-drill", "jazz-bossa-folk", "celtic-tango-world"],
    guide: "原声低音提琴，带拨弦、弓奏和敲击采样。",
    url: "https://shop.karoryfer.com/pages/free-meatbass",
  },
  {
    name: "BBC Symphony Orchestra Discover",
    instrumentType: "orchestra", format: "plugin", licenseTier: "publisher", license: "Spitfire 免费版",
    genres: ["film-epic-trailer", "jrpg-boss", "classical-neoclassical", "japan-anime-ost"],
    guide: "轻量交响乐团。通过厂商账户领取，装入 DAW 后接收工作台拖出的 MIDI。",
    url: "https://www.spitfireaudio.com/products/bbc-symphony-orchestra-discover",
  },
  {
    name: "Spitfire LABS",
    instrumentType: "piano", format: "plugin", licenseTier: "publisher", license: "Splice 免费音色包",
    genres: ["ambient-postrock", "guofeng-pentatonic", "rnb-neosoul-funk", "japan-anime-ost", "celtic-tango-world"],
    guide: "Soft Piano、世界乐器与实验采样。免费 LABS 音色现由 Splice INSTRUMENT 提供。",
    url: "https://splice.com/instrument/labs-instrument",
  },
  {
    name: "Vital",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "GPL-3.0（源码）",
    genres: ["edm-house-future", "synthwave-cyber", "hiphop-trap-drill"],
    guide: "Basic 免费版。波表适合低音、主奏、扫频铺底和过门音效。",
    url: "https://vital.audio/",
  },
  {
    name: "Surge XT",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "GPL-3.0",
    genres: ["edm-house-future", "synthwave-cyber", "jrpg-boss", "ambient-postrock"],
    guide: "多引擎合成器，适合复古主奏、科幻纹理与动态铺底。",
    url: "https://surge-synthesizer.github.io/",
  },
  {
    name: "Odin 2",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "GPL-3.0",
    genres: ["edm-house-future", "synthwave-cyber", "film-epic-trailer"],
    guide: "半模块化合成器，适合厚实低音、模拟铜管与电影氛围。",
    url: "https://thewavewarden.com/pages/odin-2",
  },
  {
    name: "Dexed",
    instrumentType: "piano", format: "plugin", licenseTier: "open", license: "GPL-3.0",
    genres: ["pop-modern", "synthwave-cyber", "rnb-neosoul-funk", "japan-anime-ost"],
    guide: "DX7 风格 FM 合成器，可做 City Pop 电钢琴、数字贝斯和钟声。",
    url: "https://asb2m10.github.io/dexed/",
  },
  {
    name: "OB-Xd 2",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "publisher", license: "discoDSP 免费版条款",
    genres: ["synthwave-cyber", "pop-modern", "ambient-postrock"],
    guide: "Oberheim 风格虚拟模拟合成器。2.x 免费构建支持 VST3，使用前查看所选版本条款。",
    url: "https://www.discodsp.com/changelog/obxd2/",
  },
  {
    name: "Magical 8bit Plug 2",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "GPL-3.0",
    genres: ["chiptune-retro", "jrpg-boss", "japan-anime-ost"],
    guide: "YMCK 的 8 位游戏机合成器，提供脉冲、三角波和噪声等芯片音色。",
    url: "https://ymck.net/app/magical-8bit-plug-en/",
  },
  {
    name: "Neural Amp Modeler (NAM)",
    instrumentType: "guitar", format: "plugin", licenseTier: "open", license: "开放源码 · 捕捉模型另授权",
    genres: ["rock-alt", "metal-symphonic", "ambient-postrock"],
    guide: "在 DAW 中给电吉他干声加载箱头或踏板模型（.nam）。",
    url: "https://github.com/sdatkinson/NeuralAmpModelerPlugin/releases",
  },
  {
    name: "Valhalla Supermassive",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "publisher", license: "Valhalla 免费版",
    genres: ["ambient-postrock", "film-epic-trailer", "synthwave-cyber", "edm-house-future"],
    guide: "大空间延迟与混响，适合空灵人声、合成器和长尾吉他织体。",
    url: "https://valhalladsp.com/shop/reverb/valhalla-supermassive/",
  },
  {
    name: "Dragonfly Reverb",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "GPL-3.0",
    genres: ["film-epic-trailer", "classical-neoclassical", "jazz-bossa-folk", "celtic-tango-world"],
    guide: "Hall、Room、Plate 与 Early Reflections。按 DAW 支持的插件格式安装。",
    url: "https://michaelwillis.github.io/dragonfly-reverb/",
  },
  {
    name: "Airwindows Consolidated",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "MIT", genres: "all",
    guide: "把 Airwindows 的磁带、控制台染色和动态处理集中在一个 DAW 插件中。",
    url: "https://www.airwindows.com/consolidated/",
  },
  {
    name: "Sfizz",
    instrumentType: "synth-fx", format: "plugin", licenseTier: "open", license: "BSD-2-Clause", genres: "all",
    guide: "在 DAW 中加载 SFZ 采样和演奏工作台拖出的 MIDI。",
    url: "https://sfz.tools/sfizz/",
  },
  {
    name: "OpenUTAU",
    instrumentType: "vocal", format: "vocal", licenseTier: "open", license: "MIT（引擎）", genres: "all",
    guide: "免费桌面歌声编辑器。安装兼容声库后，可打开工作台导出的 .ustx 工程。",
    url: "https://github.com/openutau/OpenUtau/releases",
  },
  {
    name: "DiffSinger 开源演唱与声库",
    instrumentType: "vocal", format: "vocal", licenseTier: "open", license: "Apache-2.0（引擎）", genres: "all",
    guide: "用兼容的社区声库渲染 .ds。OpenCpop 是非商业研究数据集，声库条款按模型核对。",
    url: "https://github.com/openvpi/DiffSinger",
    extraLink: { label: "OpenCpop 许可", url: "https://wenet-e2e.github.io/opencpop/liscense/" },
  },
  {
    name: "Pianobook 社区音源",
    instrumentType: "piano", format: "community", licenseTier: "publisher", license: "Pianobook EULA",
    genres: ["guofeng-pentatonic", "ambient-postrock", "classical-neoclassical", "celtic-tango-world"],
    guide: "社区制作的键盘、民族与实验音色。按每包格式选择 SFZ 或 Decent Sampler 等载入方式。",
    url: "https://www.pianobook.co.uk/",
  },
  {
    name: "Kenney Game Audio",
    instrumentType: "sfx-ir", format: "wav", licenseTier: "cc0", license: "CC0-1.0",
    genres: ["jrpg-boss", "chiptune-retro", "film-epic-trailer"],
    guide: "UI、脚步、打击与环境音效。解压后可将 WAV 拖进工作台的外部音频轨。",
    url: "https://kenney.nl/assets/category:Audio",
  },
];

interface LocalSoundbankFile {
  relativePath: string;
  fileName: string;
  format: "sf2" | "sfz";
  sizeBytes: number;
}

interface LocalSoundbankCatalog {
  soundbanksDir: string;
  files: LocalSoundbankFile[];
  catalog: Array<{ id: string; name: string; sizeHint: string; directDownloadable: boolean }>;
}

interface OpenAudioSourceWallProps {
  onOpenInstrumentHub: () => void;
  hasBackendToken: boolean;
  sessionToken: string;
  onLoadLocalSf2: (file: File) => Promise<void>;
}

async function readSoundbankResponse<T>(response: Response): Promise<T> {
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? `HTTP ${response.status}`);
  if (!data?.ok) throw new Error(data?.error ?? "本机音源服务响应无效。");
  return data;
}

function LocalSoundbankLibrary({
  sessionToken,
  onLoadLocalSf2,
}: Pick<OpenAudioSourceWallProps, "sessionToken" | "onLoadLocalSf2">) {
  const [library, setLibrary] = useState<LocalSoundbankCatalog | null>(null);
  const [scanVersion, setScanVersion] = useState(0);
  const [scanState, setScanState] = useState({ pending: true, error: "" });
  const [loadPath, setLoadPath] = useState<string | null>(null);
  const [loadError, setLoadError] = useState("");
  const [downloads, setDownloads] = useState<Record<string, { pending: boolean; sha256?: string; error?: string }>>({});

  useEffect(() => {
    const controller = new AbortController();
    setScanState({ pending: true, error: "" });
    void (async () => {
      try {
        const response = await fetch("/api/soundbanks/local", {
          headers: { "X-OMP-Token": sessionToken },
          signal: controller.signal,
        });
        const data = await readSoundbankResponse<LocalSoundbankCatalog>(response);
        if (controller.signal.aborted) return;
        setLibrary(data);
        setScanState({ pending: false, error: "" });
      } catch (err) {
        if (controller.signal.aborted) return;
        setScanState({ pending: false, error: err instanceof Error ? err.message : "服务不可用。" });
      }
    })();
    return () => controller.abort();
  }, [sessionToken, scanVersion]);

  async function loadSf2(file: LocalSoundbankFile) {
    if (loadPath) return;
    setLoadPath(file.relativePath);
    setLoadError("");
    try {
      const response = await fetch(`/api/soundbanks/file?path=${encodeURIComponent(file.relativePath)}`, {
        headers: { "X-OMP-Token": sessionToken },
      });
      if (!response.ok) await readSoundbankResponse(response);
      await onLoadLocalSf2(new File([await response.blob()], file.fileName));
    } catch (err) {
      setLoadError(`${file.fileName} 载入失败：${err instanceof Error ? err.message : "无法读取音源。"}`);
    } finally {
      setLoadPath(null);
    }
  }

  async function download(id: string) {
    setDownloads((previous) => ({ ...previous, [id]: { pending: true } }));
    try {
      const response = await fetch("/api/soundbanks/download", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-OMP-Token": sessionToken },
        body: JSON.stringify({ id }),
      });
      const { sha256 } = await readSoundbankResponse<{ sha256: string }>(response);
      setDownloads((previous) => ({ ...previous, [id]: { pending: false, sha256 } }));
      setScanVersion((version) => version + 1);
    } catch (err) {
      const error = err instanceof Error ? err.message : "无法下载音源。";
      setDownloads((previous) => ({ ...previous, [id]: { pending: false, error } }));
    }
  }

  const directory = library?.soundbanksDir ?? "D:\\MusicLibs";
  const downloadLabel = /^d:[/\\]/i.test(directory) ? "⬇ 一键下载到 D 盘" : "⬇ 下载到音源库";

  return (
    <section className="soundbank-library" aria-label="本机音源库">
      <div className="soundbank-library-head">
        <div>
          <h3>{/^d:[/\\]/i.test(directory) ? "💾 本机 D 盘音源库" : "💾 本机音源库"}</h3>
          <code>{directory}</code>
        </div>
        <button
          type="button"
          className="btn"
          disabled={scanState.pending}
          onClick={() => setScanVersion((version) => version + 1)}
        >
          {scanState.pending ? "扫描中…" : "重新扫描"}
        </button>
      </div>

      {scanState.error && <p className="reference-error" role="alert">扫描音源库失败：{scanState.error}</p>}
      {loadError && <p className="reference-error" role="alert">{loadError}</p>}
      {library && (
        <>
          {library.files.length ? (
            <ul className="soundbank-files" tabIndex={0} aria-label="已扫描到的文件">
              {library.files.map((file) => (
                <li key={file.relativePath}>
                  <div className="soundbank-file-name">
                    <strong title={file.relativePath}>{file.fileName}</strong>
                    <small>{file.relativePath} · {(file.sizeBytes / 1024 / 1024).toFixed(1)} MiB</small>
                  </div>
                  {file.format === "sf2" ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={loadPath !== null}
                      onClick={() => void loadSf2(file)}
                    >
                      {loadPath === file.relativePath ? "载入中…" : "⚡ 一键载入工作台"}
                    </button>
                  ) : <small className="soundbank-sfz-note">整包导入 SFZ 与采样目录</small>}
                </li>
              ))}
            </ul>
          ) : <p className="soundbank-empty">目录中还没有 .sf2 或 .sfz 文件。</p>}
          <div className="soundbank-downloads">
            {library.catalog.filter((entry) => entry.directDownloadable).map((entry) => {
              const status = downloads[entry.id];
              return (
                <div className="soundbank-download" key={entry.id}>
                  <div className="soundbank-download-head">
                    <span>{entry.name} <small>{entry.sizeHint}</small></span>
                    <button type="button" className="btn" disabled={status?.pending} onClick={() => void download(entry.id)}>
                      {status?.pending ? "下载中…" : downloadLabel}
                    </button>
                  </div>
                  {status?.sha256 && (
                    <p className="soundbank-digest" role="status">下载完成 · SHA-256 <code>{status.sha256}</code></p>
                  )}
                  {status?.error && <p className="reference-error" role="alert">{status.error}</p>}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}

export function OpenAudioSourceWall({
  onOpenInstrumentHub,
  hasBackendToken,
  sessionToken,
  onLoadLocalSf2,
}: OpenAudioSourceWallProps) {
  const [instFilter, setInstFilter] = useState("all");
  const [formatFilter, setFormatFilter] = useState("all");
  const [licenseFilter, setLicenseFilter] = useState("all");
  const [genreFilter, setGenreFilter] = useState<AllGenreId | "all">("all");
  const [keyword, setKeyword] = useState("");

  const query = keyword.trim().toLowerCase();
  const filtered = CURATED_OPEN_AUDIO_SOURCES.filter((item) => {
    if (instFilter !== "all" && item.instrumentType !== instFilter) return false;
    if (formatFilter !== "all" && item.format !== formatFilter) return false;
    if (licenseFilter !== "all" && item.licenseTier !== licenseFilter) return false;
    if (genreFilter !== "all" && item.genres !== "all" && !item.genres.includes(genreFilter)) return false;
    if (!query) return true;
    const genres = item.genres === "all" ? "通用" : item.genres.map((id) => ALL_GENRE_MAP[id].name).join(" ");
    return [item.name, item.guide, item.license, genres].some((value) => value.toLowerCase().includes(query));
  });

  return (
    <section className="source-wall-panel" aria-labelledby="source-wall-title">
      <div className="source-wall-head">
        <div>
          <h3 id="source-wall-title">免费音源与插件</h3>
          <p>{CURATED_OPEN_AUDIO_SOURCES.length} 项精选资源。SF2 与完整 SFZ 音源包可导入工作台，桌面 DAW 可接收工作台拖出的 MIDI 并使用对应插件。</p>
        </div>
        <button type="button" className="btn btn-gold" onClick={onOpenInstrumentHub}>🎻 打开乐器 / 导入音源</button>
      </div>

      {hasBackendToken && sessionToken && (
        <LocalSoundbankLibrary key={sessionToken} sessionToken={sessionToken} onLoadLocalSf2={onLoadLocalSf2} />
      )}

      <div className="source-filter-bar">
        <select className="select" aria-label="乐器品类" value={instFilter} onChange={(event) => setInstFilter(event.target.value)}>
          <option value="all">全部品类</option>
          {Object.entries(INSTRUMENT_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>

        <select className="select" aria-label="加载方式" value={formatFilter} onChange={(event) => setFormatFilter(event.target.value)}>
          <option value="all">全部格式</option>
          {Object.entries(FORMAT_NAMES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>

        <select className="select" aria-label="许可" value={licenseFilter} onChange={(event) => setLicenseFilter(event.target.value)}>
          <option value="all">全部许可</option>
          {Object.entries(LICENSE_NAMES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>

        <select className="select" aria-label="流派" value={genreFilter} onChange={(event) => setGenreFilter(event.target.value as AllGenreId | "all")}>
          <option value="all">全部流派</option>
          {ALL_GENRE_BLUEPRINTS.map((genre) => <option key={genre.id} value={genre.id}>{genre.shortLabel}</option>)}
        </select>

        <input
          className="input"
          aria-label="搜索音源"
          placeholder="搜索音源"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
        />
      </div>

      <div className="source-cards-grid">
        {filtered.map((item) => (
          <article key={item.name} className="source-card">
            <div className="source-card-head">
              <h4>{item.name}</h4>
              <span className="pill">{item.license}</span>
            </div>
            <p>{item.guide}</p>
            <div className="source-card-foot">
              <small>{FORMAT_NAMES[item.format]}</small>
              {item.extraLink && <a href={item.extraLink.url} target="_blank" rel="noopener noreferrer" className="quick-link-btn">{item.extraLink.label} ↗</a>}
              <a href={item.url} target="_blank" rel="noopener noreferrer" className="quick-link-btn">资源主页 ↗</a>
            </div>
          </article>
        ))}
      </div>
      {!filtered.length && <p className="soundbank-empty" role="status">没有符合当前筛选条件的音源。</p>}
    </section>
  );
}
