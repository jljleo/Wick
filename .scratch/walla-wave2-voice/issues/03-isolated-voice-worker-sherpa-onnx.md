# 03: 隔离 `voice-worker`（`utilityProcess` + `sherpa-onnx-node` 本地推理）

**What to build:** 引入 `sherpa-onnx-node` 运行时依赖并构建独立 Electron `utilityProcess` 入口 `voice-worker`，在隔离进程中运行 `Silero VAD`、`SenseVoice-small (int8)` 中英混说 STT 与 `Kokoro-82M (v1.1-zh)` TTS，配合主进程侧惰性拉起、空闲自动回收与零主进程导入护栏，实现离线零付费主力推理引擎。

**Blocked by:** `01: 语音契约、独立配置持久化与 VoiceService 编排内核`

**Status:** ready-for-agent

**Scope & file ownership:**
- **Owned files/dirs:** `package.json`, `package-lock.json`, `electron.vite.config.ts`, `src/voice/voice-worker-contract.ts`, `src/voice/voice-worker.ts`, `src/voice/voice-worker-client.ts`, `test/voice-worker.test.ts`
- **Untouched areas:** `native/macos-helper/*`, `src/electron/host-app.ts`, `src/electron/ipc-manifest.ts`, `src/electron/csp.mjs`, `src/renderer/*`, `src/pi/*`, `electron-builder.yml`

**Canonical contracts:**

```ts
// Host <-> voice-worker postMessage protocol (all Zod .strict(), zero runtime `import 'electron'` in worker — uses process.parentPort)
export type VoiceWorkerRequest =
  | { id: string; type: 'init_stt'; vadModelPath: string; sttModelDir: string; languageHint: 'auto' | 'zh' | 'en' }
  | { id: string; type: 'push_pcm'; pcm16Base64: string; sampleRate: 16000 }
  | { id: string; type: 'finish_stt' }
  | { id: string; type: 'cancel_stt' }
  | { id: string; type: 'synthesize_tts'; ttsModelDir: string; text: string; speed: number }
  | { id: string; type: 'release_models' }
  | { id: string; type: 'shutdown' };

export type VoiceWorkerResponse =
  | { id: string; ok: true; data: Record<string, unknown> }
  | { id: string; ok: false; code: 'invalid_request' | 'model_missing' | 'runtime_unavailable' | 'inference_failed'; message: string };

// Client implements VoiceInferencePort from Ticket 01
export class VoiceWorkerClient implements VoiceInferencePort {
  constructor(input: {
    forkWorker: () => HostChildProcess;
    idleTimeoutMs?: number; // default 5 * 60 * 1000
    requestTimeoutMs?: number;
  });
}
```

- [ ] `package.json` 引入已批准的 `sherpa-onnx-node`（锁版本）；`electron.vite.config.ts` 新增 `voice-worker` 主构建入口产出 `dist/electron/voice-worker.mjs`
- [ ] `src/voice/voice-worker.ts` 仅通过 `process.parentPort` 通信（**不引入运行时 `import 'electron'`**，完全遵守 Electron 入口白名单护栏），严格校验每条消息（Zod `.strict()`），且作为全仓唯一加载 `sherpa-onnx-node` 的模块
- [ ] `init_stt` 校验模型路径存在并加载 `Silero VAD` + `SenseVoice-small (int8)`；`push_pcm` 流式送入内存 VAD 仅保留有效语音段并返回 `vadState`（`'silence' | 'speech' | 'speech_end'`）；`finish_stt` 执行转写并在 `finally` 中立即清零/释放内存音频缓冲，绝不落盘；`cancel_stt` 立即清空缓冲
- [ ] `synthesize_tts` 按 `ttsModelDir` 与 `speed`（`0.8..1.4`）加载 `Kokoro-82M (v1.1-zh)` 合成 16-bit mono PCM 并返回采样率与字节流；模型文件缺失或加载失败时返回结构化错误码 `model_missing` / `inference_failed` 而不炸毁进程
- [ ] `VoiceWorkerClient` 实现惰性启动（空闲时不预拉 Worker）、5 分钟空闲自动发 `shutdown` 回收内存、有界超时取消、异常崩溃拒绝进行中 Promise 并允许下次请求干净重建；`release_models` 与 `shutdown` 均幂等
- [ ] `test/voice-worker.test.ts` 验证：协议 Zod `.strict()` 拒绝非法帧、惰性拉起与空闲回收、崩溃恢复、超时处理、以及读取 `dist/electron/main.mjs` 及其共享 chunk 断言 **零 `sherpa-onnx-node` 运行时依赖**
- [ ] Verification commands pass: `npm run check && npm run build && node --test test/voice-worker.test.ts`
