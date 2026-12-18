import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import type { ExternalDispatch, ExternalSession, NativeResult } from '../storage/external-session-contract.ts';
import type { ExternalSessionRecords } from '../storage/external-session-store.ts';
import type { CodexConnection, CodexPort } from './codex-port.ts';
import type { ExternalAgents } from './codex-settings.ts';

type DispatchText = Pick<ExternalDispatch, 'dispatchId' | 'homeRunId' | 'userRawText'>;
type DispatchInput = DispatchText & {
  input?: Array<{ type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string } | { type: 'localImage'; path: string }>;
};
const threadId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const terminal = z.object({ method: z.literal('turn/completed'), params: z.object({
  threadId, turn: z.object({ id: z.string().min(1), status: z.enum(['completed','failed','interrupted']) }),
}) });

export class CodexCoordinator {
  #port: CodexPort;
  #settings: ExternalAgents;
  #records: ExternalSessionRecords;
  #changed: () => void;
  #connection?: CodexConnection;
  #generation = 0;
  #releaseAtEnd = new Map<string, string | null>();
  #locks = new Map<string, Promise<unknown>>();

  constructor(port: CodexPort, settings: ExternalAgents, records: ExternalSessionRecords, changed: () => void) {
    this.#port = port;
    this.#settings = settings;
    this.#records = records;
    this.#changed = changed;
  }

