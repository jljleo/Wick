import { randomUUID } from 'node:crypto';
import { readFile, writeFile, rename, mkdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { piSettingsSchema, defaultPiSettings, parseStoredPiSettings, piWorkerInputSchema, piWorkerOutputSchema } from './pi-contract.ts';
import type { PiSettings, PiSnapshot, PiWorkerInput, PiWorkerOutput, PiAuthState, PiCatalog, PiModelSelection, ThinkingLevel } from './pi-contract.ts';
import { redact } from './model-failure.ts';
import { residentProcess } from './resident-process.ts';
import type { ResidentInput } from '../core/agent-protocol.ts';
import type { AgentOpen, AgentRuntime } from '../core/agent-contract.ts';
import type { CognitionUsage, ModelInferencePort, ModelUsageTag } from '../core/cognition-contract.ts';
import { MODEL_USAGE_TAGS } from '../core/cognition-contract.ts';
import { UserError } from '../storage/domain.ts';

export interface PiChannel {
  send(message: PiWorkerInput | ResidentInput): void;
  onMessage(listener: (message: unknown) => void): void;
  onExit(listener: (code: number | null) => void): void;
  onSpawn(listener: (pid: number) => void): void;
  kill(): void;
}
export type PiWorkerEntry = 'control' | 'session';
export type SpawnPi = (marker: string, entry: PiWorkerEntry) => PiChannel;

export class PiHost implements AgentRuntime {
  #directory: string;
  #file: string;
  #spawn: SpawnPi;
  #hasActiveExecution: () => boolean;
  #onChange: () => void;
  #settings = defaultPiSettings();
  #catalog: PiCatalog = [];
  #detail = '正在加载模型运行时…';
  #auth: PiAuthState = { state: 'idle' };
  #authProvider: string | null = null;
  #authChannel: PiChannel | null = null;
  #authDone: Promise<void> | null = null;
  #inspectChannel: PiChannel | null = null;
  #inspectDone: Promise<void> | null = null;
  #mutating = false;
  #backgroundRefresh = false;
  // Bumped whenever a newer catalog owner starts, so a late reply can never resurrect stale state.
  #catalogEpoch = 0;
  #children = new Set<PiChannel>();
  #channelExits = new WeakMap<PiChannel, Promise<void>>();
  constructor(input: { directory: string; spawn: SpawnPi; hasActiveExecution: () => boolean; onChange?: () => void }) {
    this.#directory = input.directory; this.#file = join(input.directory, 'settings.json'); this.#spawn = input.spawn;
    this.#hasActiveExecution = input.hasActiveExecution;
    this.#onChange = input.onChange ?? (() => {});
  }
  async load() {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    try {
      const raw = JSON.parse(await readFile(this.#file, 'utf8')) as unknown;
      this.#settings = parseStoredPiSettings(raw);
      if (!(raw && typeof raw === 'object' && 'version' in raw && raw.version === 3)) await this.#saveSettings(this.#settings);
    } catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw new UserError('模型配置无效，原文件已保留。');
    }
    await this.#inspect('cache');
  }
  snapshot(): PiSnapshot {
    const selected = this.#settings.agent;
    const provider = this.#catalog.find(item => item.id === selected.provider);
    const modelExists = provider?.models.some(model => model.id === selected.model) ?? false;
    return structuredClone({ settings: this.#settings, catalog: this.#catalog, locked: this.#hasActiveExecution() || this.#mutating || this.#authDone !== null,
      configurationLocked: this.#mutating || this.#authDone !== null, backgroundRefresh: this.#backgroundRefresh,
      available: modelExists && !!provider?.configured,
      detail: !this.#catalog.length ? this.#detail : !modelExists ? '请先连接供应商并选择默认 Agent 模型。' : !provider?.configured ? '默认 Agent 模型尚未连接账号。' : this.#detail,
      auth: this.#auth, authProvider: this.#authProvider });
  }
  /** Mutating/auth-only lock: read-only probes and catalog refreshes must not wait for a running task. */
  #configIdle() { if (this.#mutating || this.#authDone) throw new UserError('设置操作进行中，请完成后重试。', 409); }
  #claimCatalog(): number { return ++this.#catalogEpoch; }
  #applyCatalog(epoch: number, catalog: PiCatalog) {
    if (epoch !== this.#catalogEpoch) return;
    this.#catalog = catalog;
    this.#onChange();
  }
  /** 只读归一化：按当前目录校验供应商/模型并夹取思考等级，不改动全局设置。 */
  normalizeModelSelection(selection: PiModelSelection): PiModelSelection {
    return this.#normalizeSelection(selection);
  }
  #normalizeSelection(selection: PiModelSelection): PiModelSelection {
    if (!selection.provider && !selection.model) return selection;
    if (!selection.provider || !selection.model) throw new UserError('模型供应商和模型必须同时选择。');
    const model = this.#catalog.find(provider => provider.id === selection.provider)?.models.find(item => item.id === selection.model);
    if (!model) throw new UserError('请选择模型目录中的提供商和模型。');
    if (!model.supportsImage) throw new UserError('请选择支持视觉输入的模型。', 400);
    if (model.thinkingLevels.includes(selection.thinkingLevel)) return selection;
    return { ...selection, thinkingLevel: model.thinkingLevels.includes('medium') ? 'medium' : model.thinkingLevels[0] ?? 'off' };
  }
  async #saveSettings(settings: PiSettings) {
    await mkdir(dirname(this.#file), { recursive: true, mode: 0o700 });
    const temporary = `${this.#file}.${randomUUID()}.tmp`;
    await writeFile(temporary, JSON.stringify(settings, null, 2), { flag: 'wx', mode: 0o600 });
    try {
      await rename(temporary, this.#file);
    } catch (error) {
      await unlink(temporary).catch(() => {});
      throw error;
    }
    this.#settings = settings;
  }
  async configure(raw: PiSettings) {
    this.#configIdle();
    let settings = piSettingsSchema.parse(raw);
    settings = {
      ...settings,
      agent: this.#normalizeSelection(settings.agent),
    };
    this.#mutating = true;
    try {
      await this.#saveSettings(settings);
      this.#auth = { state: 'idle' };
    } finally { this.#mutating = false; }
    return this.snapshot();
  }
  async #stopBackgroundRefresh() {
    if (!this.#backgroundRefresh || !this.#inspectDone) return;
    try { this.#inspectChannel?.send({ kind: 'stop' }); } catch { /* Worker already closed. */ }
    await this.#inspectDone.catch(() => {});
  }
  async #inspect(mode: 'cache' | 'auto' | 'force') {
    if (mode === 'auto' && (this.#hasActiveExecution() || this.#mutating || this.#backgroundRefresh || this.#authDone)) return this.snapshot();
    this.#configIdle();
    if (mode === 'auto') this.#backgroundRefresh = true;
    else this.#mutating = true;
    const epoch = this.#claimCatalog();
    let inspectPromise: Promise<void> | null = null;
    try {
      if (mode !== 'auto' && this.#backgroundRefresh) await this.#stopBackgroundRefresh();
      inspectPromise = this.#perform({ kind: 'inspect', directory: this.#directory, mode }, this.#directory, message => {
        if (message.kind === 'catalog') this.#applyCatalog(epoch, message.catalog);
      }, AbortSignal.timeout(40000), channel => { this.#inspectChannel = channel; });
      this.#inspectDone = inspectPromise;
      await inspectPromise;
      if (epoch === this.#catalogEpoch) {
        this.#detail = this.#catalog.some(provider => provider.warning)
          ? '部分模型目录不可用或未更新，请查看供应商提示。'
          : '模型目录和认证配置可用。模型访问及额度将在任务中验证。';
      }
    } catch (error) {
      // A failed manual refresh must not discard the last usable catalog.
      if (epoch === this.#catalogEpoch) {
        this.#detail = mode !== 'cache' ? '模型目录未更新，已保留当前可用模型；请检查网络后重试。'
          : error instanceof UserError ? error.message : '模型服务无法加载，请检查应用安装后重新检测。';
      }
    } finally {
      if (this.#inspectDone === inspectPromise) this.#inspectDone = null;
      this.#inspectChannel = null;
      if (mode === 'auto') this.#backgroundRefresh = false;
      else this.#mutating = false;
      this.#onChange();
    }
    return this.snapshot();
  }
  async refresh(options: { force?: boolean } = {}) { return this.#inspect(options.force === false ? 'auto' : 'force'); }
  async testConnection(input: { provider: string; model: string }): Promise<{ ok: boolean; latencyMs: number; message: string }> {
    this.#configIdle();
    const epoch = this.#claimCatalog();
    const startedAt = Date.now();
    this.#mutating = true;
    let probeResult = null as { ok: boolean; message: string } | null;
    let probeDone: Promise<void> | null = null;
    try {
      if (this.#backgroundRefresh) await this.#stopBackgroundRefresh();
      probeDone = this.#perform(
        { kind: 'probe', directory: this.#directory, provider: input.provider, model: input.model },
        this.#directory,
        message => {
          if (message.kind === 'catalog') this.#applyCatalog(epoch, message.catalog);
          else if (message.kind === 'probe_result') probeResult = { ok: message.ok, message: message.message };
        },
        AbortSignal.timeout(55000),
        channel => { this.#inspectChannel = channel; },
      );
      // Registered so shutdown() can stop the probe channel gracefully instead of killing it.
      this.#inspectDone = probeDone;
      await probeDone;
    } catch (caught) {
      return {
        ok: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
        message: redact(caught instanceof Error ? caught.message : '连接检测失败，请重试。').slice(0, 300),
      };
    } finally {
      if (this.#inspectDone === probeDone) this.#inspectDone = null;
      this.#inspectChannel = null;
      this.#mutating = false;
      this.#onChange();
    }
    const latencyMs = Math.max(0, Date.now() - startedAt);
    if (!probeResult) {
      return { ok: false, latencyMs, message: '未能获取模型连接探测结果，请重试。' };
    }
    return { ok: probeResult.ok, latencyMs, message: redact(probeResult.message).slice(0, 300) };
  }
  async startLogin(providerId: string, authType: 'api_key' | 'oauth') {
    this.#configIdle();
    const epoch = this.#claimCatalog();
    this.#mutating = true;
    try {
      // A finishing background refresh must not race the post-login catalog.
      if (this.#backgroundRefresh) await this.#stopBackgroundRefresh();
      const provider = this.#catalog.find(provider => provider.id === providerId);
      if (!provider?.authTypes.includes(authType)) throw new UserError('请先选择支持该认证方式的提供商。');
      const controller = new AbortController();
      this.#authProvider = provider.id;
      this.#auth = { state: 'running', message: '正在启动供应商认证…', url: null, code: null, prompt: null };
      controller.signal.addEventListener('abort', () => {
        if (this.#auth.state === 'running') this.#auth = { state: 'cancelling', message: '正在取消认证，等待确认凭证状态。' };
      }, { once: true });
      let cancelledConfigured: boolean | null = null;
      const done = this.#perform({ kind: 'login', directory: this.#directory, provider: provider.id, authType }, this.#directory, message => {
        if (message.kind === 'catalog') this.#applyCatalog(epoch, message.catalog);
        if (message.kind === 'auth_state' && message.provider === provider.id) {
          cancelledConfigured = message.configured;
          if (epoch === this.#catalogEpoch) this.#catalog = this.#catalog.map(item => item.id === provider.id ? { ...item, configured: message.configured } : item);
        }
        if (this.#auth.state !== 'running') { if (message.kind === 'catalog' || message.kind === 'auth_state') this.#onChange(); return; }
        if (message.kind === 'auth') this.#auth = { ...this.#auth, message: message.message, url: message.url, code: message.code };
        if (message.kind === 'prompt') this.#auth = { ...this.#auth, prompt: message.prompt };
        if (['catalog', 'auth_state', 'auth', 'prompt'].includes(message.kind)) this.#onChange();
      }, controller.signal, channel => { this.#authChannel = channel; })
        .then(() => {
          const configured = this.#catalog.some(item => item.id === provider.id && item.configured);
          const warning = this.#catalog.find(item => item.id === provider.id)?.warning;
          this.#auth = configured
            ? { state: 'succeeded', message: warning
              ? '凭证已保存，但模型目录未更新；请查看供应商提示并刷新重试。'
              : '凭证已保存。实际可用性将在首次模型请求时验证。' }
            : { state: 'failed', message: '没有发现已保存的认证配置，请重新填写有效的 API Key 或完成账号授权。' };
        })
        .catch(error => {
          const message = !controller.signal.aborted ? error instanceof UserError ? error.message : '认证未完成，请重新连接。'
            : cancelledConfigured === true ? '已取消认证，但凭证已保存，账号仍处于已配置状态。'
              : cancelledConfigured === false ? '已取消认证，账号配置未变更。'
                : '已取消认证，未能确认账号配置状态，请刷新供应商后检查。';
          this.#auth = { state: controller.signal.aborted ? 'cancelled' : 'failed', message };
        })
        .finally(() => { this.#authDone = null; this.#authChannel = null; this.#cancelAuth = null; this.#onChange(); });
      const timeout = setTimeout(() => controller.abort(), 10 * 60_000); timeout.unref();
      this.#authDone = done.finally(() => clearTimeout(timeout));
      this.#cancelAuth = () => controller.abort();
      return this.snapshot();
    } finally { this.#mutating = false; }
  }
  #cancelAuth: (() => void) | null = null;
  cancelLogin() { this.#cancelAuth?.(); return this.snapshot(); }
  replyLogin(value: string) {
    if (this.#auth.state === 'cancelling') throw new UserError('认证正在取消，不能继续提交。', 409);
    if (this.#auth.state !== 'running' || !this.#auth.prompt || !this.#authChannel) throw new UserError('当前没有待填写的供应商认证信息。');
    if (this.#auth.prompt.type === 'select' && !this.#auth.prompt.options.some(option => option.id === value)) throw new UserError('请选择有效认证选项。');
    if ((this.#auth.prompt.type === 'secret' || this.#auth.prompt.type === 'manual_code') && !value.trim()) {
      throw new UserError('请输入非空的认证信息，不能直接跳过 API Key。');
    }
    this.#authChannel.send({ kind: 'auth_reply', value }); this.#auth = { ...this.#auth, prompt: null }; return this.snapshot();
  }
  dismissAuth() {
    if (this.#auth.state === 'running' || this.#auth.state === 'cancelling' || this.#authDone !== null) {
      throw new UserError('请先完成或取消认证。', 409);
    }
    this.#auth = { state: 'idle' };
    this.#authProvider = null;
    return this.snapshot();
  }
  async disconnect(providerId: string) {
    this.#configIdle();
    const epoch = this.#claimCatalog();
    this.#mutating = true;
    try {
      if (this.#backgroundRefresh) await this.#stopBackgroundRefresh();
      const provider = this.#catalog.find(item => item.id === providerId);
      if (!provider?.configured) throw new UserError('该供应商未配置认证，无需断开。');
      let nextCatalog: PiCatalog | null = null;
      await this.#perform({ kind: 'logout', directory: this.#directory, provider: providerId }, this.#directory, message => {
        if (message.kind === 'catalog') nextCatalog = message.catalog;
      });
      if (!nextCatalog) throw new UserError('未能确认断开后的认证状态，请刷新重试。');
      this.#applyCatalog(epoch, nextCatalog);
      const stillConfigured = this.#catalog.some(item => item.id === providerId && item.configured);
      if (!stillConfigured) {
        const clear = (selection: PiModelSelection): PiModelSelection =>
          selection.provider === providerId ? { ...selection, provider: '', model: '' } : selection;
        const next = { ...this.#settings, agent: clear(this.#settings.agent) };
        if (JSON.stringify(next) !== JSON.stringify(this.#settings)) await this.#saveSettings(next);
      }
      this.#authProvider = providerId;
      this.#auth = stillConfigured
        ? { state: 'failed', message: '本机凭证已删除，但该供应商仍通过环境变量等外部来源配置，请检查外部配置。' }
        : { state: 'succeeded', message: '已删除本机认证配置，供应商已断开。' };
      return this.snapshot();
    } finally { this.#mutating = false; }
  }
  executionSettings(selection = this.#settings.agent) {
    if (this.#mutating || this.#authDone) throw new UserError('请先完成设置或认证。', 409);
    const supplier = this.#catalog.find(item => item.id === selection.provider);
    const model = supplier?.models.find(item => item.id === selection.model);
    if (!supplier?.configured || !model || !model.thinkingLevels.includes(selection.thinkingLevel))
      throw new UserError('Agent 模型或认证不可用，请检查设置。', 409);
    return { ...selection, timeoutMinutes: this.#settings.timeoutMinutes, maxTurns: this.#settings.maxTurns };
  }
  #trackChannel(marker: string, entry: PiWorkerEntry): PiChannel {
    const raw = this.#spawn(marker, entry);
    const listeners: Array<(code: number | null) => void> = [];
    let resolved = false;
    let exitCode: number | null = null;
    let resolveExit!: () => void;
    const exited = new Promise<void>(resolve => { resolveExit = resolve; });
    const wrapper: PiChannel = {
      send: message => raw.send(message),
      onMessage: listener => raw.onMessage(listener),
      onExit: listener => {
        if (resolved) listener(exitCode);
        else listeners.push(listener);
      },
      onSpawn: listener => raw.onSpawn(listener),
      kill: () => raw.kill(),
    };
    this.#channelExits.set(wrapper, exited);
    raw.onExit(code => {
      if (resolved) return;
      resolved = true;
      exitCode = code;
      this.#children.delete(wrapper);
      resolveExit();
      for (const listener of [...listeners]) listener(code);
    });
    return wrapper;
  }
  openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid:number)=>void) {
    this.executionSettings(input.settings);
    const channel = this.#trackChannel(join(input.sessionDirectory, `process-${input.agentId}`), 'session');
    this.#children.add(channel);
    return residentProcess(channel, input, error => { this.#children.delete(channel); onExit(error); }, onSpawn);
  }

  /** One-shot structured JSON inference on the control plane; no conversation session is opened. */
  async completeJson(input: {
    provider: string;
    model: string;
    thinkingLevel: ThinkingLevel;
    systemPrompt: string;
    userPrompt: string;
    signal: AbortSignal;
  }): Promise<{ rawText: string; usage?: CognitionUsage }> {
    const message = piWorkerInputSchema.parse({
      kind: 'complete_json', directory: this.#directory,
      provider: input.provider, model: input.model, thinkingLevel: input.thinkingLevel,
      systemPrompt: input.systemPrompt, userPrompt: input.userPrompt,
    });
    let result: { rawText: string; usage?: CognitionUsage } | null = null;
    const signal = AbortSignal.any([input.signal, AbortSignal.timeout(120000)]);
    await this.#perform(message, this.#directory, received => {
      if (received.kind !== 'complete_result') return;
      result = { rawText: received.rawText, ...(received.usage ? { usage: received.usage } : {}) };
    }, signal);
    if (!result) throw new UserError('模型没有返回认知整理结果。');
    return result;
  }

  /**
   * The control-plane `ModelInferencePort`. `dreamerModel === null` reuses the current global main
   * model; accounting stays in the caller so usage can land in `usage_records` under its own tag.
   */
  modelInferencePort(
    onUsage: (usage: CognitionUsage, selection: PiModelSelection, usageTag: ModelUsageTag) => void,
  ): ModelInferencePort {
    return {
      completeJson: async input => {
        if (!(MODEL_USAGE_TAGS as readonly string[]).includes(input.usageTag)) {
          throw new UserError('未知的模型用量归属。', 400);
        }
        const selection = input.modelOverride ?? this.#settings.agent;
        if (!selection.provider || !selection.model) throw new UserError('请先连接并选择默认模型。', 409);
        const result = await this.completeJson({
          provider: selection.provider, model: selection.model, thinkingLevel: selection.thinkingLevel,
          systemPrompt: input.systemPrompt, userPrompt: input.userPrompt, signal: input.signal,
        });
        if (result.usage) onUsage(result.usage, selection, input.usageTag);
        return result;
      },
    };
  }
  #perform(input: PiWorkerInput, marker: string, receive: (message: PiWorkerOutput, channel: PiChannel) => void, signal = AbortSignal.timeout(30000), spawned?: (channel: PiChannel) => void) {
    if (signal.aborted) return Promise.reject(new UserError('模型操作已停止。'));
    let channel: PiChannel;
    try { channel = this.#trackChannel(marker, 'control'); } catch { return Promise.reject(new UserError('无法启动模型服务。')); }
    this.#children.add(channel); spawned?.(channel);
    return new Promise<void>((resolve, reject) => {
      let settled = false; let done = false; let error: Error | null = null;
      const killTimer = setTimeout(() => { channel.kill(); }, 30 * 60_000); killTimer.unref();
      let abortTimer: ReturnType<typeof setTimeout> | null = null;
      const abort = () => {
        error = new UserError('模型操作已停止或超时。');
        try { channel.send({ kind: 'stop' }); } catch { /* Worker already closed. */ }
        abortTimer = setTimeout(() => channel.kill(), 4000); abortTimer.unref();
      };
      const finish = (code: number | null) => {
        if (settled) return; settled = true;
        clearTimeout(killTimer); if (abortTimer) clearTimeout(abortTimer); signal.removeEventListener('abort', abort); this.#children.delete(channel);
        if (error || signal.aborted || !done || code !== 0) reject(error ?? new UserError('模型服务未正常结束。'));
        else resolve();
      };
      channel.onMessage(raw => {
        const parsed = piWorkerOutputSchema.safeParse(raw);
        if (!parsed.success) { error = new UserError('模型服务返回无效数据。'); channel.kill(); return; }
        const message = parsed.data;
        if (message.kind === 'done') done = true;
        if (message.kind === 'error') error = new UserError(message.message);
        receive(message, channel);
      });
      channel.onExit(finish);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) { abort(); return; }
      try { channel.send(input); } catch { error = new UserError('无法启动模型服务。'); channel.kill(); }
    });
  }
  async shutdown() {
    const settleWithin = (promise: Promise<unknown>, timeoutMs: number) => new Promise<boolean>(resolve => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      void promise.then(() => { clearTimeout(timer); resolve(true); }, () => { clearTimeout(timer); resolve(false); });
    });
    this.cancelLogin();
    if (this.#authDone) await settleWithin(this.#authDone, 1500);
    if (this.#inspectChannel && this.#inspectDone) {
      try { this.#inspectChannel.send({ kind: 'stop' }); } catch { /* Worker already closed. */ }
      await settleWithin(this.#inspectDone, 3000);
    }
    const children = [...this.#children];
    if (!children.length) return;
    const exited = Promise.all(children.map(channel => this.#channelExits.get(channel) ?? Promise.resolve()));
    for (const channel of children) channel.kill();
    if (await settleWithin(exited, 5000)) return;
    for (const channel of this.#children) channel.kill();
    if (await settleWithin(exited, 1500)) return;
    throw new UserError('上一次任务仍在收尾退出中，请稍候几秒再试。', 409);
  }
}
