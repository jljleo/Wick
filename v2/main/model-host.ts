import { bindHomeModel, reason, type ModelLease } from './model-service.ts';
import { modelCommand, providerIssue, type Connection, type ModelSnapshot } from '../core/model.ts';
import { interaction } from '../pi/interaction.ts';
import { probe } from '../pi/probe.ts';
import { openModels } from './models.ts';

type Options = {
  openExternal: (address: string) => Promise<void>;
  changed: (snapshot: ModelSnapshot) => void;
  authMs?: number;
  requestMs?: number;
};

export async function createModelHost(profile: string, options: Options) {
  const models = await openModels(profile);
  const { directory } = models;
  const pending = new Set<Promise<unknown>>();
  const leases = new Set<ModelLease>();
  const refreshes = new Map<string, AbortController>();
  let auth: ReturnType<typeof interaction> | undefined;
  let connection: Connection | undefined;
  let test: ModelSnapshot['test'];
  let loginSettled: Promise<void> | undefined;
  let epoch = 0;
  let testing: AbortController | undefined;
  let closing = false;
  let storageFailure = false;
  let revision = 0;
  let writing: Promise<void> | undefined;
  const timeout = () => AbortSignal.timeout(options.requestMs ?? 20_000);

  function snapshot(): ModelSnapshot {
    return { ...models.snapshot(), revision, auth: auth && { ...auth.state }, connection, test,
      refreshing: [...refreshes.keys()], saving: !!writing };
  }
  function destination(selection: ModelSnapshot['selection']) {
    return selection && JSON.stringify([selection.providerId, selection.modelId, directory.version(selection.providerId)]);
  }
  let target = destination(models.snapshot().selection);
  let targetRevision = 0;

  function changed() {
    revision++;
    const state = snapshot();
    const next = destination(state.selection);
    if (target !== next) {
      target = next;
      targetRevision++;
    }
    options.changed(state);
  }

  function observe<T>(promise: Promise<T>) {
    pending.add(promise);
    const done = () => { pending.delete(promise); };
    promise.then(done, done);
    return promise;
  }

  async function save(action: () => Promise<void>) {
    const next = (writing ?? Promise.resolve()).then(action, action);
    writing = next;
    changed();
    try { await next; }
    catch (error) {
      if (reason(error, 'storage') === 'storage') storageFailure = true;
      throw error;
    } finally {
      if (writing === next) writing = undefined;
      changed();
    }
  }

  function invalidate(id?: string) {
    if (id && models.snapshot().selection?.providerId !== id) return;
    testing?.abort();
    testing = undefined;
    test = undefined;
  }

  function revoke(id: string) {
    for (const lease of leases) if (lease.selection.providerId === id) lease.cancel();
  }

  async function refresh(id: string) {
    if (refreshes.has(id)) return;
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, timeout()]);
    const version = directory.version(id);
    if (!version) throw new Error('reconnect');
    refreshes.set(id, controller);
    changed();
    try {
      await directory.refresh(id, signal);
      if (models.snapshot().selection?.providerId === id) {
        const before = models.snapshot();
        if (before.status !== 'ready' || (before.selection &&
            before.selection.thinkingLevel !== directory.normalize(before.selection).thinkingLevel)) {
          invalidate(id);
          await save(models.reconcile);
        }
      }
    } catch (error) {
      if (controller.signal.aborted || directory.version(id) !== version) return;
      const result = reason(signal.aborted ? signal.reason : error, 'offline');
      const issue = providerIssue.safeParse(result);
      await directory.report(id, version, issue.success ? issue.data : 'offline').catch(() => { storageFailure = true; });
      if (result === 'reconnect') invalidate(id);
      if (result === 'storage') storageFailure = true;
      return result;
    } finally {
      if (refreshes.get(id) === controller) refreshes.delete(id);
      changed();
    }
  }

  async function login(task: ReturnType<typeof interaction>) {
    const { providerId, operationId, method } = task.state;
    const event = { providerId, operationId };
    try {
      await directory.login(providerId, method, task.io);
      invalidate(providerId);
      connection = { ...event, state: 'saved' };
    } catch (error) {
      const code = reason(task.signal.aborted ? task.signal.reason : error, 'auth');
      if (code === 'storage') storageFailure = true;
      connection = { ...event, state: code === 'cancelled' ? 'cancelled' : 'failed', error: code };
    }
    auth = undefined;
    if (connection.state === 'saved' && !closing) {
      const error = await refresh(providerId);
      if (connection?.operationId === operationId && error) connection = { ...connection, error };
    }
    changed();
  }

  async function check() {
    if (testing || writing || auth) throw new Error('busy');
    const { selection, status, providers } = models.snapshot();
    const method = providers.find(p => p.id === selection?.providerId)?.method;
    if (!selection || !method || status !== 'ready') throw new Error('unavailable');
    const id = selection.providerId;
    const version = directory.version(id);
    const model = directory.model(selection);
    if (directory.normalize(selection).thinkingLevel !== selection.thinkingLevel) throw new Error('unavailable');
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, timeout()]);
    testing = controller;
    test = 'running';
    changed();
    let result: ModelSnapshot['test'] = 'passed';
    try {
      await models.verify();
      signal.throwIfAborted();
      await directory.use(id, runtime => probe(runtime, model, selection.thinkingLevel, method, signal));
      signal.throwIfAborted();
    } catch (error) {
      result = reason(signal.aborted ? signal.reason : error, 'model');
      if (result === 'storage') storageFailure = true;
    }
    if (testing !== controller) return;
    if (result === 'reconnect' && version) {
      await directory.report(id, version, 'reconnect').catch(() => { storageFailure = true; });
      if (testing !== controller) return;
    }
    testing = undefined;
    test = version === directory.version(id) ? result : undefined;
    changed();
  }

  async function dispatch(owner: number, raw: unknown) {
    if (closing) throw new Error('closing');
    const parsed = modelCommand.safeParse(raw);
    if (!parsed.success) throw new Error('invalid');
    const cmd = parsed.data;
    switch (cmd.type) {
      case 'read': break;
      case 'start': {
        if (auth?.signal.aborted) {
          const opened = epoch;
          await loginSettled;
          if (closing || opened !== epoch) throw new Error('stale');
        }
        if (auth || writing) throw new Error('busy');
        const source = models.snapshot().providers.find(p => p.id === cmd.providerId);
        if (!source?.methods.includes(cmd.method)) throw new Error('unsupported');
        revoke(cmd.providerId);
        refreshes.get(cmd.providerId)?.abort();
        refreshes.delete(cmd.providerId);
        invalidate(cmd.providerId);
        connection = undefined;
        auth = interaction(owner, cmd.providerId, cmd.method, options.openExternal, changed, options.authMs ?? 300_000);
        loginSettled = observe(login(auth));
        changed();
        break;
      }
      case 'answer':
      case 'cancel':
        if (!auth || auth.owner !== owner || auth.state.providerId !== cmd.providerId ||
            auth.state.operationId !== cmd.operationId) throw new Error('stale');
        if (cmd.type === 'answer') auth.answer(cmd.stepId, cmd.value);
        else auth.cancel();
        break;
      case 'refresh':
        if (writing || auth?.state.providerId === cmd.providerId) throw new Error('busy');
        await refresh(cmd.providerId);
        break;
      case 'save-models': {
        if (writing || auth) throw new Error('busy');
        const current = models.snapshot().selection;
        if (current?.providerId === cmd.providerId &&
            cmd.changes.some(change => !change.enabled && current.modelId === change.modelId)) {
          throw new Error('invalid');
        }
        await save(() => directory.saveModels(cmd.providerId, cmd.changes));
        break;
      }
      case 'select':
        if (writing || auth) throw new Error('busy');
        await save(async () => {
          await models.select(cmd.selection);
          invalidate();
        });
        break;
      case 'test': await check(); break;
      case 'stop-test':
        if (!testing) throw new Error('stale');
        invalidate();
        test = 'cancelled';
        changed();
        break;
      case 'disconnect':
        if (auth || writing) throw new Error('busy');
        if (!directory.version(cmd.providerId)) throw new Error('reconnect');
        revoke(cmd.providerId);
        refreshes.get(cmd.providerId)?.abort();
        invalidate(cmd.providerId);
        await save(async () => {
          await directory.disconnect(cmd.providerId);
          if (connection?.providerId === cmd.providerId) connection = undefined;
          if (models.snapshot().selection?.providerId === cmd.providerId) await models.clear();
        });
        break;
    }
    return snapshot();
  }

  function interrupt() {
    epoch++;
    auth?.cancel();
    if (closing) for (const r of refreshes.values()) r.abort();
    if (testing) invalidate();
    changed();
  }

  return {
    snapshot, interrupt,
    get targetRevision() { return targetRevision; },
    bind(runId: string, effects: Omit<Parameters<typeof bindHomeModel>[2], 'changed'>) {
      if (closing || writing || (auth && auth.state.providerId === models.snapshot().selection?.providerId)) throw new Error('busy');
      const lease = bindHomeModel(models, runId, { ...effects, changed });
      leases.add(lease);
      const cancel = lease.cancel;
      lease.cancel = () => { leases.delete(lease); cancel(); };
      return lease;
    },
    run(owner: number, input: unknown) {
      return observe(dispatch(owner, input).catch(error => { throw new Error(reason(error, 'invalid')); }));
    },
    async shutdown() {
      closing = true;
      for (const lease of leases) lease.cancel();
      interrupt();
      await Promise.allSettled(pending);
      return { storageFailure: storageFailure || directory.writeFailed() };
    },
  };
}
export type ModelHost = Awaited<ReturnType<typeof createModelHost>>;
