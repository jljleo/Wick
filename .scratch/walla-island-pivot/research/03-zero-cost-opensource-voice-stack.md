# 开源零成本桌面语音接入方案调研报告（STT、TTS 与音频采集）

> 调研基准：`/Users/wangli/CodeLead` 仓库现状（`electron@^44.9.0`、`electron-builder@^26.18.0`、`@earendil-works/pi-ai@1.6.0`、`src/electron/csp.mjs`、`src/electron/host-app.ts`、`src/electron/main.ts`、`src/pi/`、`electron-builder.yml`）与官方一级仓库/文档。  
> 核心约束：WALLA 为开源桌面应用，**零成本开箱即用**，不强制用户购买或配置付费语音 API Key，不把模型权重强行塞进 `.dmg` 安装包。

---

## 1. 音频采集、macOS 权限、VAD 与 `src/electron/csp.mjs` 影响

### 1.1 macOS 麦克风与语音识别权限（Electron + `electron-builder.yml`）

1. **Electron 运行时权限 API**（已核对 `node_modules/electron/electron.d.ts` L14637, L14697）：
   - `systemPreferences.getMediaAccessStatus('microphone')`：返回 `'not-determined' | 'granted' | 'denied' | 'restricted' | 'unknown'`。
   - `systemPreferences.askForMediaAccess('microphone')`：仅在 `'not-determined'` 时弹出系统授权框；若此前被拒，必须引导用户去系统设置开启并重启应用（`electron.d.ts` L14620-14623）。
   - 仓库现状：`src/electron/main.ts` L35、L84 目前只接入了 `getMediaAccessStatus('screen')`，尚未接入 `'microphone'`。
2. **Chromium Session 媒体权限拦截**（已核对 `node_modules/electron/electron.d.ts` L13930-13939, L9879, L23853）：
   - `src/electron/host-app.ts` 目前未在 `session.defaultSession` 上注册 `setPermissionCheckHandler` 与 `setPermissionRequestHandler`。
   - 若 Renderer 使用 `navigator.mediaDevices.getUserMedia({ audio: true })`，必须在主进程配置这两个 handler，显式校验 `isAppUrl(requestingOrigin)` 与 `details.mediaType === 'audio'` / `details.mediaTypes?.includes('audio')`，禁止放行非本应用来源请求。
3. **`electron-builder.yml` 缺失的 macOS 打包配置**（已核对 `electron-builder.yml` L19-23）：
   - 当前 `electron-builder.yml` 仅包含 `category`、`target: [dmg]`、`identity`，**缺少 `hardenedRuntime`、`entitlements` 与 `extendInfo`**。
   - 接入麦克风（及可选原生语音识别）必须补齐：
     - `mac.hardenedRuntime: true`、`mac.entitlements` / `mac.entitlementsInherit`：启用 `com.apple.security.device.audio-input`（以及 Electron V8/WASM 常用的 `com.apple.security.cs.allow-jit`）。
     - `mac.extendInfo`：`NSMicrophoneUsageDescription`（必需，否则 macOS 10.14+ 签名包直接崩溃或静默拒权）；若使用 Apple `SFSpeechRecognizer`，还需 `NSSpeechRecognitionUsageDescription`。

### 1.2 采集链路对比：Renderer `AudioWorklet` vs `MediaRecorder` vs 原生 `AVAudioEngine`

| 方案 | 采集延迟 | 输出格式 | 线程与兼容性 | 对 WALLA 的适用性 |
| :--- | :--- | :--- | :--- | :--- |
| **Renderer `getUserMedia` + `AudioWorklet`** | **~3–10 ms**（固定 128 帧块，48 kHz 下约 2.67 ms/tick） | 原始 `Float32Array` PCM（可在 Worklet 内降采样至 16 kHz mono） | 运行在 Chromium 独立高优音频线程，跨平台、零原生编译成本 | **推荐（当使用 `sherpa-onnx` / `whisper.cpp` / 云端时）** |
| **Renderer `MediaRecorder`** | **~100–1000 ms+** | 容器封装流（WebM/Opus） | 浏览器内部缓冲与编码器攒包，即便设置小 timeslice 仍有显著首包与分片延迟 | **不推荐**（仅适合整段录音落盘，不适合实时 VAD 与低延迟交互） |
| **原生 Swift Helper (`AVAudioEngine`)** | **~2–10 ms**（`installTapOnBus` 可调 128/256/512 帧） | 原生 `AVAudioPCMBuffer` | 直连 Core Audio HAL；若语音识别也在 Swift 进程内完成（如 `SFSpeechRecognizer` / `SpeechAnalyzer`），可做到音频零跨进程拷贝 | **仅适合 Tier 0 原生 macOS 识别兜底**（仅限 macOS，需要维护 Swift CLI/helper） |

