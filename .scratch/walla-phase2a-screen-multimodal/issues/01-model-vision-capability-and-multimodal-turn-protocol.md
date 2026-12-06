# 01: 模型视觉能力声明与多模态 Turn 协议

**What to build:** 为 Pi 模型目录补充基于原生 `model.input` 的 `supportsImage` 能力标记，并打通 `agent_turn` → `residentProcess` → `residentWorker` → `openPiSession` 的多模态 `images` 传递、非视觉模型硬校验，以及 `ephemeralImages`（仅当轮内存发送、不写入 `session.jsonl` base64）持久化剥离机制。

**Blocked by:** None (can start immediately)

**Status:** done

**Scope & file ownership:**
- Owned: `src/pi/pi-contract.ts`, `src/pi/pi-agent.ts`, `src/core/agent-contract.ts`, `src/core/agent-protocol.ts`, `src/pi/resident-process.ts`, `src/pi/resident-worker.ts`, `src/pi/pi-session.ts`, `test/pi-session.test.ts`, `test/pi-worker-split.test.ts`
- Untouched: `src/core/workbench.ts`, `src/electron/`, `src/renderer/`, `src/storage/store.ts`, `src/storage/saved-session-usage.ts`

**Canonical contracts:**
- `src/pi/pi-contract.ts`:
  - `piCatalogSchema` 的 `models[]` 元素新增 `supportsImage: z.boolean().default(false)`。
- `src/pi/pi-agent.ts`:
  - `piCatalog()` 从 `model.input.includes('image')` 计算 `supportsImage`；`readOpenAIAccountCache()` / `selectChatGPTModels()` 继续以 `runtime.getModels('openai')` 的当前条目展开字段，确保 `supportsImage` 不丢失且兼容旧版 `openai-account-models.json`。
- `src/core/agent-contract.ts` & `src/core/agent-protocol.ts`:
  - `promptImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])`
  - `promptImageSchema = z.object({ data: z.string().min(1), mimeType: promptImageMimeSchema }).strict()`（不设人工张数上限；单条 base64 字符上限设为保护协议内存的合理上限，如 `32 * 1024 * 1024`）。
  - `PromptImage = z.infer<typeof promptImageSchema>`。
  - `residentInputSchema` 的 `agent_turn` 新增可选字段 `images: z.array(promptImageSchema).optional()` 与 `ephemeralImages: z.boolean().optional()`；`AgentProcess['run']` 的入参同步增加可选 `images?: PromptImage[]` 与 `ephemeralImages?: boolean`。
- `src/pi/pi-session.ts`:
  - `openPiSession` 的 `runTurn(request)` 接收 `{ text, images?, ephemeralImages?, maxTurns?, signal, onEvent }`：
    1. 若 `request.images?.length` 且 `!model.input.includes('image')`，立即抛出 `new UserError('当前所选模型不支持图片输入，请先切换支持视觉的模型。', 400)`，不调用 `session.prompt()`；
    2. 调用 `session.prompt(validatedText, { expandPromptTemplates: false, ...(request.images?.length ? { images: request.images } : {}) })`，复用 Pi SDK 内置 `_normalizePromptImages` 缩放与格式适配；
    3. 若 `request.ephemeralImages === true` 且 `request.images?.length`，在该轮 `session.prompt()` 完成后（无论成功、报错或中断，均放在 `finally`），将当前轮写入 `sessionFile` 中对应 `user` 消息的 `ImageContent` 块安全替换为 `{ type: 'text', text: '[图片仅当轮内存发送，未落盘保存]' }`（原子覆写回 `sessionFile`，并保证每行仍严格通过 `sessionHeaderSchema` / `sessionEntrySchema` 与 `readSavedSessionUsage` 校验，且不破坏同一对话前序已持久化的非阅后即焚图片或用量记录）。

**Acceptance criteria:**
- [x] `piCatalog()` 返回的模型对象正确反映 `@earendil-works/pi-ai` 模型 `input` 是否包含 `'image'`（含 OpenAI OAuth 缓存回填场景）。
- [x] `residentProcess` ↔ `residentWorker` ↔ `openPiSession` 可完整透传多张 `PromptImage`（`>= 5` 张不报错），`images` 为空或省略时保持原有纯文本行为。
- [x] 当选中模型 `input` 不含 `'image'` 且传入 `images` 时，`openPiSession` 明确抛出 `400 UserError` 并提示切换支持视觉的模型，绝不静默丢图。
- [x] 当 `ephemeralImages: true` 时，`session.jsonl` 文件中不含任何本次传入图片的 base64 字符串，保留 `[图片仅当轮内存发送，未落盘保存]` 文本占位，且 `readSavedSessionUsage` 对该会话文件解析全绿；`ephemeralImages: false`（默认）时保留 Pi 原生持久化行为。
- [x] Verification commands pass: `npm run check && node --test test/pi-session.test.ts test/pi-worker-split.test.ts`