  async #serial<T>(key: string, work: () => Promise<T>) {
    const previous = this.#locks.get(key);
    const result = Promise.resolve(previous).then(work, work);
    this.#locks.set(key,result);
    try { return await result; }
    finally { if (this.#locks.get(key) === result) this.#locks.delete(key); }
  }

  async #enabled() {
    const generation = this.#generation;
    await this.#settings.requireEnabled();
    if (generation !== this.#generation) throw new UserError('Codex 连接已关闭。', 403);
  }

  async list() {
    await this.#enabled();
    return this.#records.list();
  }

  async disconnect() {
    this.#generation++;
    this.#releaseAtEnd.clear();
    const rpc = this.#connection;
    this.#connection = undefined;
    await rpc?.close();
  }

  #connect() {
    if (!this.#port.connect) throw new UserError('Codex 服务不可用。', 503);
    if (this.#connection) return this.#connection;
    const rpc = this.#port.connect(message => {
      const event = terminal.safeParse(message);
      if (!event.success) return;
      const { threadId, turn } = event.data.params;
      void this.#serial(threadId, async () => {
        if (this.#connection !== rpc) return;
        if (this.#releaseAtEnd.has(threadId)) {
          const active = this.#releaseAtEnd.get(threadId);
          if (!active || active === turn.id) {
            this.#releaseAtEnd.delete(threadId);
            await rpc.request('thread/unsubscribe', { threadId });
          }
          return;
        }
        const next = this.#records.finish(threadId, turn.id, turn.status);
        if (next === undefined) return;
        this.#changed();
        if (next) await this.#deliver(rpc, threadId, next);
        else await rpc.request('thread/unsubscribe', { threadId });
      }).catch(() => {});
    }, () => {
      if (this.#connection === rpc) {
        this.#connection = undefined;
        this.#releaseAtEnd.clear();
      }
    });
    this.#connection = rpc;
    return rpc;
  }

  start(input: DispatchInput & { projectPath: string; title: string }) {
    return this.#serial('dispatch:' + input.dispatchId, async () => {
      await this.#enabled();
      const prior = this.#records.dispatch(input.dispatchId);
      if (prior) return prior;
      if (!input.projectPath.startsWith('/') || /[\x00-\x1f]/.test(input.projectPath)) throw new UserError('项目目录无效。');
      const rpc = this.#connect();
      const result = await rpc.startSession(input.projectPath);
      const thread = z.object({ thread: z.object({ id: threadId }) }).parse(result).thread.id;
      if (this.#connection !== rpc) throw new UserError('Codex 连接已关闭。', 403);
      const id = randomUUID();
      this.#records.register(id, thread, input.projectPath, input.title);
      return this.#serial(thread, () => this.#send(rpc, thread, id, input, 'initial', null));
    });
  }

  async supplement(input: DispatchText & { externalSessionId: string }) {
    await this.#enabled();
    const id = input.externalSessionId;
    const thread = this.#records.get(id).externalThreadId;
    return this.#serial(thread, async () => {
      await this.#enabled();
      const prior = this.#records.dispatch(input.dispatchId);
      if (prior) {
        if (prior.externalSessionId !== id) throw new UserError('交办标识已被其他会话使用。', 409);
        return prior;
      }
      const session = this.#records.get(id);
      if (session.followState === 'stopped') throw new UserError('已停止跟进。', 409);
      const rpc = this.#connect();
      if (!session.activeTurnId) {
        const result = await rpc.request('thread/resume', { threadId: thread });
        z.object({ thread: z.object({ id: z.literal(thread) }) }).parse(result);
      }
      return this.#send(rpc, thread, id, input, 'supplement', session.activeTurnId);
    });
  }

  #send(rpc: CodexConnection, thread: string, id: string, input: DispatchInput, kind: ExternalDispatch['kind'], turn: string | null) {
    if (this.#connection !== rpc || this.#records.get(id).followState !== 'following') throw new UserError('会话已断开。', 409);
    const d: ExternalDispatch = {
      dispatchId: input.dispatchId, homeRunId: input.homeRunId, userRawText: input.userRawText,
      externalSessionId: id, kind, receiptState: 'unknown', externalTurnId: null,
      deliveryMode: turn ? 'appended_current_turn' : 'started', createdAt: new Date().toISOString(),
    };
    this.#records.record(d);
    return this.#deliver(rpc, thread, d, turn, input.input);
  }

  async #deliver(rpc: CodexConnection, threadId: string, d: ExternalDispatch, turn?: string | null, payload?: DispatchInput['input']) {
    // Persist uncertainty before writing to stdio. Only an explicit rejection can enter the queue.
    if (d.receiptState === 'queued') d = this.#records.receipt(d.dispatchId,'unknown',d.deliveryMode,null);
    const input = payload ?? [{ type: 'text', text: d.userRawText, text_elements: [] }];
    let accepted: string;
    try {
      if (turn) {
        const result = await rpc.sendTurn({ threadId, expectedTurnId: turn, input });
        accepted = z.object({ turnId: z.literal(turn) }).parse(result).turnId;
      } else {
        const result = await rpc.sendTurn({ threadId, input });
        accepted = z.object({ turn: z.object({ id: z.string().min(1) }) }).parse(result).turn.id;
      }
    } catch (error) {
      if (this.#connection !== rpc) return d;
      const code = (error as { code?: unknown })?.code;
      if (turn && (code === -32601 || (code === -32600 && /no active turn|expected turn/i.test(String(error))))) {
        d = this.#records.receipt(d.dispatchId,'queued','queued_next_turn',null);
      } else if (code === -32602 || code === -32600 || code === -32601) {
        d = this.#records.receipt(d.dispatchId,'failed',d.deliveryMode,null);
      }
      this.#changed();
      return d;
    }
    if (this.#connection !== rpc) return d;
    const receipt = this.#records.receipt(d.dispatchId,'running',d.deliveryMode,accepted);
    this.#changed();
    return receipt;
  }

  async setFollow(id: string, state: ExternalSession['followState']) {
    await this.#enabled();
    const session = this.#records.get(id);
    this.#records.follow(id,state);
    // With unload delay zero, unsubscribing mid-turn interrupts Codex 0.179.0.
    if (state === 'stopped' && this.#connection && (session.activeTurnId || session.lastKnownStatus === 'idle')) {
      this.#releaseAtEnd.set(session.externalThreadId, session.activeTurnId);
    } else if (state === 'following') {
      this.#releaseAtEnd.delete(session.externalThreadId);
    }
  }

  async openNative(id: string): Promise<NativeResult> {
    await this.#enabled();
    const { projectPath, externalThreadId } = this.#records.get(id);
    const thread = threadId.parse(externalThreadId);
    if (!projectPath.startsWith('/') || /[\x00-\x1f]/.test(projectPath)) throw new UserError('项目目录无效。');
    const environment = await this.#port.probeEnvironment().catch(() => null);
    await this.#enabled();
    if (environment?.desktopInstalled && this.#port.openDesktop) {
      try {
        await this.#port.openDesktop('codex://threads/'+thread);
        return { target: 'desktop' };
      } catch { /* Fall through to Terminal. */ }
    }
    await this.#enabled();
    const command = "cd -- '" + projectPath.replaceAll("'", "'\\''") + "' && codex resume " + thread;
    try {
      if (!this.#port.openTerminal) throw new Error();
      await this.#port.openTerminal(command);
      return { target: 'terminal' };
    } catch {
      return { target: 'manual_command', message: '无法唤起终端，请复制命令在终端执行。', command, projectPath, externalThreadId };
    }
  }
}
