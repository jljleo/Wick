import { collectEvidence, evidence, verifyTurn } from './codex-verifier.ts';
import timers from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { eventSchema, readSchema, threadId } from './codex-observer.ts';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import type { ExternalDispatch, ExternalSession, NativeResult } from '../storage/external-session-contract.ts';
import type { ExternalSessionRecords } from '../storage/external-session-store.ts';
import type { CodexConnection, CodexPort } from './codex-port.ts';
import type { ExternalAgents } from './codex-settings.ts';

type DispatchText = Pick<ExternalDispatch, 'dispatchId' | 'homeRunId' | 'userRawText'> & { signal?: AbortSignal };
type DispatchInput = DispatchText & {
  input?: Array<{ type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string } | { type: 'localImage'; path: string }>;
};

export class CodexCoordinator {
  #port: CodexPort;
  #settings: ExternalAgents;
  #records: ExternalSessionRecords;
  #changed: () => void;
  #connection?: CodexConnection;
  #generation = 0;
  #ownedTurns = new Map<string, string>();
  #enabledForProjection = false;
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
    this.#enabledForProjection = true;
  }

  async list() {
    await this.#enabled();
    return this.#records.list();
  }

  #seenRequests = new Map<string, Set<string | number>>();
  #pending = new Map<string, {
    thread: string; requestId?: string | number; taskId: string; title: string; summary: string;
    external: 'open' | 'approval';
  }>();

  pending() {
    return [...this.#pending].map(([interventionKey, { taskId, title, summary, external }]) =>
      ({ interventionKey, taskId, title, summary, external }));
  }

  async respondApproval(key: string, approved: boolean) {
    await this.#enabled();
    const card = this.#pending.get(key);
    if (!this.#connection || card?.external !== 'approval' || card.requestId === undefined) throw new UserError('Codex 审批已失效。', 409);
    this.#pending.delete(key);
    try { this.#connection.respondApproval(card.requestId, { decision: approved ? 'accept' : 'decline' }); }
    finally { this.#changed(); }
  }

  #clear(thread: string) {
    this.#items.delete(thread);
    this.#seenRequests.delete(thread);
    for (const [key, card] of this.#pending) if (card.thread === thread) this.#pending.delete(key);
  }

  #forks = new Map<string, { parent: string; owner: ExternalDispatch; timer: NodeJS.Timeout; turn?: string }>();

  #settle(fork: string, reports?: string[]) {
    const pending = this.#forks.get(fork);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.#forks.delete(fork);
    this.#records.finalizeFollowup(pending.owner, reports);
    void this.#connection?.request('thread/unsubscribe', { threadId: fork }).catch(() => {});
    this.#changed();
  }

  #finalizeInterrupted() {
    const sessions = this.#records.list();
    // Ephemeral forks do not survive process exit. Publish the saved gaps without resending.
    for (const session of sessions) for (const owner of session.dispatches) {
      if (owner.verification?.pendingFollowup) this.#records.finalizeFollowup(owner);
    }
    return sessions;
  }

  async recover() {
    await this.#enabled();
    const following = this.#finalizeInterrupted().filter(session => session.followState === 'following');
    if (!following.length) return;
    this.#changed();
    const rpc = this.#connect();
    await Promise.allSettled(following.map(async ({ externalThreadId: threadId, activeTurnId }) => {
      const read = async () => {
        const result = await rpc.request('thread/read', { threadId, includeTurns: true });
        const { thread } = readSchema.parse(result);
        if (this.#connection !== rpc || thread.id !== threadId || !activeTurnId ||
            this.#records.observing(threadId)?.activeTurnId !== activeTurnId) return;
        const turn = thread.turns.find(t => t.id === activeTurnId);
        if (turn) return { thread, turn };
      };
      let snapshot = await read();
      // Another app-server sees a still-running turn as interrupted until the owner records its end.
      for (let attempt = 0; snapshot?.turn.status === 'interrupted' && snapshot.turn.completedAt === null; attempt++) {
        if (attempt >= 15) return;
        await timers.setTimeout(Math.min(1000 * 2 ** attempt, 30000), undefined, { ref: false });
        if (this.#connection !== rpc || this.#records.observing(threadId)?.activeTurnId !== activeTurnId) return;
        snapshot = await read();
      }
      if (!snapshot) return;
      const { thread, turn } = snapshot;
      if (turn.status !== 'inProgress') {
        // Recovery never drains the delivery queue or guesses which unknown dispatch a turn belongs to.
        const { status } = turn;
        await this.#serial(threadId, () => this.#finish(rpc, threadId, { ...turn, status }, true));
        this.#clear(threadId);
        this.#changed();
      } else {
        const status = eventSchema.safeParse({ method: 'thread/status/changed', params: { threadId, status: thread.status } });
        if (status.success && status.data.method === 'thread/status/changed') this.#observe(status.data);
      }
    }));
  }

  receipts() {
    if (!this.#enabledForProjection) return [];
    return this.#records.list().filter(s => s.followState === 'following').flatMap(s =>
      s.dispatches.filter(d => d.kind !== 'evidence_followup' && ['running','queued','unknown'].includes(d.receiptState))
        .map(({ dispatchId, externalSessionId, deliveryMode, receiptState, userRawText }) => ({
          executor: 'Codex' as const, projectPath: s.projectPath, dispatchId, externalSessionId, deliveryMode, receiptState, userRawText,
        })));
  }

  deliveries() {
    if (!this.#enabledForProjection) return [];
    return this.#records.list().filter(s => s.followState === 'following').flatMap(s =>
      s.dispatches.flatMap(d => d.verification && !d.verification.pendingFollowup && !d.verification.read && d.externalTurnId ? [{
        kind: 'delivery' as const, taskId: d.dispatchId, title: 'Codex · '+s.title,
        status: 'succeeded' as const, reviewRequired: false,
        summary: d.verification.unverifiedGaps.length ? '仍有未核实项' : '核对完成',
        external: { externalSessionId: s.externalSessionId, turnId: d.externalTurnId, verification: d.verification },
      }] : []));
  }

  async acknowledge(id: string, turn: string) {
    await this.#enabled();
    const owner = this.#records.list().find(s => s.externalSessionId === id)?.dispatches
      .find(d => d.externalTurnId === turn && d.verification);
    if (owner?.verification && !owner.verification.pendingFollowup && !owner.verification.read) {
      this.#records.updateVerification(owner.dispatchId, { ...owner.verification, read: true });
      this.#changed();
    }
  }

  async disconnect() {
    this.#enabledForProjection = false;
    this.#generation++;
    for (const fork of this.#forks.keys()) this.#settle(fork);
    this.#finalizeInterrupted();
    this.#items.clear();
    this.#pending.clear();
    this.#seenRequests.clear();
    this.#changed();
    this.#releaseAtEnd.clear();
    const rpc = this.#connection;
    this.#connection = undefined;
    await rpc?.close();
  }

  #observe(data: Exclude<z.infer<typeof eventSchema>, { method: 'turn/completed' | 'item/completed' }>) {
    const thread = data.params.threadId;
    const session = this.#records.observing(thread);
    if (!session?.activeTurnId || ('turnId' in data.params && data.params.turnId !== undefined && data.params.turnId !== session.activeTurnId)) return;
    const cards = [...this.#pending].filter(([, card]) => card.thread === thread);
    if ('id' in data || data.method === 'serverRequest/resolved') {
      const seen = this.#seenRequests.get(thread) ?? new Set<string | number>();
      if ('id' in data && seen.has(data.id)) return;
      seen.add('id' in data ? data.id : data.params.requestId);
      this.#seenRequests.set(thread, seen);
    }
    if (data.method === 'serverRequest/resolved') {
      for (const [key, card] of cards) {
        if (card.requestId !== data.params.requestId) continue;
        this.#pending.delete(key);
        if (card.external === 'open') this.#records.progress(thread, session.activeTurnId, 'running');
      }
      this.#changed();
      return;
    }
    const base = { thread, taskId: session.externalSessionId, title: 'Codex · '+session.title };
    let summary = '';
    if (data.method === 'item/commandExecution/requestApproval') {
      const { command, cwd, reason, kind, networkApprovalContext: network } = data.params;
      if (command?.trim() || network) summary = [
        kind === 'writeStdin' && '写入终端', command, cwd, network && network.protocol+'://'+network.host, reason,
      ].filter(Boolean).join(' · ');
    } else if (data.method === 'item/fileChange/requestApproval' && data.params.grantRoot?.trim().startsWith('/')) {
      summary = ['修改文件', data.params.grantRoot, data.params.reason].filter(Boolean).join(' · ');
    }
    if (summary && 'id' in data) {
      for (const [key, card] of cards) if (card.external === 'open') this.#pending.delete(key);
      this.#pending.set(randomUUID(), { ...base, requestId: data.id, summary, external: 'approval' });
      this.#records.progress(thread, session.activeTurnId, 'running');
    } else {
      const waiting = data.method !== 'thread/status/changed' || data.params.status.activeFlags.length > 0;
      if (waiting && cards.length) {
        if ('id' in data) {
          const open = cards.find(([, card]) => card.external === 'open')?.[1];
          if (open) open.requestId = data.id;
        }
        return;
      }
      if (!waiting && !cards.length && session.lastKnownStatus === 'running') return;
      for (const [key, card] of cards) if (card.requestId === undefined) this.#pending.delete(key);
      this.#records.progress(thread, session.activeTurnId, waiting ? 'waiting_external' : 'running');
      if (waiting) this.#pending.set(randomUUID(), {
        ...base, summary: 'Codex 正在等待确认', external: 'open', requestId: 'id' in data ? data.id : undefined,
      });
    }
    this.#changed();
  }

  #items = new Map<string, unknown[]>();

  async #finish(rpc: CodexConnection, threadId: string, turn: {
    id: string; status: 'completed' | 'failed' | 'interrupted'; items?: unknown[]; itemsView?: string;
  }, recovery = false) {
    const session = this.#records.list().find(s => s.externalThreadId === threadId && s.followState === 'following');
    if (!session || this.#connection !== rpc) return;
    const { dispatches, activeTurnId } = session;
    if (activeTurnId !== turn.id) return;
    const items = this.#items.get(threadId) ?? [];
    this.#items.delete(threadId);
    items.push(...turn.items ?? []);
    if (!recovery && turn.status === 'completed' && ((turn.items && !items.length) || turn.itemsView === 'notLoaded' || turn.itemsView === 'summary')) {
      const read = readSchema.safeParse(await rpc.request('thread/read', { threadId, includeTurns: true }).catch(() => null));
      if (read.success && read.data.thread.id === threadId) {
        items.push(...read.data.thread.turns.find(t => t.id === turn.id)?.items ?? []);
      }
    }
    if (this.#connection !== rpc) return;
    const owner = dispatches.find(d => d.externalTurnId === turn.id && d.kind !== 'evidence_followup' && d.receiptState === 'running');
    if (!owner || dispatches.some(d => d.externalTurnId === turn.id && d.verification)
        || turn.status !== 'completed' || session.lastVerifiedTurnId === turn.id || session.lastNotifiedTurnId === turn.id)
      return this.#records.finish(threadId, turn.id, turn.status);
    const verification = await verifyTurn(this.#port, session.projectPath, items, dispatches, turn.id);
    if (this.#connection !== rpc || this.#records.observing(threadId)?.activeTurnId !== turn.id) return;
    let followup: ExternalDispatch | undefined;
    // A bare completion has no execution records to ask about. Never displace a queued user turn.
    const mayAsk = !verification.requirements.some(text => /(?:不要|不许|禁止|别|无需|不得)(?:再|自动)?追问/.test(text));
    if (!recovery && mayAsk && items.length && verification.unverifiedGaps.length && !verification.pendingNextTurnSupplements.length) {
      await this.#enabled();
      if (this.#connection !== rpc || this.#records.observing(threadId)?.activeTurnId !== turn.id) return;
      verification.pendingFollowup = true;
      verification.followupId = randomUUID();
      followup = {
        dispatchId: verification.followupId, homeRunId: owner.homeRunId, externalSessionId: session.externalSessionId,
        kind: 'evidence_followup', createdAt: new Date().toISOString(), deliveryMode: 'started', receiptState: 'unknown', externalTurnId: null,
        userRawText: '仅根据上一轮已有执行记录回答，禁止修改代码、使用工具、执行命令或补跑测试。缺失请说无记录。'+verification.unverifiedGaps.join('、'),
      };
    }
    const next = this.#records.finish(threadId, turn.id, turn.status, { dispatchId: owner.dispatchId, verification, followup });
    if (next === undefined || !followup) return next;
    this.#clear(threadId);
    this.#changed();
    // Both overrides persist on Codex threads. Never apply them to the user's thread.
    const forked = await rpc.request('thread/fork', {
      threadId, lastTurnId: turn.id, ephemeral: true, excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'never',
    }).catch(() => null);
    const fork = z.object({ thread: z.object({ id: z.string().min(1) }) }).safeParse(forked).data?.thread.id;
    const snapshot = { ...owner, verification };
    if (!fork || this.#connection !== rpc || this.#forks.has(fork) ||
        this.#records.list().some(s => s.externalThreadId === fork) ||
        this.#records.get(session.externalSessionId).followState !== 'following') {
      if (this.#connection === rpc) {
        this.#records.finalizeFollowup(snapshot);
        this.#changed();
      }
      return this.#connection === rpc ? next : undefined;
    }
    const timer = setTimeout(() => this.#settle(fork), 60000).unref();
    this.#forks.set(fork, { parent: threadId, owner: snapshot, timer });
    const response = await rpc.request('turn/start', { threadId: fork, approvalPolicy: 'never',
      sandboxPolicy: { type: 'readOnly', networkAccess: false },
      input: [{ type: 'text', text: followup.userRawText, text_elements: [] }],
    }).catch(() => null);
    const accepted = z.object({ turn: z.object({ id: z.string().min(1) }) }).safeParse(response);
    const pending = this.#forks.get(fork);
    if (pending && accepted.success && this.#connection === rpc) {
      pending.turn = accepted.data.turn.id;
      this.#records.receipt(followup.dispatchId, 'accepted', 'started', pending.turn);
    } else this.#settle(fork);
    return next;
  }

  #connect() {
    if (!this.#port.connect) throw new UserError('Codex 服务不可用。', 503);
    if (this.#connection) return this.#connection;
    const rpc = this.#port.connect(message => {
      const event = eventSchema.safeParse(message);
      if (!event.success) return;
      const { threadId } = event.data.params;
      const data = event.data;
      const fork = this.#forks.get(threadId);
      void this.#serial(fork?.parent ?? threadId, async () => {
        if (fork) {
          if (data.method !== 'turn/completed' || fork.turn !== data.params.turn.id || this.#forks.get(threadId) !== fork) return;
          const { turn } = data.params;
          let items = turn.items;
          if (!items?.length && turn.status === 'completed') {
            const read = readSchema.safeParse(await rpc.request('thread/read', { threadId, includeTurns: true }).catch(() => null));
            if (read.data?.thread.id === threadId) items = read.data.thread.turns.find(t => t.id === turn.id)?.items;
          }
          this.#settle(threadId, turn.status === 'completed' ? collectEvidence(items ?? []).reportedItems : undefined);
          return;
        }
        if (this.#connection !== rpc) return;
        if (data.method === 'item/completed') {
          const item = evidence.safeParse(data.params.item).data;
          if (item && this.#records.observing(threadId)?.activeTurnId === data.params.turnId) {
            const items = this.#items.get(threadId) ?? [];
            items.push(item);
            this.#items.set(threadId, items);
          }
          return;
        }
        if (data.method !== 'turn/completed') {
          this.#observe(data);
          return;
        }
        const { turn } = data.params;
        if (this.#ownedTurns.get(threadId) === turn.id) this.#ownedTurns.delete(threadId);
        if (this.#releaseAtEnd.has(threadId)) {
          const active = this.#releaseAtEnd.get(threadId);
          if (!active || active === turn.id) {
            this.#releaseAtEnd.delete(threadId);
            await rpc.request('thread/unsubscribe', { threadId });
          }
          return;
        }
        const next = await this.#finish(rpc, threadId, turn);
        if (next === undefined) return;
        this.#clear(threadId);
        this.#changed();
        if (next) await this.#deliver(rpc, threadId, next);
        else await rpc.request('thread/unsubscribe', { threadId });
      }).catch(() => {});
    }, () => {
      if (this.#connection === rpc) {
        this.#connection = undefined;
        for (const fork of this.#forks.keys()) this.#settle(fork);
        this.#finalizeInterrupted();
        this.#items.clear();
        this.#pending.clear();
        this.#seenRequests.clear();
        this.#changed();
        this.#releaseAtEnd.clear();
      }
    });
    this.#ownedTurns.clear();
    this.#connection = rpc;
    return rpc;
  }

  start(input: DispatchInput & { projectPath: string; title: string }) {
    return this.#serial('dispatch:' + input.dispatchId, async () => {
      await this.#enabled();
      input.signal?.throwIfAborted();
      const prior = this.#records.dispatch(input.dispatchId);
      if (prior) return prior;
      if (!input.projectPath.startsWith('/') || /[\x00-\x1f]/.test(input.projectPath)) throw new UserError('项目目录无效。');
      const rpc = this.#connect();
      const result = await rpc.startSession(input.projectPath);
      input.signal?.throwIfAborted();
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
      input.signal?.throwIfAborted();
      const prior = this.#records.dispatch(input.dispatchId);
      if (prior) {
        if (prior.externalSessionId !== id) throw new UserError('交办标识已被其他会话使用。', 409);
        return prior;
      }
      const session = this.#records.get(id);
      if (session.followState === 'stopped') throw new UserError('已停止跟进。', 409);
      // A fresh app-server can read the old turn but cannot steer it or drain its queue.
      if (session.activeTurnId && (!this.#connection || this.#ownedTurns.get(thread) !== session.activeTurnId)) {
        throw new UserError('补充未投递。请打开 Codex 原会话补充，或等原轮次结束并同步后重试。', 409);
      }
      for (const [fork, pending] of this.#forks) if (pending.parent === thread) this.#settle(fork);
      const rpc = this.#connect();
      if (!session.activeTurnId) {
        const result = await rpc.request('thread/resume', { threadId: thread });
        z.object({ thread: z.object({ id: z.literal(thread) }) }).parse(result);
      }
      return this.#send(rpc, thread, id, input, 'supplement', session.activeTurnId);
    });
  }

  #send(rpc: CodexConnection, thread: string, id: string, input: DispatchInput, kind: ExternalDispatch['kind'], turn: string | null) {
    input.signal?.throwIfAborted();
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
    this.#ownedTurns.set(threadId, accepted);
    const receipt = this.#records.receipt(d.dispatchId,'running',d.deliveryMode,accepted);
    this.#changed();
    return receipt;
  }

  async setFollow(id: string, state: ExternalSession['followState']) {
    await this.#enabled();
    const session = this.#records.get(id);
    this.#records.follow(id,state);
    if (state === 'stopped') this.#clear(session.externalThreadId);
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
