# 音乐工作台 (Open Music Workbench)

以《自由派音乐理论》（SoundQuest）为底层理论启发的**本地轻量化开源音乐全流程工作台 + 零运维静态开源展厅**（`MIT` 协议开源）。

完整需求与系统架构定稿见：[docs/需求规格与架构设计.md](./docs/需求规格与架构设计.md)。

## 快速启动

```bash
# 1. 安装依赖
pnpm install

# 2. 跑起来（同时启动本地 127.0.0.1:4321 沙箱服务与 http://127.0.0.1:5173 Web 工作台）
pnpm dev

# 3. 跑测试（执行自由派乐理 Golden Fixtures、BOM 污点传播与 FFmpeg/展厅端到端测试）
pnpm test
```

> 其他常用根命令：`pnpm typecheck`（全仓严格类型检查）、`pnpm build`（全仓编译与前端生产构建）。

## 核心模块结构 (Phase 1 MVP + Phase 2 V1.0)

- `packages/core` (`@omp/core`)：零平台依赖纯 TS 核心库
  - **形式化自由派乐理引擎**：显式段落×和弦轨功能分析（顺阶、副属 `V7/x`、同主音大小调借用 `Modal Interchange`）、旋律与多声部音符双轴分析（相对调主音音级 × 相对当拍和弦核音/可用张力/避免音/离调音 + 三档定性解决倾向），以及 4 套流派编曲配方与自研精炼乐理术语卡（附 SoundQuest 外链）。
  - **标准 Type-1 MIDI 导出器 + `.dawproject` 交换包**：PPQ 960，内嵌段落 Marker、轨道层标识、歌词 Meta Event (`FF 05`)、稳定音符 UUID 映射表，支持 `Salamander Drumkit` / `DrumGizmo CrocellKit` / `GM` 鼓键位重映射。
  - **Ardour 7/8 种子生成器 & 只读解析桥**：单向生成可携式 Ardour 会话骨架（`interchange/<session>/midifiles/` + `Sfizz` / `Surge XT` 开源 LV2 节点），只读解析 `<Session>` XML、`Routes`/`Aux Bus` 拓扑遍历、多遍录音 `Playlists (Takes)` 识别、绝对路径检测与一键相对化重写，以及采样器引擎（`Sfizz`/`DrumGizmo`）与外部音色库许可证分离溯源。
  - **SPDX 许可证污点传播与 BOM 引擎**：默认拒绝（Default-Deny）、分交付物计算合法许可证集合、拦截受限商业采样与商业 ROMpler 音源单轨泄露，自动评定 `100% Reproducible` / `Open Stems` / `Theory Annotated` 徽章并生成 TASL `CREDITS.md`。
  - **Ogg Opus RFC 7845 头部解析器**：精确提取 48 kHz `pre-skip` 编码器前置延迟采样数，保障网页多轨同步零错位。
- `apps/server` (`@omp/server`)：本地 `127.0.0.1` 安全沙箱守护服务
  - 强制校验 `Host`/`Origin`（防 DNS Rebinding）、一次性会话 Token 与目录沙箱；内置 `daw/ardour-session/` 防抖只读监听器（自动避开 `.pending`/`.lock` 与半写 XML，绝不回写 `project.omp.json`）。
  - **母带与分轨完整质检 (`ffmpeg-qc` + `wav-utils`)**：文件与纯 PCM 双 SHA-256、分轨总帧数一致性、求和与母带互相关 0 采样偏移检测、直流偏移（DC Offset）、**立体声单声道相位相关性（Mono Phase Correlation）**，以及 `FFmpeg ebur128` 综合响度（Integrated LUFS）、最大瞬时/短期响度（Momentary/Short-term Max）、LRA、**PLR（峰值响度比）**与母带/Opus 双重真峰值检测。
  - **可复现性反相抵消验证器 (`null-test`)**：支持 `build/rerender-master.wav` 或分轨求和与 `release/v1.0/master.wav` 的反相残差 RMS 验证（默认 `≤ -60 dBFS`），自动生成 `headless-rerender.lua` 供本机安装 Ardour 7/8 后执行真机无头重渲染校准。
- `packages/showcase-builder` (`@omp/showcase-builder`)：零数据库静态开源展厅与多曲目专辑索引编译器
  - 编译支持 **WebAudio 硬件时钟零偏移锁相 + Ogg Opus `pre-skip` 自动补偿 + 任意多轨按层编组（Bus Group）Solo/Mute** 的单曲展厅 `index.html` 与多曲目 `album.html`。
  - 自动输出 3 套自包含 REUSE 合规 ZIP（`master-pack.zip`、`open-pack.zip`、`reproducible-source.zip`，含 `LICENSES/<SPDX>.txt` 与 `CREDITS.md`），硬拦截 `.vst3`/`.dll`/`.so`/`.dylib`/`.clap` 等二进制插件打包。
- `apps/studio-web` (`@omp/studio-web`)：4 层编曲台（鼓/贝斯/和声/旋律 + 流派配方 + 鼓映射目标切换）、Ardour 防抖监听与 BOM 污点看板、完整母带 QC 与 Null Test 验证台、多轨 Opus 展厅一键编译工作台。
- `registry/open-audio-sources.yaml`：机器可读的核验开源音色、采样源与开源插件白名单基线。

## 在线分享与零后端部署（纯网页作曲台）

`apps/studio-web` 构建产物（运行 `pnpm build` 后位于 `apps/studio-web/dist/`）已配置相对路径 `base: "./"`，可直接作为**纯静态网页**部署到任意托管平台供他人在线试玩：

- **Cloudflare Pages / Netlify**：直接将 `apps/studio-web/dist/` 目录拖拽上传即可生成公开访问网址；
- **GitHub Pages / Vercel**：将构建命令设为 `pnpm build`，输出目录设为 `apps/studio-web/dist`。
- **在线模式能力**：支持 8 张游戏配乐情绪×动态灵感卡片墙（24 版范例即时试听）、Motif Spark 动机生成、键盘 `A~K` 试弹、1/4~1/16 卷帘、草稿自动保存至浏览器 `localStorage`、一键下载标准 `.mid` / `.dawproject` / `.omp.json`，以及 **`🔗 复制曲目分享链接`**（URL Hash 压缩直链分享，无需数据库）。

## 真机 Ardour 无头重渲染校准（可选扩展）

当本机安装了 `Ardour 7/8` 及所需开源 LV2 插件（如 `Sfizz`、`Surge XT`）与 SFZ 音色库后，可使用工作台在 `daw/ardour-session/headless-rerender.lua` 生成的脚本执行无头重渲染，并将产物输出至 `build/rerender-master.wav`，随后点击 Web 工作台 Tab 3 的「运行反相抵消验证 (Null Test)」或调用 `POST /api/repro/null-test` 完成真机 `-60 dBFS` 残差核验。
