import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { IPC_MANIFEST } from '../../src/electron/ipc-manifest.ts';
import { resolveWindowRole } from '../../src/renderer/lib/window-role.ts';
import { ErrorBoundary } from '../../src/renderer/components/ErrorBoundary.tsx';
import { App } from '../../src/renderer/App.tsx';
import { SafeMarkdown } from '../../src/renderer/components/SafeMarkdown.tsx';
import { needsBrowserOutcomeReview, selectPendingInterventions, useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';
import { getCachedScreenshot, rememberScreenshot } from '../../src/renderer/lib/screenshot-cache.ts';

function reviewRun(agentId: string) {
  const at = '2026-01-01T00:00:00.000Z';
  return { id: crypto.randomUUID(), agentId, senderAgentId: null, status: 'failed' as const, text: '核对', result: null, error: '响应丢失', startedAt: at, finishedAt: at };
}

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => {
  unsubscribe?.(); uninstall?.(); unsubscribe = undefined; uninstall = undefined;
  useAppStore.getState().resetForTest();
  document.documentElement.removeAttribute('data-theme');
});

describe('Wick shared renderer store', () => {
  test('resolves window role and provides all typed bridge methods', () => {
    expect(resolveWindowRole('?window=companion')).toBe('companion');
    expect(resolveWindowRole('?window=main')).toBe('main');
    expect(resolveWindowRole('')).toBe('main');
    expect(resolveWindowRole('?window=other&foo=bar')).toBe('main');
    const fake = new FakeWickBridge();
    for (const method of Object.keys(IPC_MANIFEST)) expect(typeof Reflect.get(fake, method), method).toBe('function');
    expect(fake.cspNonce).toBe('test-nonce');
    expect(typeof fake.onCompanionEvent).toBe('function');
  });

  test('hydrates snapshots, applies preferences and handles cross-window updates until cleanup', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    const task = fake.seedTask({ title: '先处理', status: 'running' });
    const archived = fake.seedTask({ title: '旧任务', archivedAt: '2026-01-01T00:00:00.000Z' });
    unsubscribe = await useAppStore.getState().bootstrap();
    expect(useAppStore.getState().hydrated).toBe(true);
    expect(useAppStore.getState().workspace?.tasks).toHaveLength(2);
    expect(useAppStore.getState().agentState).toEqual(fake.agentState);
    expect(useAppStore.getState().browserTree).toEqual(fake.browserTree);
    expect(useAppStore.getState().browserBridgeInfo).toEqual(fake.browserBridgeInfo);
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.dataset.reduceMotion).toBe('false');
    await useAppStore.getState().refreshTask(task.id);
    await useAppStore.getState().refreshTask(archived.id);
    fake.companionState.theme = 'light'; fake.companionState.reduceMotion = true;
    fake.emitCompanionEvent({ kind: 'state', state: fake.companionState });
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(document.documentElement.dataset.reduceMotion).toBe('true');
    const taskReads = fake.recordCalls('getTask').length;
    fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' });
    await waitFor(() => expect(fake.recordCalls('getTask')).toHaveLength(taskReads + 1));
    expect(fake.recordCalls('getTask').at(-1)).toEqual([{ taskId: task.id }]);
    const agentReads = fake.recordCalls('getAgentState').length;
    const treeReads = fake.recordCalls('getBrowserTree').length;
    const bridgeReads = fake.recordCalls('getBrowserBridgeInfo').length;
    fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
    fake.emitCompanionEvent({ kind: 'sync', scope: 'browser' });
    await waitFor(() => {
      expect(fake.recordCalls('getAgentState')).toHaveLength(agentReads + 1);
      expect(fake.recordCalls('getBrowserTree')).toHaveLength(treeReads + 1);
      expect(fake.recordCalls('getBrowserBridgeInfo')).toHaveLength(bridgeReads + 1);
    });
    fake.emitCompanionEvent({ kind: 'navigate', view: 'settings', settingsSection: 'browser' });
    expect(useAppStore.getState().activeNavigation).toMatchObject({ view: 'settings', settingsSection: 'browser' });
    useAppStore.getState().clearNavigation();
    expect(useAppStore.getState().activeNavigation).toBeNull();
    unsubscribe(); unsubscribe = undefined;
    fake.emitCompanionEvent({ kind: 'navigate', view: 'workbench', taskId: task.id });
    expect(useAppStore.getState().activeNavigation).toBeNull();
  });

  test('does not overwrite a newer state event while initial snapshots load', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    const stale = structuredClone(fake.companionState);
    let resolveState: ((state: typeof stale) => void) | undefined;
    vi.spyOn(fake, 'getCompanionState').mockImplementationOnce(() => new Promise(resolve => { resolveState = resolve; }));
    const loading = useAppStore.getState().bootstrap();
    fake.emitCompanionEvent({ kind: 'state', state: { ...stale, theme: 'light', reduceMotion: true } });
    expect(resolveState).toBeDefined();
    resolveState!(stale);
    unsubscribe = await loading;
    expect(useAppStore.getState().companionState?.theme).toBe('light');
    expect(document.documentElement.dataset.theme).toBe('light');
  });

  test('ignores a refresh that completes after its subscriber is removed', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();
    const before = useAppStore.getState().workspace;
    let resolveWorkspace: ((value: typeof fake.workspace) => void) | undefined;
    vi.spyOn(fake, 'getWorkspace').mockImplementationOnce(() => new Promise(resolve => { resolveWorkspace = resolve; }));
    fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' });
    unsubscribe(); unsubscribe = undefined;
    expect(resolveWorkspace).toBeDefined();
    resolveWorkspace!({ ...fake.workspace, skills: [] });
    await Promise.resolve();
    expect(useAppStore.getState().workspace).toEqual(before);
  });

  test('selects active plan, input and review in stable FIFO order', () => {
    const fake = new FakeWickBridge();
    const time = '2026-01-02T00:00:00.000Z';
    const planId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const laterSession = crypto.randomUUID();
    const later = fake.seedTask({ id: '00000000-0000-4000-8000-000000000002', title: '较晚', updatedAt: time,
      createdAt: '2026-01-02T00:00:00.000Z', primarySessionId: laterSession, latestRun: reviewRun(laterSession), browserOutcomeUncertain: true });
    const earlier = fake.seedTask({ id: '00000000-0000-4000-8000-000000000001', title: '较早', updatedAt: time,
      createdAt: '2026-01-01T00:00:00.000Z', pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick',
        plan: { planId, revision: 2, change: 'minor', summary: '方案', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' },
        request: { requestId, kind: 'input', prompt: '补充信息', options: [] } }] });
    const archivedSession = crypto.randomUUID();
    fake.seedTask({ title: '归档', archivedAt: time, primarySessionId: archivedSession, latestRun: reviewRun(archivedSession), browserOutcomeUncertain: true });
    const result = selectPendingInterventions(fake.workspace.tasks);
    expect(result.map(item => [item.taskId, item.kind])).toEqual([[earlier.id, 'plan'], [earlier.id, 'input'], [later.id, 'needs_review']]);
    expect(result[0]).toMatchObject({ planId, revision: 2, summary: '方案' });
    expect(result[1]).toMatchObject({ requestId, summary: '补充信息' });
    const tiedSession = crypto.randomUUID();
    const tied = fake.seedTask({ id: '00000000-0000-4000-8000-000000000000', title: '同时间', updatedAt: time,
      createdAt: '2026-01-01T00:00:00.000Z', primarySessionId: tiedSession, latestRun: reviewRun(tiedSession), browserOutcomeUncertain: true });
    expect(selectPendingInterventions(fake.workspace.tasks)[0]?.taskId).toBe(tied.id);
  });

  test('selects desktop approvals as first-class interventions with target details', () => {
    const fake = new FakeWickBridge();
    const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ title: '审批', pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick',
      request: null, plan: null, approval: { approvalId, phase: 'requested', capability: 'desktop_click',
        actionSummary: '点击「发送」', targetApp: 'Safari', targetElement: '发送按钮', riskReason: '会提交表单' } }] });
    expect(selectPendingInterventions(fake.workspace.tasks)).toEqual([expect.objectContaining({
      taskId: task.id, kind: 'approval', approvalId, targetApp: 'Safari', summary: '点击「发送」',
    })]);
  });

  test('review predicate and fake bridge match historical backend review semantics', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const task = fake.seedTask({ primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true });
    expect(needsBrowserOutcomeReview(task)).toBe(true);
    expect(needsBrowserOutcomeReview({ ...task, latestRun: null })).toBe(false);
    expect(needsBrowserOutcomeReview({ ...task, browserOutcomeUncertain: false })).toBe(false);
    expect(selectPendingInterventions([task]).map(item => item.kind)).toContain('needs_review');
    await expect(fake.sendTaskMessage({ taskId: task.id, text: '继续', requestId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'WICK_409' });
    await expect(fake.interveneTask({ taskId: task.id, text: '调整', requestId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'WICK_409' });
    const reviewed = await fake.reviewBrowserOutcome({ taskId: task.id, runId: run.id });
    await expect(fake.reviewBrowserOutcome({ taskId: task.id, runId: run.id })).rejects.toMatchObject({ code: 'WICK_409' });
    expect(reviewed.browserOutcomeUncertain).toBe(true);
    expect(reviewed.browserOutcomeReviewedRunId).toBe(run.id);
    expect(needsBrowserOutcomeReview(reviewed)).toBe(false);
    expect(selectPendingInterventions([reviewed])).toEqual([]);
    await expect(fake.sendTaskMessage({ taskId: task.id, text: '继续', requestId: crypto.randomUUID() })).resolves.toHaveProperty('runId');
    await expect(fake.interveneTask({ taskId: task.id, text: '调整', requestId: crypto.randomUUID() })).resolves.toHaveProperty('runId');
    const noRun = fake.seedTask({ browserOutcomeUncertain: true, latestRun: null });
    const clear = fake.seedTask({ browserOutcomeUncertain: false });
    await expect(fake.reviewBrowserOutcome({ taskId: noRun.id, runId: run.id })).rejects.toMatchObject({ code: 'WICK_409' });
    await expect(fake.reviewBrowserOutcome({ taskId: clear.id, runId: run.id })).rejects.toMatchObject({ code: 'WICK_409' });
  });

  test('latestRun 变化后仍从历史 Run 对账并清理已提交图片', async () => {
    const fake = new FakeWickBridge();
    fake.completeImagesImmediately = false;
    const task = fake.seedTask({ title: '连续 Run' });
    const staged = await fake.stageImageAttachment({
      source: 'paste', label: 'A 图片', mimeType: 'image/png', dataBase64: 'AA==',
    });
    const requestA = crypto.randomUUID();
    const runA = (await fake.sendTaskMessage({
      taskId: task.id, text: 'A', requestId: requestA, stagedImageIds: [staged.id],
    })).runId;
    fake.setLatestRunStatus(task.id, 'succeeded', false);
    fake.completeImagesImmediately = true;
    await fake.sendTaskMessage({ taskId: task.id, text: 'B', requestId: crypto.randomUUID() });
    uninstall = fake.installAsWindowGlobal();
    useAppStore.setState({ screenContexts: { [`task:${task.id}`]: {
      stagedImages: [staged], windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0,
    } } });
    useAppStore.getState().trackImageSubmission(`task:${task.id}`, {
      taskId: task.id, runId: runA, imageIds: [staged.id],
    });
    await useAppStore.getState().refreshWorkspace();
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toEqual([]);
  });

  test('error boundary reports only the error name and offers retry', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    function Broken(): never { throw new TypeError('private prompt'); }
    render(<ErrorBoundary><Broken /></ErrorBoundary>);
    expect(screen.getByRole('alert')).toHaveTextContent('界面暂时无法显示');
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('reportRendererEvent')).toEqual([[{ event: 'renderer.error', errorName: 'TypeError' }]]));
    expect(JSON.stringify(fake.recordCalls('reportRendererEvent'))).not.toContain('private prompt');
    log.mockRestore();
  });

  test('顶栏不再展示浏览器连接计数', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    const { container } = render(<App />);
    await screen.findByTestId('nav-workbench');
    expect(container.querySelector('.browser-dot')).toBeNull();
    expect(screen.queryByRole('button', { name: /浏览器 \d/ })).not.toBeInTheDocument();
  });

  test('实际界面的线性图标隐藏于无障碍树', async () => {
    const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
    const { container } = render(<><App /><SafeMarkdown content={'```ts\nconst a = 1;\n```'} /></>);
    await screen.findByTestId('nav-workbench');
    const icons = container.querySelectorAll('svg.reicon');
    expect(icons.length).toBeGreaterThanOrEqual(5);
    for (const icon of icons) {
      expect(icon).toHaveAttribute('aria-hidden', 'true');
      expect(icon.querySelector('path')).toBeInTheDocument();
    }
  });

  test('fake bridge preserves state, errors and call records', async () => {
    const fake = new FakeWickBridge();
    const task = await fake.createTask({ title: '记录', operationId: crypto.randomUUID() });
    expect((await fake.getWorkspace()).tasks[0]?.id).toBe(task.id);
    await fake.renameTask({ taskId: task.id, title: '更新' });
    expect((await fake.getTask({ taskId: task.id })).task.title).toBe('更新');
    fake.setNextCallError('sendTaskMessage', { code: 'WICK_409', message: '忙碌' });
    await expect(fake.sendTaskMessage({ taskId: task.id, text: '待办', requestId: crypto.randomUUID() })).rejects.toMatchObject({ code: 'WICK_409' });
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1);
    const operationId = crypto.randomUUID();
    const first = await fake.createTask({ title: '同一次操作', operationId });
    expect((await fake.createTask({ title: '同一次操作', operationId })).id).toBe(first.id);
    await expect(fake.createTask({ title: '不同内容', operationId })).rejects.toMatchObject({ code: 'WICK_409' });
    const requestId = crypto.randomUUID();
    const sent = await fake.sendTaskMessage({ taskId: task.id, text: '一次', requestId });
    expect(await fake.sendTaskMessage({ taskId: task.id, text: '一次', requestId })).toEqual(sent);
    expect((await fake.getTask({ taskId: task.id })).messages).toHaveLength(1);
  });

  test('workspace sync 跳过未变化任务避免 N+1 重复拉取', async () => {
    const fake = new FakeWickBridge();
    const idleTask = fake.seedTask({ title: '静止任务' });
    uninstall = fake.installAsWindowGlobal();
    let cleanup: (() => void) | undefined;
    await act(async () => { cleanup = await useAppStore.getState().bootstrap(); });
    await act(async () => { await useAppStore.getState().refreshTask(idleTask.id); });
    const callsBefore = fake.recordCalls('getTask').length;
    await act(async () => { fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }); });
    await waitFor(() => expect(fake.recordCalls('getWorkspace').length).toBeGreaterThanOrEqual(2));
    expect(fake.recordCalls('getTask').length).toBe(callsBefore);
    cleanup?.();
  });

  test('records bootstrapFailed on initial load error and reloadAll recovers all snapshots', async () => {
    const fake = new FakeWickBridge();
    fake.setNextCallError('getAgentState', { code: 'WICK_500', message: '模型服务初始化失败' });
    uninstall = fake.installAsWindowGlobal();

    await act(async () => {
      unsubscribe = await useAppStore.getState().bootstrap();
    });
    expect(useAppStore.getState().hydrated).toBe(true);
    expect((useAppStore.getState() as { bootstrapFailed?: boolean }).bootstrapFailed).toBe(true);
    expect(useAppStore.getState().lastError).toContain('模型服务初始化失败');
    expect(useAppStore.getState().agentState).toBeNull();

    await act(async () => {
      await (useAppStore.getState() as { reloadAll?: () => Promise<void> }).reloadAll?.();
    });
    expect((useAppStore.getState() as { bootstrapFailed?: boolean }).bootstrapFailed).toBe(false);
    expect(useAppStore.getState().lastError).toBeNull();
    expect(useAppStore.getState().agentState).toEqual(fake.agentState);
    expect(useAppStore.getState().workspace).toEqual(fake.workspace);
  });

  test('reloadAll 恢复 voiceState，重试定向到真正失败的 scope', async () => {
    const fake = new FakeWickBridge();
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();
    fake.voiceState.phase = 'listening';
    useAppStore.setState({ voiceState: null });
    await act(async () => { await useAppStore.getState().reloadAll(); });
    expect(useAppStore.getState().voiceState?.phase).toBe('listening');

    const agentReads = fake.recordCalls('getAgentState').length;
    fake.setNextCallError('getAgentState', { code: 'WICK_500', message: '模型服务初始化失败' });
    await act(async () => { fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' }); });
    await waitFor(() => expect(useAppStore.getState().lastError).toContain('模型服务初始化失败'));
    expect(useAppStore.getState().lastErrorScope).toBe('agent');
    await act(async () => { await useAppStore.getState().retryLastError(); });
    await waitFor(() => expect(useAppStore.getState().lastError).toBeNull());
    expect(fake.recordCalls('getAgentState')).toHaveLength(agentReads + 2);
  });

  test('并发 refreshTask 复用一个在途请求', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '去重任务' });
    uninstall = fake.installAsWindowGlobal();
    await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
    const reads = fake.recordCalls('getTask').length;
    await act(async () => {
      await Promise.all([
        useAppStore.getState().refreshTask(task.id),
        useAppStore.getState().refreshTask(task.id),
        useAppStore.getState().refreshTask(task.id),
      ]);
    });
    expect(fake.recordCalls('getTask')).toHaveLength(reads + 1);
  });

  test('单个任务详情读取失败不会中断 workspace 同步', async () => {
    const fake = new FakeWickBridge();
    const broken = fake.seedTask({ title: '损坏任务', status: 'running' });
    const healthy = fake.seedTask({ title: '正常任务', status: 'running' });
    uninstall = fake.installAsWindowGlobal();
    await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
    await act(async () => { await useAppStore.getState().refreshTask(healthy.id); });
    // 两个任务都被标记为有变化，确保同步真的会去读取详情。
    for (const task of [broken, healthy]) {
      const live = fake.workspace.tasks.find(item => item.id === task.id);
      if (live) live.updatedAt = new Date(Date.now() + 1000).toISOString();
    }
    vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) => {
      if (taskId === broken.id) throw new Error('任务已删除');
      return FakeWickBridge.prototype.getTask.call(fake, { taskId });
    });
    await act(async () => { fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }); });
    await waitFor(() => expect(useAppStore.getState().taskDetails[healthy.id]).toBeDefined());
    expect(useAppStore.getState().taskDetails[broken.id]).toBeUndefined();
    expect(useAppStore.getState().lastError).toBeNull();
  });

  test('preserves currently inspected archived task across workspace sync while pruning stale archived details', async () => {
    const fake = new FakeWickBridge();
    const inspected = fake.seedTask({ title: '已查看归档', archivedAt: '2026-01-01T00:00:00.000Z' });
    const otherArchived = fake.seedTask({ title: '未查看归档', archivedAt: '2026-01-01T00:00:00.000Z' });
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();

    await useAppStore.getState().refreshTask(otherArchived.id);
    await useAppStore.getState().refreshTask(inspected.id);
    fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' });

    await waitFor(() => {
      const keys = Object.keys(useAppStore.getState().taskDetails);
      expect(keys).toContain(inspected.id);
      expect(keys).not.toContain(otherArchived.id);
    });
  });

  test('S07-1：普通任务刷新不会清空正在查看的归档详情', async () => {
    const fake = new FakeWickBridge();
    const inspected = fake.seedTask({ title: '已查看归档', archivedAt: '2026-01-01T00:00:00.000Z' });
    const stale = fake.seedTask({ title: '早前归档', archivedAt: '2026-01-01T00:00:00.000Z' });
    const active = fake.seedTask({ title: '进行中的任务' });
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();

    await useAppStore.getState().refreshTask(stale.id);
    await useAppStore.getState().refreshTask(inspected.id);
    await useAppStore.getState().refreshTask(active.id);
    fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' });

    await waitFor(() => expect(Object.keys(useAppStore.getState().taskDetails)).not.toContain(stale.id));
    expect(Object.keys(useAppStore.getState().taskDetails)).toContain(inspected.id);
    expect(Object.keys(useAppStore.getState().taskDetails)).toContain(active.id);
  });

  test('S07-1：已删除任务的图片提交记录会被对账清理，未匹配的 runId 保持不动', async () => {
    const fake = new FakeWickBridge();
    const doomed = fake.seedTask({ title: '将被删除' });
    const survives = fake.seedTask({ title: '仍在运行' });
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();

    useAppStore.getState().trackImageSubmission('companion', { taskId: doomed.id, runId: crypto.randomUUID(), imageIds: ['img-a'] });
    useAppStore.getState().trackImageSubmission('permanent', { taskId: survives.id, runId: crypto.randomUUID(), imageIds: ['img-b'] });
    fake.workspace.tasks = fake.workspace.tasks.filter(task => task.id !== doomed.id);
    await useAppStore.getState().refreshWorkspace();

    expect(useAppStore.getState().screenContexts.companion?.submitted).toBeUndefined();
    expect(useAppStore.getState().screenContexts.permanent?.submitted?.imageIds).toEqual(['img-b']);
  });

  test('S07-6：reloadAll 使用代号保护，慢响应不会覆盖更新的快照', async () => {
    const fake = new FakeWickBridge();
    const stale = fake.seedTask({ title: '旧快照' });
    const fresh = fake.seedTask({ title: '新快照' });
    uninstall = fake.installAsWindowGlobal();
    const bridge = (window as unknown as { wick: Record<string, unknown> }).wick;
    let release: (() => void) | undefined;
    const original = bridge.getWorkspace as () => Promise<unknown>;
    let calls = 0;
    bridge.getWorkspace = () => {
      calls += 1;
      if (calls > 1) return original.call(bridge);
      return new Promise(resolve => { release = () => resolve({ tasks: [stale], skills: [] }); });
    };

    const slow = useAppStore.getState().reloadAll();
    await Promise.resolve();
    fake.workspace.tasks = [fresh];
    await useAppStore.getState().reloadAll();
    release?.();
    await slow;

    expect(useAppStore.getState().workspace?.tasks.map(task => task.id)).toEqual([fresh.id]);
  });

  test('S07-6：taskDetails 超出上限时按最近使用淘汰最早的详情', async () => {
    const fake = new FakeWickBridge();
    const tasks = Array.from({ length: 15 }, (_, index) => fake.seedTask({ title: `任务 ${index}` }));
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();

    for (const task of tasks) await useAppStore.getState().refreshTask(task.id);

    const ids = Object.keys(useAppStore.getState().taskDetails);
    expect(ids).toHaveLength(12);
    expect(ids).not.toContain(tasks[0]!.id);
    expect(ids).toContain(tasks.at(-1)!.id);
  });

  test('S07-6：语音刷新失败写入 voice 作用域，成功后成对清除', async () => {
    const fake = new FakeWickBridge();
    uninstall = fake.installAsWindowGlobal();
    const bridge = (window as unknown as { wick: Record<string, unknown> }).wick;
    const original = bridge.getVoiceState as () => Promise<unknown>;
    bridge.getVoiceState = () => Promise.reject(new Error('voice down'));

    await expect(useAppStore.getState().refreshVoice()).rejects.toThrow('voice down');
    expect(useAppStore.getState().lastErrorScope).toBe('voice');

    bridge.getVoiceState = original;
    await useAppStore.getState().refreshVoice();
    expect(useAppStore.getState().lastError).toBeNull();
    expect(useAppStore.getState().lastErrorScope).toBeNull();
  });

  test('S07-6：删除任务后同时丢弃详情与截图缓存', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '待删除缓存' });
    uninstall = fake.installAsWindowGlobal();
    unsubscribe = await useAppStore.getState().bootstrap();
    await useAppStore.getState().refreshTask(task.id);
    rememberScreenshot(`${task.id}:shot`, 'data:image/png;base64,AAAA');

    useAppStore.getState().forgetTask(task.id);

    expect(useAppStore.getState().taskDetails[task.id]).toBeUndefined();
    expect(getCachedScreenshot(`${task.id}:shot`)).toBeUndefined();
  });
});