### 1.3 VAD 静音检测 vs Push-to-Talk（按键说话）

- **Push-to-Talk（PTT，推荐为主交互）**：按住全局快捷键（`globalShortcut` 或悬浮灵动岛交互）开始采集、松手立即截断送入识别，**省去约 300–500 ms 的 VAD 尾部静音等待（hangover）**，避免桌面外放音频误触发。
- **VAD 端点检测（适合长口述切分、去除段首尾静音、防 Whisper 幻觉）**：
  - **方案 A（Renderer WASM）**：`@ricky0123/vad-web`（[ricky0123/vad](https://github.com/ricky0123/vad)，代码 ISC，Silero VAD 权重 MIT）。模型文件约 **2 MB**，但连同 `onnxruntime-web` WASM 运行时总资源负载约 **~10 MB**，且受 Renderer CSP 与 Blob Worker 限制。
  - **方案 B（主进程 / `utilityProcess` 原生 C++ VAD，强烈推荐）**：直接复用 `sherpa-onnx-node` 内置的 C++ `VoiceActivityDetector` + `silero_vad.onnx`（约 **2 MB**，MIT，[k2-fsa/sherpa-onnx](https://github.com/k2-fsa/sherpa-onnx)）。Renderer 只负责 `AudioWorklet` 采集 16 kHz PCM 并通过 IPC 推送，**完全不在 Renderer 加载 ONNX/WASM**。

### 1.4 对 `src/electron/csp.mjs` 与 `src/electron/host-app.ts` 的精确影响

核对当前代码：
- `src/electron/csp.mjs` L10-21：生产环境为 `default-src 'self'; script-src 'self'; style-src 'self' 'nonce-...'; img-src 'self' data:; font-src 'self'; connect-src 'none'; ...`（未显式声明 `worker-src` 与 `media-src`，回退到 `default-src 'self'`）。
- `src/electron/host-app.ts` L237：`registerSchemesAsPrivileged([{ scheme: this.#scheme, privileges: { standard: true, secure: true } }])` **未开启 `supportFetchAPI: true`**；L583-586 `loadAppResource` 仅允许 `.html/.js/.css/.svg/.png/.woff2` 后缀。

两条路线的 CSP 影响差异极大：

1. **若在 Renderer 运行 WASM VAD（`@ricky0123/vad-web` / `onnxruntime-web`）**：
   - 必须放宽 `src/electron/csp.mjs`：`script-src` 需增加 `'wasm-unsafe-eval'`；`worker-src` 需 `'self' blob:`；`connect-src` 需至少 `'self' blob:`（否则 `fetch` 本地 `.onnx`/`.wasm` 会被 `connect-src 'none'` 拦截）。
   - `host-app.ts` 需开启 `supportFetchAPI: true`，并在 `loadAppResource` 白名单增加 `.wasm`（`application/wasm`）与 `.onnx`（`application/octet-stream`）。
2. **若将 VAD / STT / TTS 全部放在 `utilityProcess`（推荐架构，对齐现有 `src/pi/pi-session-worker.ts`）**：
   - **可继续保持生产环境 `connect-src 'none'` 与 `script-src 'self'`**，无需引入 `'wasm-unsafe-eval'` 或 `blob:` worker！
   - `AudioWorklet` 不使用 `Blob` URL，改为打包为静态文件（例如 `goallead://app/worklets/pcm-capture.js`），仅需在 `host-app.ts` L237 给 `goallead` 协议补充 `supportFetchAPI: true`（供 `audioWorklet.addModule()` 加载 `'self'` 静态脚本）。
   - TTS 播放若直接把主进程返回的 PCM/Float32 通过 `AudioContext` 播放，**无需修改 `media-src`**；若使用 `<audio src="blob:...">` 播放 WAV/MP3，则仅需在 `csp.mjs` 增加 `media-src 'self' blob:`。

---

## 2. 开源零成本 STT 选型对比（重点：中文与中英混说）

### 2.1 候选方案实测参数与能力对比

| 方案 | 代码/权重许可 | 模型体积（磁盘 / 内存） | 中英混说能力 | 延迟与硬件利用（Apple Silicon / Intel Mac） | Electron 集成方式 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **macOS 原生 `SFSpeechRecognizer`**<br>(`requiresOnDeviceRecognition = true`) | 系统 API（闭源免费，零下载） | 0 MB（依赖用户系统已下载听写包） | 一般（常见英文词可识别，技术专有名词混说较弱） | 低延迟；但有约 **1 分钟**连续识别时长上限；若未下载中文离线包则 `supportsOnDeviceRecognition == false` 会失败 | 需独立 Swift CLI/Helper（约几十 KB），不能在纯 Node 中直接调用 |
| **macOS 26 `SpeechAnalyzer` + `SpeechTranscriber`** | 系统 API（WWDC25，macOS 26+） | 0 MB（通过 `AssetInventory` 按需系统托管） | 较强（新一代端侧模型，取消 1 分钟限制） | Apple Silicon 上极快（ANE 加速）；**重大限制：仅限 macOS 26+，且 Intel Mac 上 `isAvailable` 常为 `false`** | 需 Swift Helper（针对 macOS 26+ 分支启用） |
| **`sherpa-onnx` + `SenseVoice-small` (int8)** | 框架 **Apache-2.0**<br>模型 FunASR/FunAudioLLM 开源许可 | `model.int8.onnx` **~228–239 MB**（fp32 ~895 MB）；运行时约 ~400–600 MB RAM | **优秀**（原生支持中/英/粤/日/韩，内置标点与语种识别，中英夹杂技术词表现稳健） | 非自回归架构，**RTF ~0.05**（1 秒语音约 50 ms，短句 **20–50 ms** 出字）；Apple Silicon 与 Intel x64 CPU 均极快；原生离线模型，搭配 `Silero VAD` 实现准流式/PTT | **`sherpa-onnx-node`**（N-API 预编译包 `sherpa-onnx-darwin-arm64` / `x64`）跑在 `utilityProcess`，或独立 CLI |
| **`sherpa-onnx` + `Paraformer` zh-en 流式** | 框架 **Apache-2.0**<br>模型 FunASR 开源许可 | `encoder.int8.onnx` **~158 MB** + `decoder.int8.onnx` **~68 MB**（合计 **~226 MB**） | **强**（专门针对中英双语流式训练） | 真正的逐帧流式识别（边说边出字），CPU 推理快；Apple Silicon 与 Intel 均可用 | 同上（`sherpa-onnx-node` `OnlineRecognizer`） |
| **`whisper.cpp`** (`small` / `large-v3-turbo`) | **MIT** | `small`: ~466 MiB (~852 MB RAM)<br>`large-v3-turbo`: FP16 ~1.5 GiB；`q5_0` **~574 MB** (~1.5–2 GB RAM) | `large-v3-turbo` **极强**；`small` 中英混说明显偏弱 | Apple Silicon 支持 **Metal + CoreML ANE**（需额外打包或生成 `.mlmodelc`）；**Intel Mac 纯 CPU 跑 `turbo` 较慢**；**致命 caveats**：静音/短促 PTT 极易出现幻觉重复，必须前置 Silero VAD 并调优 `no_speech_thold` | 原生 `whisper-cli` / server 子进程或 Node addon |
| **`Moonshine` v2** (`Mandarin Tiny Streaming`) | 代码与流式模型 **MIT**（旧版非流式为非商用协议） | ~34M 参数（量化约 **~26 MB**） | **弱（不适合中英混说）**：Moonshine 采用单语特化路线（"Flavors of Moonshine"），v1 仅英文，v2 `Mandarin Tiny` 为中文特化（CER ~16.1%），对中英代码/术语混说能力远不如 SenseVoice/Paraformer | 极快（滑动窗口局部注意力流式编码器），CPU 极省资源 | `@moonshine-ai/moonshine-wasm` 或 `sherpa-onnx` |

### 2.2 STT 结论与推荐

- **首选主力引擎（按需下载）**：**`sherpa-onnx` + `SenseVoice-small (int8)` + `Silero VAD`**（总下载 ~230 MB）。
  - 理由：中英混说与标点开箱即用、非自回归延迟极低（RTF ~0.05，Intel Mac 无 ANE 也能流畅跑）、单进程即可同时承担 VAD + STT +（可选）TTS、`sherpa-onnx-node` 官方已发布 `darwin-arm64` 与 `darwin-x64` 预编译二进制，且工程上可直接放进 WALLA 既有的 Electron `utilityProcess` 架构中隔离运行。
- **零下载兜底引擎（Tier 0）**：轻量级 macOS Swift Helper（优先检测 macOS 26+ `SpeechTranscriber.isAvailable`，否则回退 `SFSpeechRecognizer`；仅当 `supportsOnDeviceRecognition` 或用户授权系统听写时启用，确保不强迫下载即能体验语音输入）。
- **可选高精/流式扩展位**：若用户希望“边说边实时上屏”，可在同一 `sherpa-onnx` 引擎下切换加载 `streaming-paraformer-bilingual-zh-en`（~226 MB）；`whisper.cpp`（`large-v3-turbo-q5_0`）适合作为 Apple Silicon 高配用户的可选重型模型，不作为默认首选项。

---

## 3. 开源零成本可选 TTS 选型对比

### 3.1 候选方案对比

| 方案 | 许可 | 模型体积 | 音质与中英双语表现 | 集成与工程风险 |
| :--- | :--- | :--- | :--- | :--- |
| **macOS 原生 `AVSpeechSynthesizer`** | 系统 API（零下载） | 0 MB | 默认 compact 语音偏机械；若用户在系统「辅助功能 → 朗读内容」下载了 `enhanced` / `premium` 语音则较自然。支持中英混读；**注意：系统品牌化 Siri 语音不向第三方 App 公开** | 零安装包增量、可由极小 Swift helper 调用；适合作为 **Tier 0 零下载兜底** |
| **`Kokoro-82M` (`v1.1-zh` via `sherpa-onnx`)** | **Apache-2.0**（`Kokoro` 与 `sherpa-onnx` 均为 Apache-2.0） | `kokoro-int8-multi-lang-v1_1` 压缩包 **~130–150 MB**（含 `model.int8.onnx`、103 说话人 `voices.bin` ~50 MB、词典）；FP32 模型约 339 MB | **极佳**（82M 神经声学模型，`v1.1-zh` 专项加入 100+ 小时中文训练数据，中英双语自然度显著优于传统 VITS） | **关键踩坑避让**：JS 包装 `kokoro-js` 依赖 Python `misaki[zh]`（`jieba`+`pypinyin`），在纯 Node/Electron 中无法直接运行中文；而 **`sherpa-onnx` 已用纯 C++ 实现 `kokoro-multi-lang-lexicon` 前端**，可直接在 `sherpa-onnx-node` 内免 Python 跑通 `kokoro-int8-multi-lang-v1_1`！ |
| **`sherpa-onnx` + `Matcha-icefall-zh-en`** | **Apache-2.0** | `matcha-icefall-zh-en.tar.bz2` **~126.5 MB**（含声学模型 + `vocos-16khz-univ.onnx`） | 较好（中英双语流匹配合成，1 说话人，自然度高于 VITS，略逊于 Kokoro v1.1） | 同上，纯 C++/Node `OfflineTts`，免 Python |
| **`sherpa-onnx` + `vits-melo-tts-zh_en`** | 代码与模型 **MIT** | `model.onnx` ~163 MB，压缩包 **~160–170 MB**（解压约 347 MB） | 良好（经典中英混读模型，韵律稳定） | 同上，纯 C++/Node，但解压体积偏大 |
| **`sherpa-onnx` + `vits-piper-zh_CN-huayan-medium`** | 工具 MIT；数据集按具体音色（如 PlayVoice） | **~58–64 MB**（`x_low` 约 20–25 MB） | 仅纯中文较好，**英文单词混读较差**，音色较平 | 最轻量级下载，但不适合程序员高频中英混说场景 |

### 3.2 明确排除：非官方逆向免费在线 TTS 封装（如 `edge-tts` / `node-edge-tts`）

**不得将 `edge-tts` 等逆向接口作为开源项目的主干 TTS 方案**，原因如下：
1. **高频接口失效风险**：相关浏览器的朗读后端接口已多次迁移并引入动态反滥用 DRM 令牌校验，社区逆向客户端频繁大面积出现 `HTTP 403 Forbidden` / `WSServerHandshakeError` 握手失败。
2. **协议与合规风险**：绕过官方授权直接调用免费在线网页接口违反服务条款（ToS），开源项目打包分发易触发封禁与合规风险。
3. **离线不可用**：与桌面端「断网可用、本地零延迟」目标相悖。

---

## 4. 开源分发体积控制与零门槛开箱体验（三层渐进架构）

结合仓库现有 `electron-builder.yml` 与 `src/electron/profile-paths.ts`（`userData` 目录及 `GoalLead` → `WALLA` 迁移逻辑），建议采用 **三层渐进语音架构**：

```text
用户按下语音键 (PTT) / 开启语音播报
   │
   ├─► [Tier 1：已下载本地开源模型] (首选推荐体验)
   │      Electron utilityProcess (sherpa-onnx-node)
   │      ├─ VAD: silero_vad.onnx (~2 MB)
   │      ├─ STT: SenseVoice-small int8 (~230 MB)  [或 Paraformer zh-en 流式]
   │      └─ TTS (可选): kokoro-int8-multi-lang-v1_1 (~140 MB) 或 matcha-icefall-zh-en (~126 MB)
   │
   ├─► [Tier 0：零下载即时兜底] (开箱首日即可用，安装包仅增量 <2 MB)
   │      macOS 原生轻量 Swift Helper
   │      ├─ STT: macOS 26+ SpeechTranscriber → 回退 SFSpeechRecognizer (on-device)
   │      └─ TTS: AVSpeechSynthesizer (检测并优先选用系统已安装的 enhanced/premium 语音)
   │
   └─► [Tier 2：多模态 LLM 透传扩展位] (可选增强，绝不强制)
          复用 data/pi/auth.json 中的用户已有供应商凭证
```

### 4.1 保持 `.dmg` 精简的具体分发策略

1. **安装包零大权重**：`.dmg` **不打包** 任何 ONNX/GGML 模型文件，仅打包 `sherpa-onnx-node` 对应平台原生 `.node`/`.dylib`（注意在 `electron-builder.yml` 保持 `asarUnpack: ["node_modules/**/*.node", "node_modules/sherpa-onnx-darwin-*/**"]`）与极小的 macOS 原生语音 Swift helper（如有）。安装包增量控制在 **~15–25 MB** 以内。
2. **主进程可控下载与国内镜像回退**：
   - 模型统一由 Electron 主进程（通过 `net.fetch` 走系统/应用代理）下载到 `app.getPath('userData')/data/models/`（受 `src/electron/profile-paths.ts` 统一管理，不随应用升级丢失）。
   - **下载源策略**：首选 GitHub Releases / HuggingFace 官方直链，自动探测超时/不可达时无缝回退 **ModelScope（`modelscope.cn`）** 或 **`hf-mirror.com`** 镜像；下载过程写入 `.part` 临时文件并做 **SHA-256 校验**通过后再原子重命名生效，防半截损坏模型。
   - **按功能分层引导**：应用内设置页提供「一键下载离线语音包（~230 MB，中文+英文高精识别）」与独立的「下载神经网络语音朗读包（可选，~130–145 MB）」按钮；未下载前默认即可用 Tier 0 原生能力或纯文字输出。

### 4.2 Tier 2「多模态音频 LLM 透传」扩展位与 `src/pi/` 现状核验

> **代码级关键核对结论**：通过检查 `node_modules/@earendil-works/pi-ai/dist/providers/model-schema.d.ts`（L4, L9）与 `types.d.ts`（L377-381），当前版本 **`@earendil-works/pi-ai@1.6.0` 的 `MODEL_INPUT_MODALITIES` 仅支持 `readonly ["text", "image"]`**，`UserMessage.content` 也只允许 `string | (TextContent | ImageContent)[]`，**尚无 `'audio'` 模态类型**（`src/pi/pi-agent.ts` L162 与 `src/pi/pi-session.ts` L83 也仅检查 `model.input.includes('image')`）。

因此 Tier 2 扩展位的设计边界必须明确：
1. **不耦合 `pi-ai` 主对话流**：在 `@earendil-works/pi-ai` 尚未原生支持 `audio` 输入块之前，不要强行把音频塞入 `UserMessage`。
2. **作为可选 Provider 直连适配器保留**：仅当用户在设置中**显式开启**「使用已连接账号的云端语音/多模态音频识别」，且 `data/pi/auth.json` 中存在支持音频接口的供应商凭证时，主进程可经 `ModelRuntime` 读取对应凭证，通过 `net.fetch` 调用其转录/音频端点作为可选旁路；一旦失败或离线，自动降级回 Tier 1 本地 `sherpa-onnx` 或 Tier 0 系统原生识别。
