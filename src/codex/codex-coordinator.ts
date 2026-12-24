import { describeChanges, describePermissions, confirmationOptions, commandGrants, sessionGrant, type Grant, questionsSchema, type CodexQuestion } from './codex-requests.ts';
import { assessRequirements, canVerifyMobile, collectEvidence, evidence, noFollowup, verifyTurn } from './codex-verifier.ts';
import { basename } from 'node:path';
import { homedir } from 'node:os';
import timers from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { eventSchema, readSchema, threadId, serverRequest } from './codex-observer.ts';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import { currentDispatches, type ExternalDispatch, type ExternalSession, type NativeResult } from '../storage/external-session-contract.ts';
import type { ExternalSessionRecords } from '../storage/external-session-store.ts';
import type { CodexConnection, CodexPort } from './codex-port.ts';
import type { ExternalAgents } from './codex-settings.ts';

type DispatchText = Pick<ExternalDispatch, 'dispatchId' | 'homeRunId' | 'userRawText'> & { signal?: AbortSignal };
type DispatchInput = DispatchText & {
  input?: Array<{ type: 'text'; text: string; text_elements: [] } | { type: 'image'; url: string } | { type: 'localImage'; path: string }>;
};
type Continuation = { sourceDispatchId: string } & ({ action: 'verify_mobile' } | { action: 'message'; text: string });
type PendingContinuation = Continuation & { activeTurnId: string | null; retryDispatchId?: string };
const mobileSourcePrefix = 'verify_mobile:';

const retryLifetimeMs = 5 * 60_000;
const nativeMessage = z.object({ type: z.literal('userMessage'), clientId: z.string() });
const nativeSession = z.object({ thread: z.object({ id: threadId, cwd: z.string().optional() }) });

function checkedThread(result: unknown, expectedPath?: string) {
  const { thread } = nativeSession.parse(result);
  if (expectedPath && thread.cwd !== undefined && thread.cwd !== expectedPath)
    throw new UserError('Codex 返回的工作目录与所选项目不一致，未投递。', 409);
  return thread;
}

function validDirectory(path: string) {
  return path.startsWith('/') && !/[\x00-\x1f]/.test(path);
}