test('⑫：语音错误后点击重试会重新请求语音状态，而不是当成伴侣状态', async () => {
  const fake = new FakeWickBridge(); uninstall = fake.installAsWindowGlobal();
  await useAppStore.getState().bootstrap();

  fake.setNextCallError('getVoiceState', { message: '语音引擎未就绪' });
  await useAppStore.getState().refreshVoice().catch(() => {});
  expect(useAppStore.getState().lastErrorScope).toBe('voice');

  const before = { voice: fake.recordCalls('getVoiceState').length, companion: fake.recordCalls('getCompanionState').length };
  await useAppStore.getState().retryLastError().catch(() => {});
  expect(fake.recordCalls('getVoiceState').length).toBe(before.voice + 1);
  expect(fake.recordCalls('getCompanionState').length).toBe(before.companion);
  await waitFor(() => expect(useAppStore.getState().lastError).toBeNull());
});

test('S05-2：workspace 同步同时刷新已加载的 Home 详情', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  unsubscribe = await useAppStore.getState().bootstrap();
  await useAppStore.getState().refreshHome();
  const home = fake.workspace.home!;
  fake.workspace.home = { ...home, title: 'Wick · 已更新' };
  fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' });
  await waitFor(() => expect(useAppStore.getState().homeDetail?.home.title).toBe('Wick · 已更新'));
});

