import { randomUUID } from 'node:crypto';
import { readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { UserError } from '../storage/domain.ts';
import { externalSettingsSchema } from './codex-contract.ts';
import type { ExternalSettings, ExternalState, ExternalUpdate } from './codex-contract.ts';
import type { CodexPort } from './codex-port.ts';

export class ExternalAgents {
  #file: string;
  #port: CodexPort;
  #writes = Promise.resolve();
  #revision = 0;

  constructor(directory: string, port: CodexPort) {
    this.#file = join(directory, 'external-agents.json');
    this.#port = port;
  }

  async #load(): Promise<ExternalSettings> {
    try {
      return externalSettingsSchema.parse(JSON.parse(await readFile(this.#file, 'utf8')));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {
        codex: { enabled: false, consentAcceptedAt: null }, developerToolOrder: ['wick', 'codex'], confirmedProjectPaths: [],
      };
      throw new UserError('开发工具设置读取失败，请检查 external-agents.json。原文件已保留。', 500);
    }
  }

  async requireEnabled() {
    await this.#writes;
    if (!(await this.#load()).codex.enabled) throw new UserError('未连接 Codex。', 403);
  }

  async projects(port?: number) {
    await this.requireEnabled();
    const known = await this.#port.knownProjects?.(port);
    await this.requireEnabled();
    return { confirmed: (await this.#load()).confirmedProjectPaths, known: known?.paths ?? [], listeners: known?.listeners ?? [] };
  }

  async state(request?: 'auto' | 'codex'): Promise<ExternalState> {
    await this.#writes;
    const revision = this.#revision;
    const { codex, developerToolOrder } = await this.#load();
    if (revision !== this.#revision) return this.state(request);
    const probe = codex.enabled && (request !== 'auto' || developerToolOrder[0] === 'codex');
    const environment = probe ? await this.#port.probeEnvironment().catch(() => null) : null;
    if (revision !== this.#revision) return this.state(request);
    return { codex, developerToolOrder, environment };
  }

  async route(request: 'auto' | 'codex') {
    const { codex, developerToolOrder, environment } = await this.state(request);
    if (request === 'auto' && (!codex.enabled || developerToolOrder[0] === 'wick')) return { selected: 'wick' as const };
    const reason = !codex.enabled ? '未连接' : !environment?.version ? 'CLI 不可用' : !environment.loggedIn ? '未登录' : null;
    if (!reason) return { selected: 'codex' as const, notice: '已选中 Codex，尚未投递。' };
    if (request === 'codex') return { selected: null, notice: `Codex ${reason}。要先${codex.enabled ? '检查连接' : '开启连接'}，还是改由 Wick 内置执行？` };
    return { selected: 'wick' as const, notice: '首选 Codex 当前不可用，已按顺位改由 Wick 内置处理' };
  }

  async update(input: ExternalUpdate) {
    await this.#save(input);
    return this.state();
  }

  confirmProject(path: string) {
    return this.#save({}, path);
  }

  async #save(input: ExternalUpdate, path?: string) {
    const write = this.#writes.then(async () => {
      const settings = await this.#load();
      if (path) {
        if (!settings.codex.enabled) throw new UserError('未连接 Codex。', 403);
        if (!settings.confirmedProjectPaths.includes(path)) settings.confirmedProjectPaths.push(path);
      }
      if (input.codex) {
        settings.codex.enabled = input.codex.enabled;
        if (input.codex.enabled) settings.codex.consentAcceptedAt ??= input.codex.consentAcceptedAt ?? null;
      }
      if (input.developerToolOrder) settings.developerToolOrder = input.developerToolOrder;
      const temp = this.#file + '.' + randomUUID();
      try {
        await writeFile(temp, JSON.stringify(settings, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
        await rename(temp, this.#file);
        this.#revision++;
      } catch {
        await unlink(temp).catch(() => {});
        throw new UserError('开发工具设置保存失败。', 500);
      }
    });
    this.#writes = write.catch(() => {});
    await write;
  }
}