export class CodexCoordinator {
  #port: CodexPort;
  #settings: ExternalAgents;
  #records: ExternalSessionRecords;
  #changed: () => void;
  #connection?: CodexConnection;
  #generation = 0;
  // Host-only input survives transport loss, never consent revocation or restart.
  #retryInputs = new Map<string, {
    payload: NonNullable<DispatchInput['input']>; expiresAt: number; timer: NodeJS.Timeout;
  }>();
  #ownedTurns = new Map<string, string>();
  #enabledForProjection = false;
  #lastReadDispatchId?: string;
  #releaseAtEnd = new Map<string, string | null>();
  #locks = new Map<string, Promise<unknown>>();
  #continuations = new Map<string, PendingContinuation>();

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

  #releaseInput(id: string) {
    const entry = this.#retryInputs.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.#retryInputs.delete(id);
  }

  #retryInput(id: string) {
    const entry = this.#retryInputs.get(id);
    // A suspended host can resume before its overdue timer runs.
    if (entry && Date.now() >= entry.expiresAt) {
      this.#releaseInput(id);
      return;
    }
    return entry;
  }

  #canOpen(s: ExternalSession) {
    // A turn settled while follow was stopped leaves last_known_status frozen; clearing activeTurnId
    // with all dispatches settled still confirms the session is released.
    return !s.activeTurnId && !this.#ownedTurns.has(s.externalThreadId)
      && ['completed','interrupted','failed','running','waiting_external'].includes(s.lastKnownStatus)
      && !s.dispatches.some(d => d.kind !== 'evidence_followup' && !d.superseded &&
        ['queued','accepted','running','unknown'].includes(d.receiptState));
  }

  async list() {
    await this.#enabled();
    const sessions = this.#records.list();
    for (const s of sessions) for (const d of s.dispatches) {
      if (this.#retryInput(d.dispatchId)) d.withContext = true;
    }
    return sessions.map(s => ({ ...s, canOpenNative: this.#canOpen(s) }));
  }

  async refreshStatus(id: string) {
    await this.#enabled();
    const session = this.#records.list().find(s => s.externalSessionId === id);
    if (!session || session.followState !== 'following') return session;
    const { externalThreadId: thread, activeTurnId: turn } = session;
    const unowned = turn && this.#ownedTurns.get(thread) !== turn;
    const unknown = !turn && session.dispatches.some(d =>
      d.kind !== 'evidence_followup' && !d.superseded && d.receiptState === 'unknown');
    if (!unowned && !unknown && session.lastKnownStatus !== 'unreachable') return session;
    try {
      await this.recover(thread, true);
    } catch {
      if (turn && unowned && this.#records.progress(thread, turn, 'unreachable')) this.#changed();
    }
    return this.#records.list().find(s => s.externalSessionId === id);
  }

  #changes = new Map<string, Map<string, string>>();
  #seenRequests = new Map<string, Set<string | number>>();
  #pending = new Map<string, {
    thread: string; requestId?: string | number; taskId: string; title: string; summary: string;
    external: 'waiting' | 'approval' | 'input';
    questions?: CodexQuestion[];
    canDecline?: boolean;
    session?: Grant;
    persistent?: Grant;
    accept?: unknown;
    decline?: unknown;
    itemId?: string;
  }>();

  pending() {
    return [...this.#pending].map(([interventionKey, { taskId, title, summary, external, questions, canDecline, session, persistent }]) =>
      ({ interventionKey, taskId, title, summary, external, questions, canDecline,
        sessionGrant: external === 'approval' ? session?.detail : undefined,
        persistentGrant: external === 'approval' ? persistent?.detail : undefined }));
  }

  async respondApproval(key: string, answer: boolean | string[] | 'session' | 'persistent') {
    await this.#enabled();
    const card = this.#pending.get(key);
    if (!this.#connection || card?.requestId === undefined) throw new UserError('Codex 审批已失效。', 409);
    let result: unknown;
    if (Array.isArray(answer)) {
      if (!card.questions || card.questions.length !== answer.length) throw new UserError('问题已变化。', 409);
      result = { answers: Object.fromEntries(card.questions.map((q, i) => {
        const text = answer[i]!;
        if (!text.trim() || (q.options?.length && !q.isOther && !q.options.some(o => o.label === text)))
          throw new UserError('请逐项回答 Codex 的问题。', 400);
        return [q.id, { answers: [text] }];
      })) };
    } else {
      if (card.external !== 'approval' && (answer || !card.canDecline)) throw new UserError('无法代理该确认。', 409);
      result = typeof answer === 'string' ? card[answer]?.result : answer ? card.accept : card.decline;
      if (!result) throw new UserError('无法代理该确认。', 409);
    }
    this.#connection.respondApproval(card.requestId, result);
    this.#pending.delete(key);
    this.#syncWaiting(card.thread);
    this.#changed();
  }

  #syncWaiting(thread: string, turnId?: string) {
    const turn = turnId ?? this.#records.observing(thread)?.activeTurnId;
    if (!turn) return;
    const waiting = [...this.#pending.values()].some(c => c.thread === thread && c.external === 'waiting');
    this.#records.progress(thread, turn, waiting ? 'waiting_external' : 'running');
  }

  #clear(thread: string) {
    this.#changes.delete(thread);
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

  async recover(onlyThread?: string, once = false) {
    await this.#enabled();
    const following = (onlyThread ? this.#records.list() : this.#finalizeInterrupted()).filter(session =>
      session.followState === 'following' && (!onlyThread || session.externalThreadId === onlyThread));
    if (!following.length) return;
    this.#changed();
    const rpc = this.#connect();
    const runOne = async ({ externalThreadId: threadId, externalSessionId, dispatches, activeTurnId }: ExternalSession) => {
      const unknown = dispatches.filter(d => d.receiptState === 'unknown' && d.kind !== 'evidence_followup' && !d.superseded);
      if (!activeTurnId && dispatches.some(d => d.receiptState === 'queued')) {
        await this.#serial(threadId, async () => {
          if (this.#connection === rpc && !this.#records.get(externalSessionId).activeTurnId &&
              this.#records.failUnsentQueuedDispatches(externalSessionId)) this.#changed();
        });
      }
      if (!activeTurnId && !unknown.length) return;
      const unresolved = () => unknown.some(d => this.#records.dispatch(d.dispatchId)?.receiptState === 'unknown');
      const read = async () => {
        const result = await rpc.request('thread/read', { threadId, includeTurns: true });
        const { thread } = readSchema.parse(result);
        if (this.#connection !== rpc || thread.id !== threadId) return;
        if (unknown.length) await this.#serial(threadId, async () => {
          const current = this.#records.get(externalSessionId);
          if (this.#connection !== rpc || current.followState !== 'following' || current.activeTurnId !== activeTurnId) return;
          for (const d of unknown) {
            if (this.#records.dispatch(d.dispatchId)?.receiptState !== 'unknown') continue;
            const matches = thread.turns.filter(t => t.items?.some(item =>
              nativeMessage.safeParse(item).data?.clientId === d.dispatchId));
            const match = matches[0];
            if (!match || matches.length !== 1) continue;
            // A late receipt may confirm an older delivery but must never replace a newer active turn.
            // Appended supplements never own external_sessions.active_turn_id, so map their terminal status directly.
            const canAdoptTurn = !activeTurnId
              && d.deliveryMode !== 'appended_current_turn'
              && this.#records.latestDelivery(externalSessionId) === d.dispatchId;
            if (canAdoptTurn) activeTurnId = match.id;
            const state = activeTurnId === match.id
              ? 'running'
              : match.status === 'completed'
                ? 'completed'
                : d.deliveryMode === 'appended_current_turn'
                  ? (match.status === 'inProgress' ? 'running' : 'failed')
                  : 'accepted';
            const revision = state === 'completed' && d.deliveryMode === 'appended_current_turn'
              ? this.#lateSupplement(d, match.id) : undefined;
            this.#records.receipt(d.dispatchId, state, d.deliveryMode, match.id, revision);
            this.#releaseInput(d.dispatchId);
            this.#changed();
          }
        });
        if (this.#connection !== rpc || !activeTurnId ||
            this.#records.observing(threadId)?.activeTurnId !== activeTurnId) return;
        const turn = thread.turns.find(t => t.id === activeTurnId);
        if (turn) return { thread, turn };
      };
      const isNoRollout = (error: unknown) =>
        error instanceof Error
        && (error as { code?: number }).code === -32600
        && error.message === 'no rollout found for thread id ' + threadId;
      let snapshot = await read().catch(error => {
        if (once && !isNoRollout(error)) throw error;
        return undefined;
      });
      // Native history may not yet contain the user message immediately after transport loss.
      if (!once && !snapshot && unresolved()) {
        await timers.setTimeout(1000, undefined, { ref: false });
        if (this.#connection !== rpc || this.#records.get(externalSessionId).followState !== 'following') return;
        snapshot = await read();
      }
      // Another app-server sees a still-running turn as interrupted until the owner records its end.
      for (let attempt = 0; snapshot?.turn.status === 'interrupted' && snapshot.turn.completedAt === null; attempt++) {
        if (once) return;
        if (attempt >= 15) {
          snapshot = undefined;
          break;
        }
        await timers.setTimeout(Math.min(1000 * 2 ** attempt, 30000), undefined, { ref: false });
        if (this.#connection !== rpc || this.#records.observing(threadId)?.activeTurnId !== activeTurnId) return;
        snapshot = await read();
      }
      if (!snapshot) {
        if (activeTurnId && this.#connection === rpc && !this.#ownedTurns.has(threadId) &&
          this.#records.progress(threadId, activeTurnId, 'unreachable')) this.#changed();
        return;
      }
      const { thread, turn } = snapshot;
      if (turn.status !== 'inProgress') {
        // Recovery never drains the delivery queue or guesses which unknown dispatch a turn belongs to.
        const { status } = turn;
        await this.#serial(threadId, async () => {
          const finished = await this.#finish(rpc, threadId, { ...turn, status }, true);
          if (finished === undefined) return;
          if (this.#ownedTurns.get(threadId) === turn.id) {
            try { await rpc.request('thread/unsubscribe', { threadId }).catch(() => {}); }
            finally {
              if (this.#connection === rpc && this.#ownedTurns.get(threadId) === turn.id) this.#ownedTurns.delete(threadId);
            }
          }
          this.#clear(threadId);
          this.#changed();
        });
      } else {
        if (this.#records.observing(threadId)?.lastKnownStatus === 'unreachable' &&
          this.#records.progress(threadId, turn.id, 'running')) this.#changed();
        const status = eventSchema.safeParse({ method: 'thread/status/changed', params: { threadId, status: thread.status } });
        if (status.success && status.data.method === 'thread/status/changed') {
          const data = status.data;
          await this.#serial(threadId, async () => { this.#observe(data); });
        }
      }
    };
    if (once && onlyThread) await Promise.all(following.map(runOne));
    else await Promise.allSettled(following.map(runOne));
  }

  #lateSupplement(supplement: ExternalDispatch, turn: string) {
    const existing = this.#records.list().find(s => s.externalSessionId === supplement.externalSessionId);
    const owner = existing?.dispatches.find(d => d.externalTurnId === turn && d.verification);
    if (!existing || !owner?.verification) return;
    const requirements = existing.dispatches.filter(d => d.dispatchId === supplement.dispatchId ||
      (d.externalTurnId === turn && d.kind !== 'evidence_followup' && d.receiptState === 'completed')).map(d => d.userRawText);
    return { dispatchId: owner.dispatchId, verification: assessRequirements({
      ...owner.verification, requirements, read: false, unverifiedGaps: [], needsUserDecision: [],
    }) };
  }

  receipts() {
    if (!this.#enabledForProjection) return [];
    return this.#records.list().filter(s => s.followState === 'following').flatMap(s => {
      const failure = s.lastKnownStatus === 'failed' || s.lastKnownStatus === 'interrupted' ? s.lastKnownStatus : undefined;
      const lastFailed = failure && s.dispatches.findLast(d =>
        d.externalTurnId && d.kind !== 'evidence_followup' && d.receiptState === 'failed' && !d.superseded);
      const { checking } = currentDispatches(s);
      return s.dispatches.filter(d => d.kind !== 'evidence_followup' && (d === checking || d === lastFailed || ['running','queued'].includes(d.receiptState) ||
        (!d.externalTurnId && ['unknown','failed'].includes(d.receiptState) &&
          !d.superseded)))
        .map(({ dispatchId, externalSessionId, deliveryMode, receiptState, userRawText }) => ({
          ...(lastFailed?.dispatchId === dispatchId && { executionFailure: failure }),
          ...(checking?.dispatchId === dispatchId && { checkingEvidence: true as const }),
          ...(s.lastKnownStatus === 'unreachable' && receiptState === 'running' && { unreachable: true as const }),
          ...(this.#retryInput(dispatchId) && { withContext: true as const }),
          executor: 'Codex' as const, title: s.title, projectPath: s.projectPath, dispatchId, externalSessionId, deliveryMode, receiptState, userRawText,
        }));
    });
  }

  deliveries() {
    if (!this.#enabledForProjection) return [];
    return this.#records.list().filter(s => s.followState === 'following').flatMap(s =>
      s.dispatches.toReversed().flatMap(d => {
        if (!d.verification || d.verification.pendingFollowup || !d.externalTurnId) return [];
        const current = s.lastKnownStatus === 'completed' && !s.activeTurnId && s.lastVerifiedTurnId === d.externalTurnId;
        if (d.verification.read && (!current || d.dispatchId !== this.#lastReadDispatchId)) return [];
        const failure = s.lastKnownStatus === 'failed' || s.lastKnownStatus === 'interrupted' ? s.lastKnownStatus : undefined;
        const warning = failure === 'failed' ? '最新一轮失败' : failure ? '最新一轮中断' : '';
        return [{
          kind: 'delivery' as const, taskId: d.dispatchId,
          title: ['Codex', warning, current ? '' : '较早轮次简报', s.title].filter(Boolean).join(' · '),
          status: failure ?? 'succeeded' as const, reviewRequired: false,
          summary: warning || (d.verification.unverifiedGaps.length ? '仍有未核实项' : '核对完成'),
          external: {
            projectName: basename(s.projectPath), canOpenNative: this.#canOpen(s),
            canVerifyMobile: current && !d.superseded && canVerifyMobile(d.verification),
            externalSessionId: s.externalSessionId, turnId: d.externalTurnId, verification: d.verification,
          },
        }];
      }));
  }

  async acknowledge(id: string, turn: string) {
    await this.#enabled();
    const owner = this.#records.list().find(s => s.externalSessionId === id)?.dispatches
      .find(d => d.externalTurnId === turn && d.verification);
    if (owner?.verification && !owner.verification.pendingFollowup && !owner.verification.read) {
      this.#records.updateVerification(owner.dispatchId, { ...owner.verification, read: true });
      this.#lastReadDispatchId = owner.dispatchId;
      this.#changed();
    }
  }

  async disconnect() {
    this.#continuations.clear();
    this.#enabledForProjection = false;
    this.#lastReadDispatchId = undefined;
    for (const key of this.#retryInputs.keys()) this.#releaseInput(key);
    this.#generation++;
    for (const fork of this.#forks.keys()) this.#settle(fork);
    this.#finalizeInterrupted();
    this.#changes.clear();
    this.#items.clear();
    this.#pending.clear();
    this.#seenRequests.clear();
    this.#ownedTurns.clear();
    this.#changed();
    this.#releaseAtEnd.clear();
    const rpc = this.#connection;
    this.#connection = undefined;
    await rpc?.close();
  }

  #observe(data: Exclude<z.infer<typeof eventSchema>, { method: 'turn/completed' | 'item/completed' }>) {
    const thread = data.params.threadId;
    const session = this.#records.observing(thread);
    if (this.#releaseAtEnd.has(thread) && 'id' in data) {
      const decline = data.method === 'mcpServer/elicitation/request'
        ? { action: 'cancel' }
        : data.method === 'item/tool/requestUserInput'
          ? { answers: {} }
          : data.method === 'item/permissions/requestApproval'
            ? { permissions: {}, scope: 'turn' }
            : data.method === 'execCommandApproval' || data.method === 'applyPatchApproval'
              ? { decision: { denied: { rejection: '已停止跟进' } } }
              : { decision: 'decline' };
      this.#connection?.respondApproval(data.id, decline);
      return;
    }
    if (data.method === 'mcpServer/elicitation/request' && (!data.params.turnId || data.params.turnId !== session?.activeTurnId)) {
      this.#connection?.respondApproval(data.id, { action:'cancel' });
      return;
    }
    if (!session?.activeTurnId || ('turnId' in data.params && data.params.turnId !== undefined && data.params.turnId !== session.activeTurnId)) return;
    const cards = [...this.#pending].filter(([, card]) => card.thread === thread);
    if (data.method === 'item/started' || data.method === 'item/fileChange/patchUpdated') {
      const item = data.method === 'item/started' ? data.params.item.id : data.params.itemId;
      const details = describeChanges(data.method === 'item/started' ? data.params.item.changes : data.params.changes);
      const files = this.#changes.get(thread) ?? new Map<string,string>();
      if (details) files.set(item, details);
      else files.delete(item);
      this.#changes.set(thread, files);
      for (const [key, card] of cards) {
        if (card.itemId !== item) continue;
        this.#pending.delete(key);
        this.#pending.set(randomUUID(), { ...card, external: details ? 'approval' : 'waiting', summary: details ?? '无法确认文件范围' });
        this.#syncWaiting(thread, session.activeTurnId);
        this.#changed();
      }
      return;
    }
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
      }
      this.#syncWaiting(thread, session.activeTurnId);
      this.#changed();
      return;
    }
    const base = { thread, taskId: session.externalSessionId, title: 'Codex · '+session.title };
    if (data.method === 'thread/status/changed') {
      if (cards.some(([,c]) => c.requestId !== undefined)) return;
      const waiting = data.params.status.activeFlags.length > 0;
      if (waiting === Boolean(cards.length)) return;
      for (const [key] of cards) this.#pending.delete(key);
      this.#records.progress(thread, session.activeTurnId, waiting ? 'waiting_external' : 'running');
      if (waiting) this.#pending.set(randomUUID(), { ...base, summary:'Codex 正在等待确认', external:'waiting' });
      this.#changed();
      return;
    }
    for (const [key, card] of cards) if (card.requestId === undefined) this.#pending.delete(key);
    const key = randomUUID();
    const request = { ...base, requestId:data.id };
    let summary = '';
    if (data.method === 'mcpServer/elicitation/request') {
      const { mode, requestedSchema, serverName, message } = data.params;
      const options = mode === 'form' && message?.trim() ? confirmationOptions(requestedSchema, data.params._meta?.allowPersistentApproval) : undefined;
      if (!options) this.#connection?.respondApproval(data.id, { action:'cancel' });
      else this.#pending.set(key, { ...request, external:'approval', summary:serverName+' · '+message,
        ...options, decline:{action:'decline'} });
    } else if (data.method === 'item/tool/requestUserInput') {
      const questions = questionsSchema.safeParse(data.params.questions).data;
      if (!questions) this.#connection?.respondApproval(data.id, { answers:{} });
      else this.#pending.set(key, { ...request, questions, external:'input', summary:'Codex 需要你回答' });
    } else {
      let itemId: string | undefined;
      let grants: {session?:Grant; persistent?:Grant} = {};
      let accept: unknown = { decision:'accept' };
      let decline: unknown = { decision:'decline' };
      if (data.method === 'execCommandApproval' || data.method === 'applyPatchApproval') {
        grants.session = sessionGrant({ decision:'approved_for_session' });
        accept = { decision:'approved' };
        decline = { decision:{ denied:{ rejection:'用户拒绝本次请求' } } };
        if (data.method === 'execCommandApproval') {
          const { command, cwd, reason } = data.params;
          if (command[0]?.trim()) summary = [command.map(arg => /^[\w./-]+$/.test(arg) ? arg : JSON.stringify(arg)).join(' '), cwd, reason].filter(Boolean).join(' · ');
        } else {
          const { fileChanges, grantRoot } = data.params;
          const changes = Object.entries(fileChanges).map(([path, kind]) => ({ path, kind }));
          summary = describeChanges(changes) ?? '';
          if (summary && grantRoot) summary += '\n授权目录 '+grantRoot;
        }
      } else if (data.method === 'item/commandExecution/requestApproval') {
        const { command, cwd, reason, kind, networkApprovalContext: network, additionalPermissions } = data.params;
        grants = commandGrants(data.params);
        if (command?.trim() || network) summary = [
          kind === 'writeStdin' && '写入终端', command, cwd, network && network.protocol+'://'+network.host, reason,
        ].filter(Boolean).join(' · ');
        if (additionalPermissions != null) {
          const extra = describePermissions(additionalPermissions);
          if (!extra) summary = '';
          else if (summary) summary = `${summary}\n附加权限：\n${extra.summary}`;
        }
      } else if (data.method === 'item/fileChange/requestApproval') {
        grants.session = sessionGrant({ decision:'acceptForSession' });
        const { grantRoot, reason } = data.params;
        if (grantRoot && validDirectory(grantRoot)) summary = ['修改文件', '授权目录 ' + grantRoot, reason].filter(Boolean).join('\n');
        else {
          itemId = data.params.itemId;
          summary = this.#changes.get(thread)?.get(itemId) ?? '';
        }
      } else {
        const grant = describePermissions(data.params.permissions);
        if (grant) {
          summary = [grant.summary,data.params.reason,'批准本次仅限当前轮。'].filter(Boolean).join('\n');
          grants.session = sessionGrant({ permissions:grant.profile, scope:'session' });
        }
        accept = { permissions:grant?.profile, scope:'turn' };
        decline = { permissions:{}, scope:'turn' };
      }
      this.#pending.set(key, { ...request, ...grants, itemId, accept, decline, canDecline:true,
        summary:summary || '无法确认本次授权范围', external:summary ? 'approval' : 'waiting' });
    }
    const waiting = [...this.#pending.values()].some(c => c.thread === thread && c.external === 'waiting');
    this.#records.progress(thread, session.activeTurnId, waiting ? 'waiting_external' : 'running');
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
    const mayAsk = !verification.requirements.some(text => noFollowup.test(text));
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
    const next = this.#records.finish(threadId, turn.id, turn.status, { dispatchId: owner.dispatchId, verification, followup,
      drainQueue: !recovery && this.#ownedTurns.get(threadId) === turn.id });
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
      const data = eventSchema.safeParse(message).data;
      if (!data) {
        const request = serverRequest.safeParse(message).data;
        if (request && this.#connection === rpc) rpc.rejectRequest(request.id);
        return;
      }
      const { threadId } = data.params;
      // A blocking request can arrive while the thread lock is waiting for consent or resume.
      const sending = this.#continuations.get(threadId);
      if (sending && this.#connection === rpc && ('id' in data || data.method === 'turn/completed' ||
          (data.method === 'thread/status/changed' && (!sending.activeTurnId || data.params.status.activeFlags.length))))
        this.#continuations.delete(threadId);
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
        if (this.#releaseAtEnd.has(threadId)) {
          const active = this.#releaseAtEnd.get(threadId);
          if (!active || active === turn.id) {
            this.#releaseAtEnd.delete(threadId);
            this.#records.clearStoppedTurn(threadId, turn.id, turn.status);
            try { await rpc.request('thread/unsubscribe', { threadId }).catch(() => {}); }
            finally { if (this.#connection === rpc) this.#ownedTurns.delete(threadId); }
            this.#changed();
          }
          return;
        }
        const next = await this.#finish(rpc, threadId, turn);
        if (next === undefined) return;
        this.#clear(threadId);
        if (next) {
          this.#ownedTurns.delete(threadId);
          const delivered = await this.#deliver(rpc, threadId, next);
          if (delivered.receiptState !== 'running') this.#records.failUnsentQueuedDispatches(next.externalSessionId);
        } else {
          try { await rpc.request('thread/unsubscribe', { threadId }).catch(() => {}); }
          finally { if (this.#connection === rpc) this.#ownedTurns.delete(threadId); }
        }
        this.#changed();
      }).catch(() => {});
    }, () => {
      if (this.#connection === rpc) {
        this.#connection = undefined;
        this.#continuations.clear();
        for (const fork of this.#forks.keys()) this.#settle(fork);
        this.#finalizeInterrupted();
        this.#changes.clear();
        this.#items.clear();
        this.#pending.clear();
        this.#seenRequests.clear();
        for (const [thread, turn] of this.#ownedTurns) {
          if (this.#records.progress(thread, turn, 'unreachable')) void this.recover(thread).catch(() => {});
        }
        this.#ownedTurns.clear();
        this.#changed();
        this.#releaseAtEnd.clear();
      }
    });
    this.#ownedTurns.clear();
    this.#connection = rpc;
    return rpc;
  }

  start(input: DispatchInput & { projectPath?: string; title: string }) {
    return this.#serial('dispatch:' + input.dispatchId, async () => {
      await this.#enabled();
      input.signal?.throwIfAborted();
      const prior = this.#records.dispatch(input.dispatchId);
      if (prior) return prior;
      if (input.projectPath !== undefined && !validDirectory(input.projectPath)) throw new UserError('项目目录无效。');
      const rpc = this.#connect();
      const result = await rpc.startSession(input.projectPath);
      input.signal?.throwIfAborted();
      const thread = checkedThread(result, input.projectPath);
      const path = input.projectPath ?? thread.cwd;
      if (!path || !validDirectory(path)) throw new UserError('Codex 未返回有效工作目录，未投递。');
      if (this.#connection !== rpc) throw new UserError('Codex 连接已关闭。', 403);
      const id = randomUUID();
      this.#records.register(id, thread.id, path, input.title);
      return this.#serial(thread.id, () => this.#send(rpc, thread.id, id, input, 'initial', null));
    });
  }

  async retry({ externalSessionId, dispatchId, receiptState, withContext }: {
    externalSessionId: string; dispatchId: string; receiptState: 'unknown' | 'failed'; withContext?: true;
  }) {
    await this.#enabled();
    return this.#serial('retry:' + dispatchId, async () => {
      const session = this.#records.get(externalSessionId);
      const original = this.#records.dispatch(dispatchId);
      if (session.followState !== 'following' || !original || original.externalSessionId !== externalSessionId ||
          original.kind === 'evidence_followup' || original.externalTurnId || original.receiptState !== receiptState)
        throw new UserError('回执已变化，请先核对原会话。', 409);
      if (receiptState === 'unknown') await this.recover(session.externalThreadId, true);
      if (original.homeRunId.startsWith(mobileSourcePrefix)) {
        const sourceDispatchId = original.homeRunId.slice(mobileSourcePrefix.length);
        const result = await this.#continueCard(externalSessionId, { action: 'verify_mobile', sourceDispatchId },
          { ...original, withContext });
        return result.receiptState;
      }
      const result = await this.#supplement({ externalSessionId, dispatchId: randomUUID(),
        homeRunId: original.homeRunId, userRawText: original.userRawText }, { ...original, withContext });
      return result.receiptState;
    });
  }

  supplement(input: DispatchInput & { externalSessionId: string }) {
    return this.#supplement(input);
  }

  async continueSession({ externalSessionId, ...request }: Continuation & { externalSessionId: string }) {
    return this.#continueCard(externalSessionId, request);
  }

  async #continueCard(externalSessionId: string, request: Continuation, retry?: ExternalDispatch) {
    if (!this.#enabledForProjection) throw new UserError('未连接 Codex。', 403);
    const { externalThreadId: thread, activeTurnId } = this.#records.get(externalSessionId);
    if (this.#continuations.has(thread)) throw new UserError('正在发送补充，请勿重复操作。', 409);
    const source = { ...request, activeTurnId, retryDispatchId: retry?.dispatchId };
    this.#continuations.set(thread, source);
    try {
      this.#continuationTurn(externalSessionId, source);
      const dispatchId = randomUUID();
      // Card actions have no Home turn. The retry group keeps the source across restarts.
      const homeRunId = source.action === 'verify_mobile' ? mobileSourcePrefix + source.sourceDispatchId : dispatchId;
      const userRawText = source.action === 'message' ? source.text :
        '请对上一轮的改动执行移动端测试，报告实际验证步骤和结果。若无法执行，请说明原因和未验证项。';
      const { receiptState, deliveryMode } = await this.#supplement({
        externalSessionId, dispatchId, homeRunId, userRawText,
      }, retry, source);
      return { receiptState, deliveryMode };
    } finally {
      if (this.#continuations.get(thread) === source) this.#continuations.delete(thread);
    }
  }

  #continuationTurn(id: string, source: PendingContinuation) {
    const { activeTurnId } = source;
    const session = this.#records.list().find(s => s.externalSessionId === id)!;
    if (source.retryDispatchId) {
      const { latest } = currentDispatches(session);
      if (latest?.dispatchId !== source.retryDispatchId || latest.externalTurnId ||
          !['unknown', 'failed'].includes(latest.receiptState)) {
        throw new UserError('补测回执或轮次已变化，请先核对原会话。', 409);
      }
      session.dispatches = session.dispatches.filter(d => d !== latest);
    }
    const { externalThreadId: thread, dispatches } = session;
    const { latest, checking } = currentDispatches(session);
    if (this.#continuations.get(thread) !== source || session.followState !== 'following' ||
        activeTurnId !== session.activeTurnId || !latest?.externalTurnId || checking ||
        [...this.#pending.values()].some(card => card.thread === thread) ||
        dispatches.some(d => !d.superseded && d.kind !== 'evidence_followup' &&
          (['unknown', 'accepted', 'queued'].includes(d.receiptState) ||
            (d.receiptState === 'running' && d.externalTurnId !== activeTurnId))))
      throw new UserError('会话状态已变化，请先核对当前轮次和待处理请求。', 409);
    if (activeTurnId) {
      if (source.action !== 'message' || session.lastKnownStatus !== 'running' || latest.receiptState !== 'running' ||
          latest.externalTurnId !== activeTurnId || source.sourceDispatchId !== latest.dispatchId)
        throw new UserError('当前轮次无法接收这条补充。', 409);
      return activeTurnId;
    }
    const owners = dispatches.filter(d => d.externalTurnId === latest.externalTurnId && d.verification &&
      d.kind !== 'evidence_followup' && !d.superseded && d.receiptState === 'completed');
    const owner = owners[0];
    if (session.lastKnownStatus !== 'completed' || latest.receiptState !== 'completed' ||
        session.lastVerifiedTurnId !== latest.externalTurnId || owners.length !== 1 || !owner?.verification ||
        (source.sourceDispatchId !== latest.dispatchId && source.sourceDispatchId !== owner.dispatchId) ||
        (source.action === 'verify_mobile' && !canVerifyMobile(owner.verification)))
      throw new UserError('请核对最新一轮的验证结果。', 409);
    return latest.externalTurnId;
  }

  async #supplement(input: DispatchInput & { externalSessionId: string }, retry?: ExternalDispatch,
    continuation?: PendingContinuation) {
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
      const expected = continuation && this.#continuationTurn(id, continuation);
      if (!retry && !continuation && !session.activeTurnId && this.#records.list().find(s => s.externalSessionId === id)?.dispatches
        .some(d => !d.superseded && d.kind !== 'evidence_followup' && d.receiptState === 'unknown')) {
        throw new UserError('上一条投递还未确认，补充未投递。请先查询进度。', 409);
      }
      if (retry && (this.#records.latestDelivery(id, retry.homeRunId) !== retry.dispatchId ||
          this.#records.dispatch(retry.dispatchId)?.receiptState !== retry.receiptState))
        throw new UserError('回执已更新，未重复投递。', 409);
      // A fresh app-server can read the old turn but cannot steer it or drain its queue.
      if (session.activeTurnId && (!this.#connection || this.#ownedTurns.get(thread) !== session.activeTurnId)) {
        throw new UserError('补充未投递。请等原轮次结束并同步后重试。', 409);
      }
      for (const [fork, pending] of this.#forks) if (pending.parent === thread) this.#settle(fork);
      const rpc = this.#connect();
      if (retry) this.#confirmedInput(retry);
      if (retry?.withContext && session.activeTurnId) throw new UserError('请等当前轮结束后再重投原始现场。', 409);
      if (!session.activeTurnId) {
        try {
          const result = await rpc.request('thread/resume', { threadId: thread });
          if (checkedThread(result, session.projectPath).id !== thread) throw new UserError('恢复的 Codex 会话不匹配，未投递。', 409);
          if (continuation) {
            const resumed = readSchema.safeParse(result).data?.thread;
            const last = resumed?.turns.at(-1);
            if (!last || last.id !== expected || last.status !== 'completed' ||
                resumed?.turns.some(t => t.status === 'inProgress') ||
                !z.object({ type: z.literal('idle') }).optional().safeParse(resumed?.status).success)
              throw new UserError('原会话轮次已变化，未投递。', 409);
            await this.#enabled();
            this.#continuationTurn(id, continuation);
          }
        } catch (error) {
          // Codex creates no rollout until the first turn reaches it. Never fork a supplement.
          if (retry?.kind !== 'initial' || !(error instanceof Error) || (error as { code?: number }).code !== -32600 ||
              error.message !== 'no rollout found for thread id ' + thread || this.#connection !== rpc ||
              this.#records.get(id).followState !== 'following') throw error;
          const result = await rpc.startSession(session.projectPath === homedir() ? undefined : session.projectPath);
          const replacement = checkedThread(result, session.projectPath).id;
          if (this.#connection !== rpc || this.#records.get(id).followState !== 'following')
            throw new UserError('会话已断开。', 409);
          this.#confirmedInput(retry);
          const next = randomUUID();
          this.#records.register(next, replacement, session.projectPath, session.title);
          this.#records.follow(id, 'stopped');
          return this.#serial(replacement, () => this.#send(rpc, replacement, next,
            input, 'initial', null, retry));
        }
      }
      return this.#send(rpc, thread, id, input, 'supplement', session.activeTurnId, retry);
    });
  }

  #confirmedInput(retry: ExternalDispatch) {
    const entry = this.#retryInput(retry.dispatchId);
    if (Boolean(entry) !== Boolean(retry.withContext)) throw new UserError('可重投的现场已变化，请重新确认。', 409);
    return entry;
  }

  #send(rpc: CodexConnection, thread: string, id: string, input: DispatchInput, kind: ExternalDispatch['kind'], turn: string | null, retry?: ExternalDispatch) {
    input.signal?.throwIfAborted();
    if (this.#connection !== rpc || this.#records.get(id).followState !== 'following') throw new UserError('会话已断开。', 409);
    const d: ExternalDispatch = {
      dispatchId: input.dispatchId, homeRunId: input.homeRunId, userRawText: input.userRawText,
      externalSessionId: id, kind, receiptState: 'unknown', externalTurnId: null,
      deliveryMode: turn ? 'appended_current_turn' : 'started', createdAt: new Date().toISOString(),
    };
    const previous = retry && this.#confirmedInput(retry);
    const payload = previous?.payload ?? input.input;
    this.#records.record(d);
    if (previous && retry) this.#releaseInput(retry.dispatchId);
    if (payload?.length && (payload.length > 1 || payload[0]?.type !== 'text' || payload[0].text !== d.userRawText)) {
      const expiresAt = previous?.expiresAt ?? Date.now() + retryLifetimeMs;
      const timer = setTimeout(() => {
        this.#releaseInput(d.dispatchId);
        this.#changed();
      }, expiresAt - Date.now()).unref();
      this.#retryInputs.set(d.dispatchId, { payload, expiresAt, timer });
    }
    return this.#deliver(rpc, thread, d, turn, payload);
  }

  async #deliver(rpc: CodexConnection, threadId: string, d: ExternalDispatch, turn?: string | null, payload?: DispatchInput['input']) {
    // Persist uncertainty before writing to stdio. Only an explicit rejection can enter the queue.
    if (d.receiptState === 'queued') d = this.#records.receipt(d.dispatchId,'unknown',d.deliveryMode,null);
    const input = payload ?? [{ type: 'text', text: d.userRawText, text_elements: [] }];
    let accepted: string;
    try {
      if (turn) {
        const result = await rpc.sendTurn({ threadId, clientUserMessageId: d.dispatchId, expectedTurnId: turn, input });
        accepted = z.object({ turnId: z.literal(turn) }).parse(result).turnId;
      } else {
        const result = await rpc.sendTurn({ threadId, clientUserMessageId: d.dispatchId, input });
        accepted = z.object({ turn: z.object({ id: z.string().min(1) }) }).parse(result).turn.id;
      }
    } catch (error) {
      const code = this.#connection === rpc ? (error as { code?: unknown })?.code : undefined;
      // The durable queue only carries text. Never silently strip a screenshot or attachment.
      if (turn && input.length === 1 && input[0]?.type === 'text' && input[0].text === d.userRawText && (code === -32601 || (code === -32600 && /no active turn|expected turn/i.test(String(error))))) {
        d = this.#records.receipt(d.dispatchId,'queued','queued_next_turn',null);
      } else if (code === -32602 || code === -32600 || code === -32601) {
        d = this.#records.receipt(d.dispatchId,'failed',d.deliveryMode,null);
      }
      if (d.receiptState === 'unknown' && this.#enabledForProjection) void this.recover(threadId).catch(() => {});
      this.#changed();
      return d;
    }
    if (this.#connection !== rpc) {
      if (this.#enabledForProjection) void this.recover(threadId).catch(() => {});
      return d;
    }
    this.#releaseInput(d.dispatchId);
    this.#ownedTurns.set(threadId, accepted);
    const receipt = this.#records.receipt(d.dispatchId,'running',d.deliveryMode,accepted);
    this.#changed();
    return receipt;
  }

  async setFollow(id: string, state: ExternalSession['followState']) {
    await this.#enabled();
    const session = this.#records.get(id);
    this.#records.follow(id,state);
    if (state === 'stopped') {
      this.#continuations.delete(session.externalThreadId);
      this.#clear(session.externalThreadId);
      for (const key of this.#retryInputs.keys()) {
        if (this.#records.dispatch(key)?.externalSessionId === id) this.#releaseInput(key);
      }
    }
    // With unload delay zero, unsubscribing mid-turn interrupts Codex 0.179.0.
    if (state === 'stopped' && this.#connection && (session.activeTurnId || session.lastKnownStatus === 'idle')) {
      this.#releaseAtEnd.set(session.externalThreadId, session.activeTurnId);
    } else if (state === 'following') {
      this.#releaseAtEnd.delete(session.externalThreadId);
    }
  }

  async openNative(id: string): Promise<NativeResult> {
    const session = await this.refreshStatus(id);
    if (!session || !this.#canOpen(session)) throw new UserError('请等 Codex 结束任务并释放会话后再打开。', 409);
    return this.#serial(session.externalThreadId, () => this.#openReleased(id));
  }

  async #openReleased(id: string): Promise<NativeResult> {
    const { projectPath, externalThreadId } = this.#records.get(id);
    const thread = threadId.parse(externalThreadId);
    if (!validDirectory(projectPath)) throw new UserError('项目目录无效。');
    const environment = await this.#port.probeEnvironment().catch(() => null);
    await this.#enabled();
    if (!this.#records.list().some(s => s.externalSessionId === id && this.#canOpen(s))) throw new UserError('会话状态已变化。', 409);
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