test('并发多任务提交图片按 runId 隔离清理暂存态，同 scope 先完成者不抹除另一在途提交', async () => {
  const fake = new FakeWickBridge();
  const taskA = fake.seedTask({ title: '并发A', status: 'running' });
  const taskB = fake.seedTask({ title: '并发B', status: 'running' });
  const runAId = crypto.randomUUID();
  const runBId = crypto.randomUUID();
  const now = new Date().toISOString();
  const makeRun = (id: string, agentId: string, status: 'running' | 'succeeded') => ({
    id, agentId, senderAgentId: null, status, text: '看图', result: status === 'succeeded' ? 'ok' : null,
    error: null, failure: null, startedAt: now, finishedAt: status === 'succeeded' ? now : null,
  });
  const liveA = fake.workspace.tasks.find(item => item.id === taskA.id)!;
  const liveB = fake.workspace.tasks.find(item => item.id === taskB.id)!;
  liveA.latestRun = makeRun(runAId, taskA.primarySessionId, 'running');
  liveB.latestRun = makeRun(runBId, taskB.primarySessionId, 'running');
  uninstall = fake.installAsWindowGlobal();
  unsubscribe = await useAppStore.getState().bootstrap();

  await useAppStore.getState().captureScreen('companion', { mode: 'cursor-display' });
  await useAppStore.getState().captureScreen('companion', { mode: 'cursor-display' });
  const [imgA, imgB] = useAppStore.getState().screenContexts.companion?.stagedImages ?? [];
  expect(imgA && imgB).toBeTruthy();

  useAppStore.getState().trackImageSubmission('companion', { taskId: taskA.id, runId: runAId, imageIds: [imgA!.id] });
  useAppStore.getState().trackImageSubmission('companion', { taskId: taskB.id, runId: runBId, imageIds: [imgB!.id] });

  // taskB 先完成，taskA 仍在运行：只清 imgB，且 companion.submitted 回落到仍在运行的 runA
  liveB.status = 'succeeded';
  liveB.latestRun = makeRun(runBId, taskB.primarySessionId, 'succeeded');
  await useAppStore.getState().refreshWorkspace();

  expect(useAppStore.getState().screenContexts.companion?.stagedImages.map(item => item.id)).toEqual([imgA!.id]);
  expect(useAppStore.getState().screenContexts.companion?.submitted).toEqual({
    taskId: taskA.id, runId: runAId, imageIds: [imgA!.id],
  });
  expect(Object.keys(useAppStore.getState().submittedByRun)).toEqual([runAId]);

  // taskA 后完成：清 imgA 且 submitted 归空
  liveA.status = 'succeeded';
  liveA.latestRun = makeRun(runAId, taskA.primarySessionId, 'succeeded');
  await useAppStore.getState().refreshWorkspace();

  expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]);
  expect(useAppStore.getState().screenContexts.companion?.submitted).toBeUndefined();
  expect(useAppStore.getState().submittedByRun).toEqual({});
});
