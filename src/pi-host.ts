import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { piSettingsSchema, defaultPiSettings, piWorkerOutputSchema } from './pi-contract.ts';
import type { PiSettings, PiSnapshot, PiWorkerInput, PiWorkerOutput, PiAuthState, PiCatalog } from './pi-contract.ts';
import { UserError } from './domain.ts';
import type { Agent, AgentRequest, AgentResult } from './domain.ts';

export interface PiChannel {
  send(message: PiWorkerInput): void;
  onMessage(listener: (message: unknown) => void): void;
  onExit(listener: (code: number | null) => void): void;
  onSpawn(listener: (pid: number) => void): void;
  kill(): void;
}
export type SpawnPi = (marker: string) => PiChannel;

export class PiHost implements Agent {
  #directory: string;
  #file: string;
  #spawn: SpawnPi;
  #busy: () => boolean;
  #approveCommand: (command: string, cwd: string, signal: AbortSignal) => Promise<boolean>;
  #settings = defaultPiSettings();
  #catalog: PiCatalog = [];
  #detail = '正在加载模型运行时…';
  #auth: PiAuthState = { state: 'idle' };
  #authProvider: string | null = null;
  #authChannel: PiChannel | null = null;
  #authDone: Promise<void> | null = null;
  #mutating = false;
  #children = new Set<PiChannel>();
  constructor(input: { directory: string; spawn: SpawnPi; busy: () => boolean; approveCommand?: (command: string, cwd: string, signal: AbortSignal) => Promise<boolean> }) {
    this.#directory = input.directory; this.#file = join(input.directory, 'settings.json'); this.#spawn = input.spawn; this.#busy = input.busy;
    this.#approveCommand = input.approveCommand ?? (async () => false);
  }
  async load() {
    await mkdir(this.#directory, { recursive: true, mode: 0o700 });
    try { this.#settings = piSettingsSchema.parse(JSON.parse(await readFile(this.#file, 'utf8'))); }
    catch (error) {
      if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw new UserError('模型配置无效，原文件已保留。');
    }
    await this.refresh();
  }
  snapshot(): PiSnapshot {
    const provider = this.#catalog.find(provider => provider.id === this.#settings.provider);
    const selected = provider?.models.some(model => model.id === this.#settings.model) ?? false;
    return structuredClone({ settings: this.#settings, catalog: this.#catalog, locked: this.#busy() || this.#mutating || this.#authDone !== null,configurationLocked:this.#mutating || this.#authDone!==null,
      available: selected && !!provider?.configured,
      detail: !this.#catalog.length ? this.#detail : !selected ? '请先连接供应商并选择模型。' : !provider?.configured ? '该模型尚未连接账号。' : this.#detail,
      auth: this.#auth, authProvider: this.#authProvider });
  }
  #idle() { if (this.#busy() || this.#mutating || this.#authDone) throw new UserError('任务或设置操作进行中，请完成后重试。', 409); }
  assertRunnable() {
    if (this.#mutating || this.#authDone) throw new UserError('请先完成模型设置或供应商认证。', 409);
    if (!this.snapshot().available) throw new UserError(this.snapshot().detail, 503);
  }
  async configure(raw: PiSettings) {
    this.#idle();
    let settings = piSettingsSchema.parse(raw);
    if ((settings.provider || settings.model) && !this.#catalog.find(provider => provider.id === settings.provider)?.models.some(model => model.id === settings.model))
      throw new UserError('请选择 SDK 目录中的提供商和模型。');
    const model = this.#catalog.find(provider => provider.id === settings.provider)?.models.find(item => item.id === settings.model);
    if (model && !model.thinkingLevels.includes(settings.thinkingLevel)) {
      settings = { ...settings, thinkingLevel: model.thinkingLevels.includes('medium') ? 'medium' : model.thinkingLevels[0] ?? 'off' };
    }
    this.#mutating = true;
    try {
      await mkdir(dirname(this.#file), { recursive: true, mode: 0o700 });
      await writeFile(`${this.#file}.tmp`, JSON.stringify(settings, null, 2), { mode: 0o600 });
      await rename(`${this.#file}.tmp`, this.#file); this.#settings = settings;
      this.#auth = { state: 'idle' };
    } finally { this.#mutating = false; }
    return this.snapshot();
  }
  async refresh() {
    this.#idle(); this.#mutating = true;
    try {
      await this.#perform({ kind: 'inspect', directory: this.#directory }, this.#directory, message => {
        if (message.kind === 'catalog') this.#catalog = message.catalog;
      });
      this.#detail = '模型目录和认证配置可用。模型访问及额度将在任务中验证。';
    } catch (error) { this.#catalog = []; this.#detail = error instanceof UserError ? error.message : '模型服务无法加载，请检查应用安装后重新检测。'; }
    finally { this.#mutating = false; }
    return this.snapshot();
  }
  startLogin(providerId: string, authType: 'api_key' | 'oauth') {
    this.#idle();
    const provider = this.#catalog.find(provider => provider.id === providerId);
    if (!provider?.authTypes.includes(authType)) throw new UserError('请先选择支持该认证方式的提供商。');
    const controller = new AbortController();
    this.#authProvider = provider.id;
    this.#auth = { state: 'running', message: '正在启动供应商认证…', url: null, code: null, prompt: null };
    const done = this.#perform({ kind: 'login', directory: this.#directory, provider: provider.id, authType }, this.#directory, message => {
      if (message.kind === 'catalog') this.#catalog = message.catalog;
      if (this.#auth.state !== 'running') return;
      if (message.kind === 'auth') this.#auth = { ...this.#auth, message: message.message, url: message.url, code: message.code };
      if (message.kind === 'prompt') this.#auth = { ...this.#auth, prompt: message.prompt };
    }, controller.signal, channel => { this.#authChannel = channel; })
      .then(() => {
        const configured = this.#catalog.some(item => item.id === provider.id && item.configured);
        this.#auth = configured
          ? { state: 'succeeded', message: '凭证已保存。实际可用性将在首次模型请求时验证。' }
          : { state: 'failed', message: '没有发现已保存的认证配置，请重新填写有效的 API Key 或完成账号授权。' };
      })
      .catch(error => { this.#auth = { state: controller.signal.aborted ? 'cancelled' : 'failed', message: controller.signal.aborted ? '已取消认证，账号配置未变更。' : error instanceof UserError ? error.message : '认证未完成，请重新连接。' }; })
      .finally(() => { this.#authDone = null; this.#authChannel = null; this.#cancelAuth = null; });
    const timeout = setTimeout(() => controller.abort(), 10 * 60_000); timeout.unref();
    this.#authDone = done.finally(() => clearTimeout(timeout));
    this.#cancelAuth = () => controller.abort();
    return this.snapshot();
  }
  #cancelAuth: (() => void) | null = null;
  cancelLogin() { this.#cancelAuth?.(); return this.snapshot(); }
  replyLogin(value: string) {
    if (this.#auth.state !== 'running' || !this.#auth.prompt || !this.#authChannel) throw new UserError('当前没有待填写的供应商认证信息。');
    if (this.#auth.prompt.type === 'select' && !this.#auth.prompt.options.some(option => option.id === value)) throw new UserError('请选择有效认证选项。');
    if (this.#auth.prompt.type !== 'select' && !value.trim()) throw new UserError('请输入非空的认证信息，不能直接跳过 API Key。');
    this.#authChannel.send({ kind: 'auth_reply', value }); this.#auth = { ...this.#auth, prompt: null }; return this.snapshot();
  }
  dismissAuth() {
    if (this.#auth.state === 'running') throw new UserError('请先完成或取消认证。', 409);
    this.#auth = { state: 'idle' };
    this.#authProvider = null;
    return this.snapshot();
  }
  async disconnect(providerId: string) {
    this.#idle();
    const provider = this.#catalog.find(item => item.id === providerId);
    if (!provider?.configured) throw new UserError('该供应商未配置认证，无需断开。');
    this.#mutating = true;
    try {
      let nextCatalog: PiCatalog | null = null;
      await this.#perform({ kind: 'logout', directory: this.#directory, provider: providerId }, this.#directory, message => {
        if (message.kind === 'catalog') nextCatalog = message.catalog;
      });
      if (!nextCatalog) throw new UserError('未能确认断开后的认证状态，请刷新重试。');
      this.#catalog = nextCatalog;
      const stillConfigured = this.#catalog.some(item => item.id === providerId && item.configured);
      if (!stillConfigured && this.#settings.provider === providerId) {
        const next = { ...this.#settings, provider: '', model: '' };
        await writeFile(`${this.#file}.tmp`, JSON.stringify(next, null, 2), { mode: 0o600 });
        await rename(`${this.#file}.tmp`, this.#file);
        this.#settings = next;
      }
      this.#authProvider = providerId;
      this.#auth = stillConfigured
        ? { state: 'failed', message: '本机凭证已删除，但该供应商仍通过环境变量等外部来源配置，请检查外部配置。' }
        : { state: 'succeeded', message: '已删除本机认证配置，供应商已断开。' };
      return this.snapshot();
    } finally { this.#mutating = false; }
  }
  async run(request: AgentRequest) {
    if (this.#mutating || this.#authDone) throw new UserError('请先完成模型设置或供应商认证。', 409);
    // 会话模型在 Run 开始时冻结，不能再由全局默认值覆盖。
    const requested=request.model;
    const selectedSettings=piSettingsSchema.parse({...this.#settings,...(requested?{provider:requested.provider,model:requested.model,thinkingLevel:requested.thinkingLevel}:{})});
    const supplier=this.#catalog.find(item=>item.id===selectedSettings.provider);
    const model=supplier?.models.find(item=>item.id===selectedSettings.model);
    if(!supplier?.configured||!model)throw new UserError('会话选择的模型不可用，请明确重新选择。',409);
    if(!model.thinkingLevels.includes(selectedSettings.thinkingLevel))throw new UserError('会话选择的模型不支持这个思考等级，请明确重新选择。',409);
    let result: AgentResult | null = null;
    const runRequest = request.kind === 'coding' ? {
      kind: 'coding' as const, cwd: request.cwd, prompt: request.prompt, runDirectory: request.runDirectory, authorization: request.authorization,
    } : { kind: request.kind, cwd: request.cwd, prompt: request.prompt, runDirectory: request.runDirectory };
    await this.#perform({ kind: 'run', directory: this.#directory, settings: selectedSettings,
      request: runRequest,
    }, request.runDirectory, message => {
      if (message.kind === 'event') request.onEvent(message.event);
      if (message.kind === 'result') result = message.result;
    }, AbortSignal.any([request.signal, AbortSignal.timeout(this.#settings.timeoutMinutes * 60_000 + 5000)]), channel => channel.onSpawn(request.onSpawn));
    if (request.kind !== 'coding' && !result) throw new UserError('Agent 子进程没有返回有效结果。');
    return result;
  }
  #perform(input: PiWorkerInput, marker: string, receive: (message: PiWorkerOutput) => void, signal = AbortSignal.timeout(30000), spawned?: (channel: PiChannel) => void) {
    if (signal.aborted) return Promise.reject(new UserError('模型操作已停止。'));
    let channel: PiChannel;
    try { channel = this.#spawn(marker); } catch { return Promise.reject(new UserError('无法启动模型服务。')); }
    this.#children.add(channel); spawned?.(channel);
    return new Promise<void>((resolve, reject) => {
      let settled = false; let done = false; let error: Error | null = null;
      const killTimer = setTimeout(() => { channel.kill(); }, 30 * 60_000); killTimer.unref();
      let abortTimer: ReturnType<typeof setTimeout> | null = null;
      const abort = () => {
        error = new UserError('模型操作已停止或超时。');
        try { channel.send({ kind: 'stop' }); } catch { /* Worker already closed. */ }
        abortTimer = setTimeout(() => channel.kill(), 1500); abortTimer.unref();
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
        if (message.kind === 'permission') {
          void this.#approveCommand(message.command, message.cwd, signal).then(approved => {
            if (!settled) channel.send({ kind: 'permission_reply', requestId: message.requestId, approved });
          }).catch(() => { if (!settled) channel.send({ kind: 'permission_reply', requestId: message.requestId, approved: false }); });
        }
        receive(message);
      });
      channel.onExit(finish);
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      try { channel.send(input); } catch { error = new UserError('无法启动模型服务。'); channel.kill(); }
    });
  }
  async shutdown() { this.cancelLogin(); await this.#authDone; for (const channel of this.#children) channel.kill(); }
}
