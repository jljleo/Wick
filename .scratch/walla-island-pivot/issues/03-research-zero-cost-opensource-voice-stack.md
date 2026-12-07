# 调研开源零成本桌面语音接入方案（STT、TTS 与音频采集）

Type: research
Status: resolved

## Question

结合本开源项目定位（不能强制用户为语音能力付费，不能强依赖用户已有付费语音供应商），查证官方仓库/文档与本仓库 `src/electron/csp.mjs`、`src/pi/`、`package.json`，评估零成本开源桌面语音方案：

1. **音频采集、权限与流式端点检测**：Electron macOS 麦克风权限（`getMediaAccessStatus('microphone')` / `askForMediaAccess`）、Renderer `AudioWorklet`/`MediaRecorder` vs 主进程/原生音频采集的延迟与兼容性、VAD 静音检测与按键说话（Push-to-Talk）实现，以及对 `src/electron/csp.mjs`（`connect-src 'none'` / `media-src`）的影响。
2. **开源零成本 STT 选型对比（重点面向中文与中英混说）**：对比 macOS 原生离线识别（`SFSpeechRecognizer` `requiresOnDeviceRecognition` / 新系统语音 API）、`sherpa-onnx`（`SenseVoice` / `Paraformer`）、`whisper.cpp`（CoreML / Metal）、`Moonshine` 等在 Apple Silicon 与 Intel Mac 上的识别准确率、首字/整句延迟、模型体积、Node/Electron 集成方式（WASM vs 原生二进制 / Swift helper）及开源许可证。
3. **开源零成本可选 TTS 选型对比**：对比 macOS 原生 `AVSpeechSynthesizer`、`Kokoro-82M`（ONNX / MLX）、`sherpa-onnx` TTS（MeloTTS / Matcha / Piper）等的音质、中英双语表现、体积与许可，并明确指出非官方逆向接口（如部分免费在线 TTS 封装）的稳定性与合规风险。
4. **开源分发与零门槛开箱体验**：如何在控制安装包体积的前提下设计「零下载原生兜底 + 应用内按需下载开源语音模型（支持国内镜像回退）」架构，并保留「若用户已配置支持音频的多模态 LLM 供应商则可选透传」的扩展位。

## Answer

已完成查证并沉淀于 [03-zero-cost-opensource-voice-stack.md](../research/03-zero-cost-opensource-voice-stack.md)，核心结论如下：

- **采集与权限架构**：优先采用「Renderer 静态 `AudioWorklet` 采集 16 kHz PCM + Electron `utilityProcess` 运行 `sherpa-onnx-node`（C++ `Silero VAD` + STT + TTS）」，该方案可使 `src/electron/csp.mjs` 在生产环境继续严守 `connect-src 'none'` 与 `script-src 'self'`（仅需给 `goallead://` 协议开启 `supportFetchAPI: true`），避免引入 `'wasm-unsafe-eval'`；同时需在 `electron-builder.yml` 补齐 `hardenedRuntime`、`com.apple.security.device.audio-input` entitlement 与 `NSMicrophoneUsageDescription`，并在 `host-app.ts` 注册 `setPermissionCheckHandler` / `setPermissionRequestHandler`。
- **零成本 STT 选型**：首选按需下载 **`sherpa-onnx` + `SenseVoice-small (int8)`**（约 230 MB，RTF ~0.05，Apple Silicon 与 Intel Mac 均流畅，中英混说与标点表现最好，Apache-2.0 框架）；若需逐字流式可切换 `Paraformer` zh-en（~226 MB）；`whisper.cpp`（MIT）依赖 Metal/CoreML 且易在静音段产生幻觉；`Moonshine v2` Mandarin 为单语小模型不擅长中英技术混说；macOS 原生 `SFSpeechRecognizer` / macOS 26 `SpeechAnalyzer` 作为零下载 Tier 0 兜底（注意 Intel Mac 与离线包缺失限制）。
- **零成本可选 TTS 选型**：Tier 0 使用 macOS `AVSpeechSynthesizer`（零下载，可用系统增强语音但无法调用品牌化 Siri 音色）；高质量可选下载推荐通过 **`sherpa-onnx` 运行 `kokoro-int8-multi-lang-v1_1`**（Apache-2.0，约 130–150 MB，自带 C++ 中文分词词典免 Python 依赖，避开了 `kokoro-js` 缺乏中文 `misaki` G2P 的瓶颈）或 `matcha-icefall-zh-en`（Apache-2.0，~126.5 MB）；**严禁**依赖非官方逆向在线 TTS 接口（存在 403 断流与 ToS 风险）。
- **三层渐进分发与 Tier 2 扩展位**：保持 `.dmg` 不内嵌模型权重，通过主进程 `net.fetch` + SHA-256 校验 + GitHub/HuggingFace/ModelScope（`hf-mirror`）镜像回退将模型落盘至 `userData/data/models/`；经核实 `@earendil-works/pi-ai@1.6.0` 目前仅支持 `text | image` 输入模态，故 Tier 2 多模态音频透传应设计为基于 `data/pi/auth.json` 凭证的可选旁路适配器，不改变本地零成本闭环。
