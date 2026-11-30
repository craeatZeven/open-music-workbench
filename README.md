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

## 核心模块结构 (Phase 1 MVP)

- `packages/core` (`@omp/core`)：零平台依赖纯 TS 核心库
  - **形式化自由派乐理引擎**：显式段落×和弦轨功能分析（顺阶、副属 `V7/x`、同主音大小调借用 `Modal Interchange`）与旋律音符双轴分析（相对调主音音级 × 相对当拍和弦核音/可用张力/避免音/离调音 + 三档定性解决倾向）。
  - **标准 Type-1 MIDI 导出器**：PPQ 960，内嵌段落 Marker、轨道层标识、歌词 Meta Event (`FF 05`) 与稳定音符 UUID 映射表。
  - **SPDX 许可证污点传播与 BOM 引擎**：默认拒绝（Default-Deny）、分交付物计算合法许可证集合、拦截受限商业采样与商业 ROMpler 音源单轨泄露，自动评定 `100% Reproducible` / `Open Stems` / `Theory Annotated` 徽章并生成 TASL `CREDITS.md`。
- `apps/server` (`@omp/server`)：本地 `127.0.0.1` 安全沙箱守护服务
  - 强制校验 `Host`/`Origin`（防 DNS Rebinding）、一次性会话 Token 与目录沙箱。
  - WAV 文件哈希 + 剥离头部的纯 PCM 数据哈希双校验、分轨总帧数一致性与**求和与母带互相关 0 采样偏移检测**。
  - 自动探测本机 `FFmpeg` 执行 `ebur128` 响度（LUFS/LRA）、无损母带与 `160k Opus` 预览流**双重真峰值（True Peak）**质检。
- `packages/showcase-builder` (`@omp/showcase-builder`)：零数据库单曲静态开源展厅与内嵌 `LICENSE`/`CREDITS.md` 的 ZIP 打包编译器（支持配置 S3 / Cloudflare R2 / 国内 COS 公共前缀）。
- `apps/studio-web` (`@omp/studio-web`)：轻快 Web 编曲、BOM 锁文件登记、母带质检与展厅一键发布前端工作台（内置纯 WebAudio 零侵权合成音色试听）。
- `registry/open-audio-sources.yaml`：机器可读的核验开源音色、采样源与开源插件白名单基线。
