import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import {
  createAssistantMessageEventStream, createProvider, InMemoryCredentialStore, InMemoryModelsStore,
  type Api, type AssistantMessage, type Model, type StreamFunction,
} from '@earendil-works/pi-ai';
import {
  createAgentSession, createExtensionRuntime, defineTool, ModelRuntime, SettingsManager,
  type ResourceLoader, type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { screenTool } from './screen-tool.ts';
import { generationError, prepareScreenArgs, type CallTool, type CallModel, type HomeModel } from '../core/home-protocol.ts';
import type { Failure } from '../core/model.ts';
import { estimate, limits } from '../core/budget.ts';
import { diskAnswer, inputBindings, runEntries } from './transcript.ts';
import { answerMessages, compactionSettings, compactIfNeeded, visibleMessages } from './compaction.ts';

export type UserInput = { id: string; text: string };
export type HomeSession = Awaited<ReturnType<typeof startSession>>;

function staticResourceLoader(systemPrompt: string): ResourceLoader {
  const extensions = { extensions: [], errors: [], runtime: createExtensionRuntime() };
  return {
    getExtensions: () => extensions,
    getSkills: () => ({ skills: [], diagnostics: [] }),
    getPrompts: () => ({ prompts: [], diagnostics: [] }),
    getThemes: () => ({ themes: [], diagnostics: [] }),
    getAgentsFiles: () => ({ agentsFiles: [] }),
    getSystemPrompt: () => systemPrompt,
    getSystemPromptSource: () => undefined,
    getAppendSystemPrompt: () => [],
    getAppendSystemPromptSources: () => [],
    extendResources() {},
    async reload() {},
  };
}

export async function startSession(manager: SessionManager, runId: string, spec: HomeModel, call: CallModel, tool?: CallTool) {
  const cwd = manager.getCwd();
  const agentDir = join(cwd, 'agent');
  const lifetime = new AbortController();
  const writes = new Set<Promise<unknown>>();
  const signal = lifetime.signal;
  let issue: Failure | 'context' | undefined;
  const model: Model<Api> = {
    provider: 'wick-home', api: spec.api, id: spec.providerId + '/' + spec.modelId, name: spec.modelId,
    baseUrl: 'https://wick.invalid', input: ['text'], reasoning: !!spec.thinkingLevel && spec.thinkingLevel !== 'off',
    contextWindow: spec.contextWindow, maxTokens: spec.maxTokens, cost: spec.cost,
    compat: spec.adaptive ? { forceAdaptiveThinking: true } : undefined,
  };
  const canViewScreen = Boolean(spec.vision && tool);
  let turnId: string | undefined;
  const forward: StreamFunction = (_model, context, options) => {
    const kind = agent.isCompacting ? 'handoff' : 'answer';
    if (kind === 'answer') {
      turnId = undefined;
      agent.setAutoCompactionEnabled(false);
    }
    const stream = createAssistantMessageEventStream();
    const stop = options?.signal ? AbortSignal.any([signal, options.signal]) : signal;
    const message: AssistantMessage = {
      role: 'assistant', api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
      content: [], stopReason: 'error',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
    async function send() {
      stop.throwIfAborted();
      if (issue) throw new Error(issue);
      const inputs = inputBindings(runEntries(manager, runId), runId);
      if (kind === 'answer' && !inputs.length) throw new Error('storage');
      const messages = kind === 'answer' ? answerMessages(manager, context.messages) : visibleMessages(context.messages);
      if (estimate(messages, kind, spec) > limits(spec).capacity) throw new Error('context');
      const requestId = randomUUID();
      const result = await call({ runId, requestId, kind, messages, inputs }, stop);
      stop.throwIfAborted();
      if (!result.ok) {
        if (kind === 'handoff' && !inputs.length &&
            !['truncated', 'model', 'bad-request', 'missing-session', 'model-not-found'].includes(result.error)) {
          issue = result.error;
        }
        throw new Error(result.error);
      }
      if (result.stopReason === 'toolUse') {
        if (kind !== 'answer' || !canViewScreen) throw new Error('model');
        turnId = requestId;
        message.content = result.content;
      } else {
        if (!result.text.trim()) throw new Error('model');
        message.content = [{ type: 'text', text: result.text }];
      }
      stream.push({ type: 'start', partial: { ...message, stopReason: 'pending' } });
      message.usage = result.usage;
      message.stopReason = result.stopReason;
      stream.push({ type: 'done', reason: result.stopReason, message });
    }
    void send().catch(error => {
      const code = generationError.safeParse(error instanceof Error ? error.message : '');
      const reason = stop.aborted ? 'cancelled' : code.success ? code.data : 'model';
      if (kind === 'answer') issue = reason;
      message.stopReason = stop.aborted ? 'aborted' : 'error';
      message.errorMessage = reason;
      stream.push({ type: 'error', reason: message.stopReason, error: message });
    });
    return stream;
  };

  const runtime = await ModelRuntime.create({
    credentials: new InMemoryCredentialStore(), modelsStore: new InMemoryModelsStore(),
    authPath: join(agentDir, 'auth.json'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
  });
  async function create() {
    runtime.registerNativeProvider(createProvider({
      id: model.provider, name: 'Wick', baseUrl: model.baseUrl, models: [model],
      auth: { apiKey: { name: 'IPC', resolve: async () => ({ auth: {}, source: 'ipc' }) } },
      api: { stream: forward, streamSimple: forward },
    }));
    await runtime.refresh({ allowNetwork: false, providers: [model.provider] });
    const settingsManager = SettingsManager.inMemory({
      cacheWarming: 'off', steeringMode: 'all', retry: { enabled: false, provider: { maxRetries: 0 } },
      compaction: compactionSettings(spec),
    });
    const resourceLoader = staticResourceLoader('Wick');
    const { session } = await createAgentSession({
      cwd, agentDir, model, modelRuntime: runtime, settingsManager, resourceLoader, sessionManager: manager,
      thinkingLevel: spec.thinkingLevel ?? 'off', noTools: 'all', tools: canViewScreen ? [screenTool.name] : [],
      customTools: canViewScreen ? [defineTool({
        ...screenTool, label: '查看历史截图', executionMode: 'sequential',
        prepareArguments: prepareScreenArgs,
        async execute(toolCallId, params, abort) {
          if (!turnId || !tool) throw new Error('stale');
          const result = await tool({ type: 'tool', callId: randomUUID(), turnId, runId, toolCallId,
            name: screenTool.name, args: params }, abort ? AbortSignal.any([signal, abort]) : signal);
          return { ...result, details: {} };
        },
      })] : [],
    });
    const current = manager.buildSessionContext();
    if (current.model?.provider !== model.provider || current.model.modelId !== model.id) {
      manager.appendModelChange(model.provider, model.id);
    }
    if (current.thinkingLevel !== session.thinkingLevel) manager.appendThinkingLevelChange(session.thinkingLevel);
    return session;
  }
  const agent = await create().catch(async error => { await runtime.dispose(); throw error; });

  async function prompt(text: string) {
    if (agent.autoCompactionEnabled) {
      try {
        await compactIfNeeded(agent, spec, text);
      } catch {
        signal.throwIfAborted();
        throw new Error(issue ?? 'context');
      }
      signal.throwIfAborted();
    }
    await agent.prompt(text, { expandPromptTemplates: false });
  }

  function deliver(input: UserInput, steer: boolean) {
    signal.throwIfAborted();
    manager.appendCustomEntry('wick.delivery', { runId, id: input.id });
    const task = steer ? agent.steer(input.text) : prompt(input.text);
    writes.add(task);
    const finished = () => writes.delete(task);
    task.then(finished, finished);
    return task;
  }

  return {
    agent,
    prompt: (input: UserInput) => deliver(input, false),
    steer: (input: UserInput) => deliver(input, true),
    answer() {
      signal.throwIfAborted();
      if (issue) throw new Error(issue);
      return diskAnswer(manager, runId);
    },
    async close() {
      lifetime.abort();
      await Promise.allSettled([agent.abort(), ...writes]);
      await agent.waitForIdle();
      agent.clearQueue();
      agent.dispose();
      await runtime.dispose();
    },
  };
}
