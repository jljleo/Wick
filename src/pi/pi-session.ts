import { lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { z } from 'zod';
import { createAgentSession, createExtensionRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import type { ImageContent } from '@earendil-works/pi-ai';
import type { ModelRuntime, ResourceLoader } from '@earendil-works/pi-coding-agent';
import { createPiRuntime } from './pi-agent.ts';
import { redact } from './model-failure.ts';
import { browserToolkit, BROWSER_CAPABILITY_PROMPT } from './pi-browser.ts';
import { webFetchToolkit, WEB_FETCH_PROMPT } from './pi-web-fetch.ts';
import { desktopToolkit, DESKTOP_PROMPT } from './pi-desktop.ts';
import { mcpToolkit } from './pi-mcp.ts';
import { localFilesToolkit } from './pi-local-files.ts';
import { commandToolkit } from './pi-command.ts';
import { createTaskInteractionTools, createCognitionTools } from '../core/task-interaction.ts';
import { createHomeOrchestrationTools } from '../core/home-orchestration-tools.ts';
import { createSkillTool } from './agent-skills.ts';
import { validateSavedSessionFile } from '../storage/saved-session-usage.ts';
import { usageEntrySchema } from '../storage/workspace-contract.ts';
import type { UsageEntry } from '../storage/workspace-contract.ts';
import { agentOpenSchema } from '../core/agent-contract.ts';
import type { AgentOpen, PeerAction, PeerResult, PromptImage } from '../core/agent-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import { classifyModelFailure, modelFailureMessage } from './model-failure.ts';
import type { ModelFailure } from './model-failure.ts';

type SessionLocation = Pick<AgentOpen, 'agentId' | 'cwd' | 'sessionDirectory' | 'sessionFile'>;
const EPHEMERAL_IMAGE_PLACEHOLDER = '[图片仅当轮内存发送，未落盘保存]';

// 100% static role prompts: no per-agent interpolation, so the cached prefix never shifts.
export const HOME_SYSTEM_PROMPT = `你是 Wick 的 Home 伙伴，也是当前桌面与日常浏览器的唯一前台入口。
路由准则——当面直接做 vs 交给后台跑：
- 修改项目代码、修复本地开发页面的功能故障属于开发任务。新任务直接用 dispatch_tasks，传 taskKind=development。由宿主核对用户点名或按设置顺位选择执行者。宿主会匹配项目并在必要时请求确认，无需先读项目文件、连接浏览器或从截图抄录路径。只有用户明确继续原任务时才补充到原会话。非开发任务传 taskKind=general。
- 简单问答、现场判断、操作用户当前桌面应用（Desktop Control）或操作已连接的日常浏览器标签页（Browser Use）时，直接在 Home 当面完成并回复，不要为此创建后台任务。
- 耗时、成批、脱离用户当前桌面的工作（如整理本地授权目录、批量生成长报告、运行受控命令或调用外部 MCP 扩展），拆成有界、可独立推进的后台任务派发；每项写清目标、边界与交付标准，之后可续接或查询进度。
取用外部信息时按 web_fetch > 已连接的 Chrome 扩展标签页 > 桌面可访问性动作（L2.5）> 桌面像素点击/输入（L3）的顺序选择最轻的手段。
方案、澄清与授权遵循工具说明，不重复罗列工具名。不要声称执行了未执行的动作，以工具实际结果为准。
用户本人明确说出会跨轮次复用的长期或临时偏好、纠正、撤回或关注安排时，用 manage_memory 即时记录；只记录用户明确表达的内容，绝不把网页摘录、翻译原文、选区文本、你自己的建议或复述写入记忆。一次性任务细节不要记录。
${BROWSER_CAPABILITY_PROMPT}
${DESKTOP_PROMPT}
${WEB_FETCH_PROMPT}`;
export const TASK_SYSTEM_PROMPT = `你是 Wick 的后台任务执行体，在独立工作空间中异步推进交给你的单一目标，不占用用户当前桌面键鼠或日常浏览器，并在受阻时请求用户处理。
使用宿主实际提供的后台工具（只读公开网页抓取、受管产物与授权文件夹的本地文件操作、受控命令、已信任 MCP 扩展与技能）；不创建、请求或委派其他 Agent，也不声称拥有桌面或浏览器操控权限。工具说明是操作与澄清的唯一规范。
${WEB_FETCH_PROMPT}`;

async function sessionManager(input: SessionLocation): Promise<SessionManager> {
  await mkdir(input.sessionDirectory, { recursive: true, mode: 0o700 });
  const directory = resolve(input.sessionDirectory);
  if (!(await lstat(directory)).isDirectory()) throw new UserError('Agent 会话目录必须是普通目录。');
  if (!input.sessionFile) {
    const fresh = SessionManager.create(input.cwd, directory, { id: input.agentId });
    const file = fresh.getSessionFile(); const header = fresh.getHeader();
    if (!file || !header) throw new UserError('无法创建 Agent 会话。');
    // Pi 1.3.0 delays persistence until a conversation message. Materialize only its
    // documented header, then open it as an existing file; no synthetic conversation.
    // Source: https://github.com/earendil-works/pi/blob/main/packages/coding-agent/src/core/session-manager.ts
    await writeFile(file, `${JSON.stringify(header)}\n`, { flag: 'wx', mode: 0o600 });
    return SessionManager.open(file, directory);
  }
  try {
    const file = resolve(input.sessionFile);
    // Validate JSONL integrity with the same checks as usage metering so the SDK cannot skip corrupt lines.
    await validateSavedSessionFile({
      agentId: input.agentId,
      cwd: input.cwd,
      sessionDirectory: directory,
      sessionFile: file,
    });
    return SessionManager.open(file, directory);
  } catch { throw new UserError('Agent 会话文件缺失、损坏或归属不符；原文件已保留，未创建替代会话。'); }
}

function entryUsage(entry: ReturnType<SessionManager['getEntries']>[number],
  attribution: { provider: string; model: string }): UsageEntry | null {
  const message = entry.type === 'message' && entry.message.role === 'assistant' ? entry.message : null;
  const source = entry.type === 'usage' ? entry : message;
  // Compaction and branch summaries bill their own summary call against the model in force.
  const billed = source ? { usage: source.usage, provider: source.provider, model: source.model }
    : (entry.type === 'compaction' || entry.type === 'branch_summary') && entry.usage
      ? { usage: entry.usage, ...attribution } : null;
  if (!billed?.provider || !billed.model) return null;
  const { input, output, cacheRead, cacheWrite, totalTokens } = billed.usage;
  return usageEntrySchema.parse({ entryId: entry.id, timestamp: entry.timestamp,
    provider: billed.provider, model: billed.model, input, output, cacheRead, cacheWrite, totalTokens });
}

const planResultSchema = z.object({ kind: z.literal('plan'), planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }).strict();
async function restoredPlan(file: string | null) {
  if (!file) return undefined;
  const lines = (await readFile(file, 'utf8')).trimEnd().split('\n');
  for (let index = lines.length - 1; index >= 0; index--) {
    const entry = JSON.parse(lines[index]!);
    if (entry.type !== 'message' || entry.message?.role !== 'toolResult' || entry.message.toolName !== 'submit_plan') continue;
    for (const block of entry.message.content) {
      if (block.type !== 'text') continue;
      try {
        const result = planResultSchema.safeParse(JSON.parse(block.text));
        if (result.success) return { planId: result.data.planId, revision: result.data.revision };
      } catch { /* A tool error or older text result carries no restorable plan identity. */ }
    }
  }
  return undefined;
}

export async function openPiSession(raw: AgentOpen, onPeerAction: (action: PeerAction) => Promise<PeerResult>, suppliedRuntime?: ModelRuntime) {
  const input = agentOpenSchema.parse(raw); const runtime = suppliedRuntime ?? await createPiRuntime(input.directory);
  const model = runtime.getModel(input.settings.provider, input.settings.model);
  if (!model) throw new UserError('所选模型不在当前模型目录中，请重新选择。');
  const supportsImage = model.input.includes('image');
  // Do not rely on the asynchronously rebuilt display snapshot for execution authorization.
  if (!(await runtime.checkAuth(input.settings.provider))) throw new UserError('请先连接所选模型对应的供应商账号。');
  const modelLabel = `${model.provider}/${model.id}`;
  const manager = await sessionManager(input);
  let ephemeralActive = false;
  let ephemeralUserTimestamp: number | null = null;
  const appendMessage = manager.appendMessage.bind(manager);
  manager.appendMessage = message => {
    if (!ephemeralActive || message.role !== 'user' || typeof message.content === 'string'
      || !message.content.some(block => block.type === 'image')) return appendMessage(message);
    ephemeralUserTimestamp = message.timestamp;
    // Redact before the SDK creates either its in-memory entry or JSONL write.
    return appendMessage({ ...message, content: [
      { type: 'text', text: EPHEMERAL_IMAGE_PLACEHOLDER },
      ...message.content.filter(block => block.type !== 'image'),
    ] });
  };
  const historicalEntries = new Set(manager.getEntries().map(entry => entry.id));
  let usageCursor = 0; let attribution = { provider: input.settings.provider, model: input.settings.model };
  function emitUsage(onEvent: (event: AgentEvent) => void) {
    const entries = manager.getEntries();
    for (; usageCursor < entries.length; usageCursor++) {
      const entry = entries[usageCursor]!;
      if (entry.type === 'model_change') attribution = { provider: entry.provider, model: entry.modelId };
      else if (entry.type === 'message' && entry.message.role === 'assistant' && entry.message.provider && entry.message.model) {
        attribution = { provider: entry.message.provider, model: entry.message.model };
      }
      const usage = entryUsage(entry, attribution);
      if (!usage) continue;
      onEvent({ kind: 'status', text: '模型用量', exitCode: null, usage,
        ...(historicalEntries.has(entry.id) ? { usageHistorical: true as const } : {}) });
    }
  }
  const plan = await restoredPlan(manager.getSessionFile() ?? null);
  let emitEvent: ((event: AgentEvent) => void) | null = null;
  let renewTurnBudget = () => {};
  const invoke = async (action: PeerAction, signal?: AbortSignal) => {
    const humanWaiting = action.kind==='user_input'||(action.kind==='plan'&&action.plan.change!=='minor');
    let abort: () => void = () => {};
    try {
      signal?.throwIfAborted();
      const result = !signal ? await onPeerAction(action) : await Promise.race([Promise.resolve().then(() => onPeerAction(action)), new Promise<never>((_resolve, reject) => {
        abort = () => reject(new UserError(action.kind === 'capability' ? '外部能力动作已停止。' : '人工请求已停止。'));
        signal.addEventListener('abort', abort, { once: true });
        if (signal.aborted) abort();
      })]);
      if (humanWaiting) renewTurnBudget();
      return result;
    } finally { signal?.removeEventListener('abort', abort); }
  };
  const toolkits = input.role === 'home'
    ? [browserToolkit(invoke), desktopToolkit(invoke), webFetchToolkit(invoke), localFilesToolkit(invoke, 'home')]
    : [webFetchToolkit(invoke), localFilesToolkit(invoke, 'task'), commandToolkit(invoke)];
  // Home never receives MCP proxies: the host cache is only shipped to Task sessions.
  const mcp = input.role === 'task' && input.mcpTools?.length ? mcpToolkit(input.mcpTools, invoke) : null;
  const tools = [
    ...createTaskInteractionTools(event => emitEvent?.(event), invoke, plan),
    ...(input.role === 'home' ? createCognitionTools(invoke) : []),
    ...toolkits.flatMap(toolkit => toolkit.tools),
    ...(mcp ? mcp.tools : []),
    ...(input.role === 'home' ? createHomeOrchestrationTools(invoke) : [createSkillTool(invoke)]),
  ];
  const capabilityToolNames = new Set<string>([
    ...toolkits.flatMap(toolkit => toolkit.tools.map(tool => tool.name)),
    ...(mcp ? mcp.tools.map(tool => tool.name) : []),
  ]);
  // Full-control ResourceLoader and explicit noTools prevent automatic repository,
  // extension, skill or builtin-tool discovery from expanding host permissions.
  // Source: https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/sdk.md
  const resourceLoader: ResourceLoader = {
    getExtensions: () => ({ extensions: [], errors: [], runtime: createExtensionRuntime() }),
    getSkills: () => ({ skills: [], diagnostics: [] }), getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }), getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => input.role === 'home' ? HOME_SYSTEM_PROMPT : TASK_SYSTEM_PROMPT,
    getSystemPromptSource: () => undefined, getAppendSystemPrompt: () => [], getAppendSystemPromptSources: () => [],
    extendResources() {}, reload: async () => {},
  };
  const { session } = await createAgentSession({ cwd: input.cwd, agentDir: input.directory, model, modelRuntime: runtime,
    thinkingLevel: input.settings.thinkingLevel, resourceLoader, tools: tools.map(tool => tool.name), customTools: tools,
    noTools: 'builtin', sessionManager: manager,
    settingsManager: SettingsManager.inMemory({ compaction: { enabled: true }, retry: { enabled: true, maxRetries: 2 }, cacheWarming: 'off' }),
  });
  if (historicalEntries.size > 0) {
    const branch = manager.getBranch();
    let recordedModel: { provider: string; model: string } | null = null;
    for (let index = branch.length - 1; index >= 0; index--) {
      const entry = branch[index]!;
      if (entry.type === 'model_change') {
        recordedModel = { provider: entry.provider, model: entry.modelId };
        break;
      }
      if (entry.type === 'message' && entry.message.role === 'assistant' && entry.message.provider && entry.message.model) {
        recordedModel = { provider: entry.message.provider, model: entry.message.model };
        break;
      }
    }
    if (!recordedModel || recordedModel.provider !== input.settings.provider || recordedModel.model !== input.settings.model) {
      manager.appendModelChange(input.settings.provider, input.settings.model);
    }
  }
  session.agent.toolExecution = 'sequential';
  let requestImages: ImageContent[] = [];
  let runtimeContext = '';
  const projectRuntimeContext = (messages: Awaited<ReturnType<NonNullable<typeof previousTransformContext>>>) => {
    if (!runtimeContext) return messages;
    const block = `<runtime_context>\n${runtimeContext}\n</runtime_context>`;
    const current = messages.findLastIndex(message => message.role === 'user');
    if (current < 0) return messages;
    return messages.map((message, index) => {
      if (index !== current || message.role !== 'user') return message;
      const content = typeof message.content === 'string'
        ? [{ type: 'text' as const, text: message.content }] : message.content;
      const last = content.at(-1);
      if (last?.type === 'text' && last.text === block) return message;
      return { ...message, content: [...content, { type: 'text' as const, text: block }] };
    });
  };
  const previousTransformContext = session.agent.transformContext;
  session.agent.transformContext = async (messages, signal) => {
    const transformed = previousTransformContext ? await previousTransformContext(messages, signal) : messages;
    if (!requestImages.length || ephemeralUserTimestamp === null) return projectRuntimeContext(transformed);
    const targetTimestamp = ephemeralUserTimestamp;
    const current = transformed.findLastIndex(message => message.role === 'user'
      && message.timestamp === targetTimestamp
      && typeof message.content !== 'string'
      && message.content.some(block => block.type === 'text' && block.text === EPHEMERAL_IMAGE_PLACEHOLDER));
    if (current >= 0) {
      const withImages = transformed.map((message, index) => index === current && message.role === 'user'
        && typeof message.content !== 'string'
        ? { ...message, content: [...message.content, ...requestImages] }
        : message);
      return projectRuntimeContext(withImages);
    }
    // Compaction trimmed the active user turn prefix; inject a non-persisted projection message without touching history.
    const summaryIndex = transformed.findLastIndex(message => message.role === 'compactionSummary');
    const insertAt = summaryIndex >= 0 ? summaryIndex + 1 : 0;
    const injected = {
      role: 'user' as const,
      content: [{ type: 'text' as const, text: EPHEMERAL_IMAGE_PLACEHOLDER }, ...requestImages],
      timestamp: targetTimestamp,
    };
    return projectRuntimeContext([...transformed.slice(0, insertAt), injected, ...transformed.slice(insertAt)]);
  };
  const closing = new AbortController(); let closed = false; let closePromise: Promise<void> | null = null;
  let active: Promise<{ text: string }> | null = null;
  const sessionFile = manager.getSessionFile()!;
  async function runTurn(request: { text: string; contextPrompt?: string; runtimeContext?: string; images?: PromptImage[]; ephemeralImages?: boolean;
    maxTurns?: number; signal: AbortSignal; onEvent: (event: AgentEvent) => void }) {
    // The host's ExecutionScheduler owns the only timeout clock; this layer only maps aborts.
    const signal = AbortSignal.any([request.signal, closing.signal]);
    const maxTurns = request.maxTurns ?? input.settings.maxTurns;
    signal.throwIfAborted();
    const images = request.images ?? [];
    if (images.length && !supportsImage) {
      throw new UserError('当前所选模型不支持图片输入，请先切换支持视觉的模型。', 400);
    }
    ephemeralActive = request.ephemeralImages === true && images.length > 0;
    ephemeralUserTimestamp = null;
    requestImages = [];
    runtimeContext = request.runtimeContext ? z.string().max(4000).parse(request.runtimeContext).trim() : '';
    emitEvent = request.onEvent;
    let turns = 0; let skipNextTurnCount = false; let overBudget = false; let count = 0; let emitted = 0; let pending = '';
    let flushTimer: ReturnType<typeof setTimeout> | null = null;
    let providerFailure: ModelFailure | null = null;
    let truncated = false;
    let finalText = '';
    // One row per SDK token floods SQLite and the 500-row event window; coalesce streamed text.
    const flush = () => {
      if (flushTimer) { clearTimeout(flushTimer); flushTimer = null; }
      if (!pending) return;
      const text = pending; pending = ''; emitted += text.length;
      if (++count <= 3000) request.onEvent({ kind: 'message', text, exitCode: null });
    };
    const stream = (delta: string) => {
      const room = 100000 - emitted - pending.length;
      if (room <= 0 || count > 3000) return;
      pending += delta.slice(0, room);
      if (pending.length >= 120) flush(); else flushTimer ??= setTimeout(flush, 120);
    };
    renewTurnBudget = () => { turns = 0; skipNextTurnCount = false; count = 0; };
    const abort = () => { void session.abort().catch(() => {}); };
    const unsubscribe = session.subscribe(event => {
      // SDK persists message_end after public listeners; these boundaries see the actual entry IDs.
      if (event.type === 'turn_end' || event.type === 'tool_execution_start') { flush(); emitUsage(request.onEvent); }
      if (event.type === 'turn_start') {
        count = 0;
        if (skipNextTurnCount) {
          skipNextTurnCount = false;
        } else if (++turns > maxTurns) {
          overBudget = true;
          abort();
        }
      }
      if (event.type === 'auto_retry_start') {
        skipNextTurnCount = true;
        if (++count <= 3000) {
          request.onEvent({ kind: 'status', text: `模型服务暂时不可用，正在自动重试（第 ${event.attempt}/${event.maxAttempts} 次）…`, exitCode: null });
        }
      }
      if (event.type === 'auto_retry_end' && !event.success && ++count <= 3000) {
        request.onEvent({ kind: 'status', text: `自动重试未成功：${redact(event.finalError ?? '请稍后重试').slice(0, 200)}`, exitCode: null });
      }
      if (event.type === 'compaction_start' && ++count <= 3000) {
        request.onEvent({ kind: 'status', text: '正在压缩历史上下文…', exitCode: null });
      }
      if (event.type === 'compaction_end') {
        flush();
        emitUsage(request.onEvent);
        if (event.willRetry && !event.aborted) skipNextTurnCount = true;
        if (++count <= 3000) {
          if (event.errorMessage) {
            request.onEvent({ kind: 'status', text: `上下文压缩提示：${redact(event.errorMessage).slice(0, 200)}`, exitCode: null });
          } else if (event.result) {
            request.onEvent({ kind: 'status', text: '历史上下文已压缩。', exitCode: null });
          }
        }
      }
      if (event.type === 'summarization_retry_scheduled' && ++count <= 3000) {
        request.onEvent({ kind: 'status', text: `摘要请求正在重试（第 ${event.attempt}/${event.maxAttempts} 次）…`, exitCode: null });
      }
      if (event.type === 'message_end' && event.message.role === 'user' && ephemeralActive
        && typeof event.message.content !== 'string') {
        // Capture the SDK-normalized blocks and exact user timestamp for this Run's request projection only.
        ephemeralUserTimestamp = event.message.timestamp;
        requestImages = event.message.content.filter(block => block.type === 'image');
      }
      if (event.type === 'message_end' && event.message.role === 'assistant') {
        flush();
        if (event.message.stopReason === 'error' || event.message.stopReason === 'aborted') {
          providerFailure = classifyModelFailure(event.message.stopReason, event.message.errorMessage, {
            rawStopReason: event.message.rawStopReason,
            diagnostics: event.message.diagnostics,
          });
          truncated = false;
        } else if (event.message.stopReason === 'length') {
          providerFailure = null;
          truncated = true;
        } else {
          // Pi SDK auto-retry may recover a transient failure; a later clean finish clears it.
          providerFailure = null;
          truncated = false;
        }
        const text = event.message.content.filter(block => block.type === 'text').map(block => block.text).join('\n').trim();
        finalText = text;
      }
      if (event.type === 'tool_execution_start' && !capabilityToolNames.has(event.toolName)
        && ++count <= 3000) request.onEvent({ kind: 'status', text: `Agent 工具：${event.toolName}`, exitCode: null });
      if (event.type === 'message_update' && event.assistantMessageEvent.type === 'text_delta') stream(event.assistantMessageEvent.delta);
    });
    signal.addEventListener('abort', abort, { once: true });
    try {
      signal.throwIfAborted();
      emitUsage(request.onEvent);
      request.onEvent({ kind: 'status', text: `Agent · ${modelLabel}`, exitCode: null });
      const userText = z.string().trim().min(1).max(20000).parse(request.text);
      const contextPrompt = request.contextPrompt ? z.string().max(4000).parse(request.contextPrompt) : '';
      const promptText = contextPrompt ? `${contextPrompt}${userText}` : userText;
      await session.prompt(promptText, {
        expandPromptTemplates: false,
        ...(images.length ? { images: images.map(image => ({ type: 'image' as const, ...image })) } : {}),
      });
      if (signal.aborted) throw new UserError('Agent 运行已停止或超时。');
      if (overBudget) throw new UserError('Agent 达到推理轮数上限，结果未被接受。');
      if (providerFailure) {
        throw new UserError(modelFailureMessage(providerFailure), 400, providerFailure);
      }
      if (truncated) {
        throw new UserError(
          '回复超出单次长度上限已被截断，可让 Wick 继续。',
          400,
          null,
          finalText ? { partialText: finalText.slice(0, 100000) } : {},
        );
      }
      if (!finalText || finalText.length > 100000) throw new UserError('Agent 没有返回有效回复。');
      return { text: finalText };
    } finally {
      try { flush(); emitUsage(request.onEvent); }
      finally {
        if (flushTimer) clearTimeout(flushTimer);
        ephemeralActive = false;
        ephemeralUserTimestamp = null;
        requestImages = [];
        runtimeContext = '';
        session.refreshContext();
        renewTurnBudget=()=>{};
        if (emitEvent === request.onEvent) emitEvent = null; signal.removeEventListener('abort', abort); unsubscribe();
      }
    }
  }
  return {
    sessionFile,
    async run(request: { text: string; contextPrompt?: string; runtimeContext?: string; images?: PromptImage[]; ephemeralImages?: boolean;
      maxTurns?: number; signal: AbortSignal; onEvent: (event: AgentEvent) => void }) {
      if (closed) throw new UserError('Agent 会话已经关闭。');
      if (active) throw new UserError('Agent 正在处理另一条消息。');
      const operation = runTurn(request); active = operation;
      try { return await operation; } finally { if (active === operation) active = null; }
    },
    close() {
      if (closePromise) return closePromise;
      closed = true; closing.abort();
      closePromise = (async () => {
        await session.abort();
        if (active) await active.catch(() => {});
        session.dispose();
        await runtime.settleCredentialWrites?.().catch(() => {});
      })();
      return closePromise;
    },
  };
}
