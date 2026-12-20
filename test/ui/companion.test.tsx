import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { WallaBuddySvg } from '../../src/renderer/companion/WallaBuddySvg.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

beforeAll(() => {
  if (!HTMLElement.prototype.hasPointerCapture) HTMLElement.prototype.hasPointerCapture = () => false;
  if (!HTMLElement.prototype.releasePointerCapture) HTMLElement.prototype.releasePointerCapture = () => {};
  if (!HTMLElement.prototype.setPointerCapture) HTMLElement.prototype.setPointerCapture = () => {};
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {};
});

function reviewRun(agentId: string) {
  const timestamp = '2026-01-01T00:00:00.000Z';
  return { id: crypto.randomUUID(), agentId, senderAgentId: null, status: 'failed' as const, text: '核对', result: null, error: '响应丢失', startedAt: timestamp, finishedAt: timestamp };
}
function reviewSummary() {
  const primarySessionId = crypto.randomUUID();
  return { primarySessionId, latestRun: reviewRun(primarySessionId), browserOutcomeUncertain: true };
}

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => { cleanup(); unsubscribe?.(); uninstall?.(); unsubscribe = undefined; uninstall = undefined; useAppStore.getState().resetForTest(); vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(fake: FakeWickBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  return render(<CompanionRoot />);
}
async function emitCompanionState(fake: FakeWickBridge, patch: Partial<FakeWickBridge['companionState']>) {
  Object.assign(fake.companionState, patch);
  await act(async () => {
    fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
  });
}
function configured(fake: FakeWickBridge) {
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
}
function imageFile(name: string, type = 'image/png'): File {
  return new File([name], name, { type });
}
function localFile(name: string, type: string, path: string): File {
  const file = new File([name], name, { type });
  Object.defineProperty(file, 'path', { value: path });
  return file;
}
function fileTransfer(files: File[]): DataTransfer {
  return {
    files,
    items: files.map(file => ({ kind: 'file', getAsFile: () => file })),
    types: ['Files'],
  } as unknown as DataTransfer;
}
const at = '2026-01-01T00:00:00.000Z';

describe('Wick companion', () => {
  test('常驻任务不会计入伴侣待办或显示在交付卡', async () => {
    const fake = new FakeWickBridge();
    const home = fake.seedTask({ title: '常驻对话', ...reviewSummary() });
    const work = fake.seedTask({ title: '工作成果', status: 'succeeded' });
    fake.companionState.homeTaskId = home.id;
    fake.companionState.surface = 'approval';
    fake.companionState.surface = 'delivery';
    await mount(fake);
    expect(screen.getByText('工作成果')).toBeInTheDocument();
    expect(screen.queryByText('常驻对话')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '直接预览' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_preview', taskId: work.id, focus: true }]);
    expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
  });

  test('桌面预览大图 Esc 仅关闭大图，草稿仍受保护', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '截图任务', status: 'succeeded' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change', text: '截图', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'image.png' } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('image.png', 'data:image/png;base64,iVBORw0KGgo=');
    fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    await userEvent.type(screen.getByLabelText('继续微调'), '草稿');
    await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
    expect(screen.getByRole('dialog', { name: '截图预览' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
    expect(fake.companionState.drawerOpen).toBe(true);
    await userEvent.keyboard('{Escape}');
    expect(fake.companionState.drawerOpen).toBe(true);
    await userEvent.clear(screen.getByLabelText('继续微调'));
    await userEvent.click(screen.getByRole('button', { name: '预览截图' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
    expect(fake.companionState.drawerOpen).toBe(true);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('桌面预览有草稿时 Esc 保留窗口，清空后 Esc 收起', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '预览任务', status: 'succeeded' });
    fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    const input = screen.getByLabelText('继续微调');
    await userEvent.type(input, '草稿');
    await userEvent.keyboard('{Escape}');
    expect(fake.companionState.drawerOpen).toBe(true);
    await userEvent.clear(input);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('桌面预览追问同步草稿并可展开工作台', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '交付报告', status: 'succeeded', action: '结果摘要' });
    fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    expect(await screen.findByText('结果摘要')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('继续微调'), '增加结论');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]);
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '增加结论' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
  });
  test('idle island stays transparent, renders no legacy buddy, and opens the chat drawer', async () => {
    const fake = new FakeWickBridge();
    await mount(fake);
    expect(screen.getByTestId('companion-root')).toHaveStyle({ background: 'transparent' });
    expect(screen.queryByTestId('walla-buddy-svg')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);
  });

  test('live wings ignore Home and archived tasks and open the task drawer', async () => {
    const fake = new FakeWickBridge();
    const home = fake.seedTask({ title: '常驻对话', updatedAt: at });
    fake.companionState.homeTaskId = home.id;
    fake.seedTask({ title: '已完成', updatedAt: at, status: 'succeeded', action: '旧结果' });
    fake.seedTask({ title: '一', updatedAt: at, status: 'running', action: '读取页面' });
    fake.seedTask({ title: '二', updatedAt: at, status: 'waiting', action: '等待确认' });
    fake.seedTask({ title: '归档', archivedAt: at, ...reviewSummary() });
    fake.companionState.surface = 'live_tasks';
    await mount(fake);
    expect(screen.getByText('一')).toBeInTheDocument();
    expect(screen.getByText('二')).toBeInTheDocument();
    expect(screen.getByText('读取页面')).toBeInTheDocument();
    expect(screen.getByText('等待确认')).toBeInTheDocument();
    expect(screen.queryByText('常驻对话')).not.toBeInTheDocument();
    expect(screen.queryByText('归档')).not.toBeInTheDocument();
    expect(screen.queryByText('已完成')).not.toBeInTheDocument();
    expect(document.querySelector('.island-pulse-dot')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '一：读取页面' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
    await emitCompanionState(fake, { surface: 'live_tasks' });
    await userEvent.click(screen.getByRole('button', { name: '二：等待确认' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
  });

  test('idle island never moves the fixed canvas from pointer drags', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.bounds = { x: 400, y: 300, width: 124, height: 124 };
    await mount(fake);
    const island = screen.getByRole('button', { name: 'Wick 灵动岛' });
    fireEvent.pointerDown(island, { button: 0, pointerId: 1, screenX: 450, screenY: 350 });
    fireEvent.pointerMove(island, { pointerId: 1, screenX: 480, screenY: 370 });
    fireEvent.pointerUp(island, { button: 0, pointerId: 1, screenX: 480, screenY: 370 });
    expect(fake.companionState.bounds).toEqual({ x: 400, y: 300, width: 124, height: 124 });
  });

  test('already reviewed browser outcome does not present a confirmation action', async () => {
    const fake = new FakeWickBridge();
    const summary = reviewSummary();
    fake.seedTask({ title: '已复核任务', ...summary, browserOutcomeReviewedRunId: summary.latestRun.id });
    fake.companionState.surface = 'approval';
    fake.companionState.surface = 'approval';
    await mount(fake);
    expect(screen.queryByRole('button', { name: '确认结果' })).not.toBeInTheDocument();
  });

  test('eye tracking responds to pointer and honors reduced motion', async () => {
    const view = render(<WallaBuddySvg mood="idle" reduceMotion={false} />);
    fireEvent.mouseMove(window, { clientX: 90, clientY: 100 });
    expect(screen.getByTestId('buddy-pupil-0').getAttribute('transform')).not.toBe('translate(0 0)');
    view.rerender(<WallaBuddySvg mood="idle" reduceMotion />);
    expect(screen.getByTestId('buddy-pupil-0')).toHaveAttribute('transform', 'translate(0 0)');
    fireEvent.mouseMove(window, { clientX: 200, clientY: 200 });
    expect(screen.getByTestId('buddy-pupil-0')).toHaveAttribute('transform', 'translate(0 0)');
  });

  test('command focuses on summon, closes on escape and preserves drafts', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    input.blur(); act(() => fake.emitCompanionEvent({ kind: 'summon' }));
    expect(input).toHaveFocus();
    await userEvent.type(input, '查一下百度首页');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue('查一下百度首页');
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    const reopenedInput = screen.getByTestId('companion-command-input');
    await userEvent.clear(reopenedInput);
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
  });

  test('command bar switches model and thinking level in place, Esc closes picker before collapsing', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    fake.agentState.catalog = [{ id: 'example', name: '示例供应商', configured: true, authTypes: ['api_key'], models: [
      { id: 'sample', name: '示例模型', thinkingLevels: ['medium', 'high'], supportsImage: false },
      { id: 'vision', name: '视觉模型', thinkingLevels: ['medium', 'high'], supportsImage: true },
    ] }];
    const task = fake.seedTask({ title: '追问目标' });
    fake.companionState.commandTaskId = task.id;
    await mount(fake);

    await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
    const list = await screen.findByRole('listbox', { name: '示例供应商 的模型' });
    await userEvent.click(within(list).getByRole('option', { name: /视觉模型/ }));
    await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({
      taskId: task.id,
      provider: 'example',
      model: 'vision',
    }));
    await userEvent.click(await screen.findByRole('button', { name: '高' }));
    await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({
      taskId: task.id,
      provider: 'example',
      model: 'vision',
      thinkingLevel: 'high',
    }));

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '示例供应商 的模型' })).not.toBeInTheDocument());
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
  });

  test('Esc 在内层 Radix 弹层先卸载时仍不收起小窗', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    await mount(fake);
    const proxy = document.createElement('div');
    proxy.setAttribute('data-radix-popper-content-wrapper', '');
    document.body.append(proxy);
    // 模拟 Radix 在 document 捕获阶段就完成关闭：到冒泡时弹层已不在 DOM。
    const removeProxy = () => proxy.remove();
    window.addEventListener('keydown', removeProxy, true);
    try {
      fireEvent.keyDown(screen.getByTestId('companion-command-input'), { key: 'Escape' });
    } finally {
      window.removeEventListener('keydown', removeProxy, true);
      proxy.remove();
    }
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
  });

  test('Home 消息走 sendHomeMessage，空白输入不发送', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    const home = fake.workspace.home!;
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '   {Enter}');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    await userEvent.clear(input);
    await userEvent.type(input, '查看首页{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendHomeMessage')[0]?.[0] as { text: string; requestId: string };
    expect(sent.text).toBe('查看首页');
    expect(sent.requestId).toMatch(/^[\da-f-]{36}$/);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('setAppPreferences')).toHaveLength(0);
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    expect(home.id).toBeTruthy();
  });

  test('Home busy failure preserves draft and unrelated running task does not hijack Home 409', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    const home = fake.seedHome({ status: 'running' });
    fake.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: 'busy' });
    const view = await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留草稿{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('专属对话正在执行，请稍后再试。');
    expect(input).toHaveValue('保留草稿');
    expect(screen.getByRole('button', { name: '发送' })).toBeInTheDocument();
    expect(home.id).toBeTruthy();
    view.unmount();

    const fakeBg = new FakeWickBridge(); fakeBg.companionState.surface = 'input'; fakeBg.companionState.drawerOpen = true; configured(fakeBg);
    fakeBg.seedTask({ status: 'running' });
    fakeBg.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: '请先选择默认 Agent 模型。' });
    await mount(fakeBg);
    await userEvent.type(screen.getByTestId('companion-command-input'), '不被后台误归因{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('请先选择默认 Agent 模型。');
    expect(screen.getByRole('button', { name: '去认证模型' })).toBeInTheDocument();
  });

  test('unconfigured provider failure links to settings without clearing draft', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true;
    fake.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: '请先选择默认 Agent 模型。' });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留这一条{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('请先选择默认 Agent 模型。');
    expect(input).toHaveValue('保留这一条');
    await userEvent.click(screen.getByRole('button', { name: '去认证模型' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'settings', settingsSection: 'model-usage' }]);
  });

  test('无模型的语音草稿只显示认证卡，不自动打开工作台且可立即收起', async () => {
    const fake = new FakeWickBridge();
    await mount(fake);
    await act(async () => {
      fake.emitVoiceDraft({
        draftId: 'voice-no-model',
        text: '保留这句语音',
        target: { kind: 'home' },
        reason: 'send_failed',
        error: '尚未配置可用模型。语音内容已保留，请先配置模型后再发送。',
      });
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('未配置可用模型');
    expect(screen.getByRole('button', { name: '去认证模型' })).toBeInTheDocument();
    expect(screen.queryByTestId('companion-command-input')).not.toBeInTheDocument();
    const shell = screen.getByTestId('island-shell');
    expect(shell).toHaveAttribute('data-island-surface', 'voice_listening');
    expect(shell).toHaveStyle({ paddingTop: 'max(8px, var(--island-safe-top))' });
    expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '关闭认证提示' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('认证状态同步到灵动岛，模型可用后自动清理旧提示', async () => {
    const fake = new FakeWickBridge();
    await mount(fake);
    await act(async () => {
      fake.emitVoiceDraft({
        draftId: 'voice-auth-live',
        text: '需要认证',
        target: { kind: 'home' },
        reason: 'send_failed',
        error: '尚未配置可用模型。语音内容已保留，请先配置模型后再发送。',
      });
    });
    await userEvent.click(screen.getByRole('button', { name: '去认证模型' }));
    expect(screen.getByText('已打开模型设置，请完成认证')).toBeInTheDocument();
    await act(async () => {
      fake.setAgentState({ auth: { state: 'running', message: '等待浏览器认证' } as never });
      fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
    });
    expect(await screen.findByText('等待浏览器认证')).toBeInTheDocument();
    await act(async () => {
      fake.setAgentState({ available: true, auth: { state: 'succeeded', message: '认证完成' } as never });
      fake.emitCompanionEvent({ kind: 'sync', scope: 'agent' });
    });
    await waitFor(() => expect(screen.queryByText('等待浏览器认证')).not.toBeInTheDocument());
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
  });

  test('未配置模型时发送按钮保持 secondary 而非 Primary', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true;
    await mount(fake);
    const send = screen.getByRole('button', { name: '发送' });
    expect(send.className).toContain('is-secondary');
  });

  test('other 409 errors do not claim a task is running', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    fake.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: '最多保留 100 项任务。' });
    await mount(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '保留草稿{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('最多保留 100 项任务。');
  });

  test('bubble accepts a plan and opens or collapses with exact task identity', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const planId = crypto.randomUUID(); const sessionId = crypto.randomUUID();
    const task = fake.seedTask({ title: '审核方案', pending: [{ sessionId, agentName: 'Wick', request: null,
      plan: { planId, revision: 2, change: 'minor', summary: '方案摘要', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);
    await userEvent.click(screen.getByRole('button', { name: '接受方案' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: task.id, sessionId, planId, revision: 2, accepted: true }]));
    await userEvent.click(screen.getByRole('button', { name: '收起' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
  });

  test('bubble 依据 input/plan 状态动态定高，填写中的回答受草稿保护', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    fake.seedTask({ title: '补充信息', pending: [{ sessionId, agentName: 'Wick', plan: null,
      request: { kind: 'input', requestId, prompt: '请补充', options: [] } }] });
    await mount(fake);
    // 只有真实填写过的回答才算草稿；待办存在本身不再冒充 draft-dirty。
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
    await userEvent.type(screen.getByLabelText('快速回复'), '半截回答');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    expect(await screen.findByText('再按一次 Esc 放弃草稿并收起')).toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('快速回复'));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('QuickLook 切换到审批卡时，只有填写中的答案才算 draft-dirty', async () => {
    const fake = new FakeWickBridge();
    const preview = fake.seedTask({ title: '预览任务', status: 'succeeded', action: '预览摘要' });
    const approvalSession = crypto.randomUUID();
    fake.seedTask({
      title: '审批任务',
      pending: [{
        sessionId: approvalSession,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '请补充', options: [] },
      }],
    });
    fake.companionState.surface = 'input';
    fake.companionState.drawerOpen = true;
    fake.companionState.previewTaskId = preview.id;

    await mount(fake);
    await userEvent.type(screen.getByLabelText('继续微调'), '保留草稿');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]);

    await emitCompanionState(fake, { surface: 'approval', drawerOpen: false });
    expect(await screen.findByTestId('island-approval-card')).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
    await userEvent.type(screen.getByLabelText('快速回复'), '审批中草稿');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
  });

  test('bubble responds to input and verifies browser result', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ title: '补充信息', pending: [{ sessionId, agentName: 'Wick', plan: null,
      request: { kind: 'input', requestId, prompt: '请补充', options: [] } }], ...reviewSummary() });
    await mount(fake);
    await userEvent.type(screen.getByLabelText('快速回复'), '补充内容');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { text: '补充内容' } }]));
    const confirm = await screen.findByRole('button', { name: '确认结果' });
    await userEvent.click(confirm);
    await waitFor(() => expect(fake.recordCalls('reviewBrowserOutcome').at(-1)).toEqual([{ taskId: task.id, runId: task.latestRun!.id }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认结果' })).not.toBeInTheDocument());
    const reviewed = (await fake.getTask({ taskId: task.id })).task;
    expect(reviewed.browserOutcomeUncertain).toBe(true);
    expect(reviewed.browserOutcomeReviewedRunId).toBe(reviewed.latestRun?.id);
  });

  test('Shift+Enter 插入换行且 Esc 立即收回抽屉', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '第一行{Shift>}{Enter}{/Shift}第二行');
    input.focus();
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    expect(input).toHaveValue('第一行\n第二行');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
  });

  test('retry after a rejected send reuses task and request identity', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    fake.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: '忙碌' });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '稍后重试{Enter}');
    await screen.findByRole('alert');
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    const [first, second] = fake.recordCalls('sendHomeMessage');
    expect(second?.[0]).toMatchObject({ text: first?.[0] && (first[0] as { text: string }).text });
  });

  test('closing and reopening a failed draft keeps its existing request identity', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    fake.setNextCallError('sendHomeMessage', { code: 'WICK_409', message: '忙碌' });
    await mount(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '恢复草稿{Enter}');
    await screen.findByRole('alert');
    screen.getByTestId('companion-command-input').focus();
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    await fake.setCompanionDraftDirty({ dirty: false });
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    const input = screen.getByTestId('companion-command-input');
    expect(input).toHaveValue('恢复草稿');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
  });

  test('收起后恢复草稿脏标记', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true; configured(fake);
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留草稿');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    await fake.setCompanionDraftDirty({ dirty: false });
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
  });

  test('choice and structured questions return the actual selected answers', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', plan: null,
      request: { kind: 'choice', requestId, prompt: '选一个', options: [{ id: 'one', label: '选项一' }, { id: 'two', label: '选项二' }] } }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选项二' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { optionId: 'two' } }]));
  });

  test('structured input requires answers and sends question identities', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', plan: null,
      request: { kind: 'questions', requestId, prompt: '请回答', options: [], questions: [
        { id: 'q1', prompt: '选择', required: true, options: [{ id: 'a', label: '甲' }, { id: 'b', label: '乙' }] },
        { id: 'q2', prompt: '说明', required: true, options: [] },
      ] } }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    expect(fake.recordCalls('respondToTaskRequest')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '乙' }));
    await userEvent.type(screen.getByLabelText('说明'), '原因');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId,
      answer: { answers: [{ questionId: 'q1', optionId: 'b' }, { questionId: 'q2', text: '原因' }] } }]));
  });

  test('请缨自动弹出在 12 秒无悬停后轻收为顶边计数，悬停与菜单暂停计时', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '材料对比', status: 'succeeded', action: '发现分歧' });
    const offer = fake.seedOffer({
      taskId: task.id,
      title: '起草澄清',
      reason: '两份材料仍有分歧',
      preview: '给出一句话澄清',
    });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await mount(fake);
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'offer');
    expect(screen.getByTestId('island-offer-card')).toBeInTheDocument();

    // `shouldAdvanceTime` adds real elapsed time on top of the fake clock; keep a margin below
    // the 12s boundary so a slow render cannot make the timer fire early. The exact 12s collapse
    // is asserted below after the menu closes.
    await act(async () => { await vi.advanceTimersByTimeAsync(11_000); });
    expect(fake.recordCalls('collapseCompanionOffer')).toHaveLength(0);

    const card = screen.getByTestId('island-offer-card');
    fireEvent.pointerEnter(card);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(fake.recordCalls('collapseCompanionOffer')).toHaveLength(0);

    fireEvent.pointerLeave(card);
    fireEvent.click(screen.getByTestId('island-offer-more-trigger'));
    expect(await screen.findByRole('menu', { name: '提醒操作' })).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(fake.recordCalls('collapseCompanionOffer')).toHaveLength(0);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu', { name: '提醒操作' })).not.toBeInTheDocument());
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    await waitFor(() => expect(fake.recordCalls('collapseCompanionOffer').at(-1)).toEqual([{ offerId: offer.id }]));
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'idle'));

    // 轻收不是拒绝：条目仍在活动队列里，也没有任何静音写入，顶边计数继续可见。
    expect(useAppStore.getState().proactivity?.activeOffers).toHaveLength(1);
    expect(useAppStore.getState().companionState?.projection.groupedQueue.offers).toHaveLength(1);
    expect(fake.recordCalls('proactivityRespondOffer')).toHaveLength(0);
    const badge = screen.getByTestId('island-overflow-badge');
    expect(badge).toHaveTextContent('+1');
    await userEvent.click(badge);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
  });

  test('同一任务的未读交付与请缨合并成单张复合卡，并只清除该条交付的已读', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '材料对比', status: 'succeeded', action: '发现分歧' });
    fake.companionState.unreadTaskIds = [task.id];
    fake.seedOffer({
      taskId: task.id,
      title: '起草澄清',
      reason: '两份材料仍有分歧',
      preview: '给出一句话澄清',
      actions: [{ id: 'draft', label: '起草', kind: 'dispatch_task', taskId: task.id, prompt: '起草一句澄清' }],
    });
    fake.refreshIslandSurface();
    await mount(fake);

    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'delivery');
    expect(screen.getAllByTestId('island-delivery-card')).toHaveLength(1);
    expect(screen.queryByTestId('island-offer-card')).not.toBeInTheDocument();
    const merged = screen.getByTestId('island-delivery-merged-offer');
    expect(merged).toHaveTextContent('起草澄清');
    expect(merged).toHaveTextContent('两份材料仍有分歧');
    expect(screen.getAllByText('材料对比')).toHaveLength(1);

    await userEvent.click(within(merged).getByRole('button', { name: '起草' }));
    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      { offerId: expect.any(String), action: { kind: 'accept', actionId: 'draft' } },
    ]));
    await waitFor(() => expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([
      { view: 'workbench', taskId: task.id },
    ]));
    await waitFor(() => expect(screen.queryByTestId('island-delivery-merged-offer')).not.toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('ackCompanionDelivery').at(-1)).toEqual([{ taskId: task.id }]));
  });

  test('desktop-control 等更高优先级表面不会渲染请缨卡，但计数仍保留在投影里', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '材料对比', status: 'succeeded' });
    fake.seedOffer({ taskId: task.id, title: '起草澄清', reason: '两份材料仍有分歧' });
    fake.companionState.desktopControl = {
      taskId: task.id, targetApp: 'Keynote', actionSummary: '点击「导出」', stopShortcutLabel: '⌥Esc',
    };
    fake.refreshIslandSurface();
    await mount(fake);
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'desktop_control');
    expect(screen.queryByTestId('island-offer-card')).not.toBeInTheDocument();
    expect(fake.companionState.projection.pendingCount).toBe(1);
  });

  test('OS reduced motion is attached to the island and empty delivery omits invalid follow-up CTA', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.reduceMotion = true;
    fake.companionState.surface = 'delivery';
    await mount(fake);
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-reduce-motion', 'true');
    expect(screen.queryByRole('button', { name: '继续追问' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在工作台展开' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });


  test('delivery island shows the recent assistant reply and collapse returns to idle', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '最近任务', status: 'succeeded' });
    fake.companionState.unreadTaskIds = [task.id];
    fake.companionState.surface = 'delivery';
    const detail = await fake.getTask({ taskId: task.id });
    detail.messages.push({ id: crypto.randomUUID(), role: 'assistant', text: '已经完成。', at, senderAgentId: null,
      runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    await waitFor(() => expect(useAppStore.getState().taskDetails[task.id]?.messages).toHaveLength(1));
    expect(await screen.findByText('已经完成。')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '收起' }));
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);
  });

  test('bubble follow-up binds command to existing task and sends without createTask', async () => {
    const fake = new FakeWickBridge(); configured(fake);
    fake.companionState.surface = 'delivery';
    const task = fake.seedTask({ title: '现有分析任务', status: 'succeeded' });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '继续追问' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', taskId: task.id, focus: true }]);
    const input = await screen.findByTestId('companion-command-input');
    await userEvent.type(input, '再补充两点{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '再补充两点' });
  });

  test('bubble supports multi-pending switcher, reject/decline and required question warning', async () => {
    const fake = new FakeWickBridge(); fake.companionState.surface = 'approval';
    const s1 = crypto.randomUUID(); const r1 = crypto.randomUUID();
    const s2 = crypto.randomUUID(); const p2 = crypto.randomUUID();
    const t1 = fake.seedTask({ title: '确认操作', updatedAt: '2026-01-01T00:00:00.000Z', pending: [{ sessionId: s1, agentName: 'Wick', plan: null,
      request: { kind: 'confirmation', requestId: r1, prompt: '是否提交？', options: [] } }] });
    const t2 = fake.seedTask({ title: '确认方案', updatedAt: '2026-01-01T00:01:00.000Z', pending: [{ sessionId: s2, agentName: 'Wick', request: null,
      plan: { planId: p2, revision: 1, change: 'minor', summary: '计划二', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } }] });
    await mount(fake);
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '拒绝' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: t1.id, sessionId: s1, requestId: r1, answer: { confirmed: false } }]));
    await userEvent.click(screen.getByRole('button', { name: '暂不采用' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: t2.id, sessionId: s2, planId: p2, revision: 1, accepted: false }]));
  });

  test('handoff sends explicit taskId and preserves CommandBar draft until openMainWindow succeeds', async () => {
    const fake = new FakeWickBridge(); configured(fake);
    const taskB = fake.seedTask({ title: '任务 B', status: 'succeeded' });
    fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true;
    fake.companionState.commandTaskId = taskB.id;
    fake.setNextCallError('openMainWindow', { code: 'WICK_500', message: '主窗打开失败' });
    await mount(fake);

    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, 'B 专属草稿');
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('主窗打开失败');
    expect(input).toHaveValue('B 专属草稿');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]);

    vi.useFakeTimers({ shouldAdvanceTime: true });
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(2));
    expect(input).toHaveValue('B 专属草稿');
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    vi.useRealTimers();
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(3));
    const handoffId = (fake.recordCalls('openMainWindow').at(-1)?.[0] as { handoff?: { handoffId?: string } }).handoff?.handoffId;
    expect(handoffId).toBeTruthy();
    if (!handoffId) throw new Error('missing handoffId');
    expect(input).toHaveValue('B 专属草稿');
    act(() => { fake.emitCompanionEvent({ kind: 'handoff-ack', handoffId }); });
    await waitFor(() => expect(input).toHaveValue(''));
    expect(fake.recordCalls('openMainWindow').at(-1)?.[0]).toEqual({
      view: 'workbench',
      taskId: taskB.id,
      handoff: { text: 'B 专属草稿', taskId: taskB.id, handoffId },
    });
  });

  test('CommandBar calls interveneTask for paused tasks and sendTaskMessage otherwise', async () => {
    const fake = new FakeWickBridge(); configured(fake);
    const pausedTask = fake.seedTask({ title: '已暂停任务', status: 'paused', paused: true });
    const runningTask = fake.seedTask({ title: '执行中任务', status: 'running' });
    fake.companionState.surface = 'input'; fake.companionState.drawerOpen = true;
    fake.companionState.commandTaskId = pausedTask.id;
    await mount(fake);

    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '继续执行这一步{Enter}');
    await waitFor(() => expect(fake.recordCalls('interveneTask')).toHaveLength(1));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(fake.recordCalls('interveneTask')[0]?.[0]).toMatchObject({ taskId: pausedTask.id, text: '继续执行这一步' });

    await act(async () => {
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: runningTask.id, focus: true });
    });
    const nextInput = await screen.findByTestId('companion-command-input');
    await userEvent.type(nextInput, '补发消息{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('interveneTask')).toHaveLength(1);
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: runningTask.id, text: '补发消息' });
  });

  test('GlanceBubble isolates input and structured question drafts across requestIds', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.surface = 'approval';
    const s1 = crypto.randomUUID(); const r1 = crypto.randomUUID();
    const s2 = crypto.randomUUID(); const r2 = crypto.randomUUID();
    const s3 = crypto.randomUUID(); const r3 = crypto.randomUUID();
    const s4 = crypto.randomUUID(); const r4 = crypto.randomUUID();

    fake.seedTask({
      title: '输入待办一', updatedAt: '2026-01-01T00:00:00.000Z',
      pending: [{ sessionId: s1, agentName: 'Wick', plan: null, request: { kind: 'input', requestId: r1, prompt: '输入一', options: [] } }],
    });
    const t2 = fake.seedTask({
      title: '输入待办二', updatedAt: '2026-01-01T00:01:00.000Z',
      pending: [{ sessionId: s2, agentName: 'Wick', plan: null, request: { kind: 'input', requestId: r2, prompt: '输入二', options: [] } }],
    });
    fake.seedTask({
      title: '问卷待办一', updatedAt: '2026-01-01T00:02:00.000Z',
      pending: [{
        sessionId: s3, agentName: 'Wick', plan: null,
        request: {
          kind: 'questions', requestId: r3, prompt: '问题一', options: [],
          questions: [{ id: 'env', prompt: '目标环境一', required: true, options: [{ id: 'prod', label: '生产环境' }, { id: 'staging', label: '预发环境' }] }],
        },
      }],
    });
    fake.seedTask({
      title: '问卷待办二', updatedAt: '2026-01-01T00:03:00.000Z',
      pending: [{
        sessionId: s4, agentName: 'Wick', plan: null,
        request: {
          kind: 'questions', requestId: r4, prompt: '问题二', options: [],
          questions: [{ id: 'env', prompt: '目标环境二', required: true, options: [{ id: 'prod', label: '生产环境' }, { id: 'staging', label: '预发环境' }] }],
        },
      }],
    });

    await mount(fake);
    expect(screen.getByText('1 / 4')).toBeInTheDocument();

    // Item 1 (input): type draft, advance to Item 2 (input) -> must NOT inherit Item 1's text
    await userEvent.type(screen.getByLabelText('快速回复'), '第一项草稿');
    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByText('2 / 4')).toBeInTheDocument();
    expect(screen.getByLabelText('快速回复')).toHaveValue('');
    expect(screen.getByRole('button', { name: '回复' })).toBeDisabled();

    // Advance to Item 3 (questions): pick '生产环境' for question id='env', advance to Item 4 (same question id='env')
    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByText('3 / 4')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '生产环境' }));
    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByText('4 / 4')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '生产环境' })).toHaveAttribute('aria-pressed', 'false');

    // Submitting Item 4 without answering must trigger validation rather than submitting Item 3's answer
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    expect(await screen.findByText('请先完成必填问题。')).toBeInTheDocument();
    expect(fake.recordCalls('respondToTaskRequest')).toHaveLength(0);

    // Go back to Item 2 and verify submitting Item 2 works cleanly
    await userEvent.click(screen.getByRole('button', { name: '上一条待处理' }));
    await userEvent.click(screen.getByRole('button', { name: '上一条待处理' }));
    expect(screen.getByText('2 / 4')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('快速回复'), '第二项正文');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([
      { taskId: t2.id, sessionId: s2, requestId: r2, answer: { text: '第二项正文' } },
    ]));
  });

  test('伴侣在首次初始化失败时显示重试提示，点击重试恢复全部状态', async () => {
    const fake = new FakeWickBridge();
    fake.setNextCallError('getAgentState', { code: 'WICK_500', message: '伴侣初始化失败' });
    await mount(fake);

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('伴侣初始化失败');
    await userEvent.click(screen.getByRole('button', { name: '重试' }));
    await waitFor(() => expect(useAppStore.getState().agentState).not.toBeNull());
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });

  test('GlanceBubble 查看并收起单条交付时仅清除当前任务的未读标记', async () => {
    const fake = new FakeWickBridge();
    const older = fake.seedTask({ title: '较早交付', status: 'succeeded', updatedAt: '2026-01-01T00:00:00.000Z' });
    const newer = fake.seedTask({ title: '最新交付', status: 'succeeded', updatedAt: '2026-01-01T00:01:00.000Z' });
    fake.companionState.unreadTaskIds = [older.id, newer.id];
    fake.companionState.surface = 'delivery';
    await mount(fake);

    expect(await screen.findByText('最新交付')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '收起' }));

    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'dismiss_delivery', clearUnreadTaskIds: [newer.id] },
    ]);
    expect(fake.companionState.unreadTaskIds).toEqual([older.id]);
  });

});

describe('Wick dynamic island shell', () => {
  test('notch form exposes hardware-safe geometry, reverse ears, and expanded safe top', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.displayGeometry = {
      form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 28, canvasWidth: 720, canvasHeight: 560,
    };
    fake.companionState.surface = 'live_tasks';
    fake.seedTask({ title: '处理中', status: 'running', action: '读取页面' });
    await mount(fake);

    const root = screen.getByTestId('companion-root');
    expect(root).toHaveAttribute('data-display-form', 'notch');
    expect(root.style.getPropertyValue('--island-notch-width')).toBe('188px');
    expect(root.style.getPropertyValue('--island-notch-height')).toBe('38px');
    expect(root.style.getPropertyValue('--island-safe-top')).toBe('38px');
    expect(screen.getAllByTestId('island-ear')).toHaveLength(2);
    expect(screen.getByTestId('island-shell').className).toContain('has-ears');

    const safeZone = screen.getByTestId('island-notch-safe-zone');
    expect(safeZone.style.width).toBe('var(--island-notch-width)');
    expect(safeZone.style.pointerEvents).toBe('none');
    expect(safeZone).toBeEmptyDOMElement();
    expect(safeZone.querySelector('button, a, input, select, textarea, [tabindex]')).toBeNull();

    for (const surface of ['hover_peek', 'input', 'approval', 'delivery', 'drop_zone'] as const) {
      await emitCompanionState(fake, { surface });
      expect(screen.getByTestId('island-shell').style.paddingTop).toBe('max(8px, var(--island-safe-top))');
    }
  });

  test('pill form uses a compact idle capsule, hides the notch spacer, and keeps wings side by side', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.displayGeometry = {
      form: 'pill', displayId: 2, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560,
    };
    fake.seedTask({ title: '后台任务', status: 'running' });
    await mount(fake);

    const root = screen.getByTestId('companion-root');
    const idleShell = screen.getByTestId('island-shell');
    expect(root).toHaveAttribute('data-display-form', 'pill');
    expect(idleShell.className).toContain('island-form-pill');
    expect(screen.getByText('Wick')).toBeInTheDocument();
    expect(screen.queryByTestId('island-ear')).not.toBeInTheDocument();
    expect(screen.queryByTestId('island-notch-safe-zone')).not.toBeInTheDocument();

    await emitCompanionState(fake, { surface: 'live_tasks' });
    const safeZone = screen.getByTestId('island-notch-safe-zone');
    expect(safeZone).not.toBeVisible();
    expect(safeZone.style.pointerEvents).toBe('none');
    expect(screen.getByLabelText('后台任务实况').className).toContain('island-wings-grid');
    expect(screen.queryByTestId('island-ear')).not.toBeInTheDocument();
  });

  test('hover peek ignores a quick sweep, opens after a stable hover without focus, and dispatches all four actions', async () => {
    const fake = new FakeWickBridge();
    await mount(fake);
    const idle = screen.getByRole('button', { name: 'Wick 灵动岛' });

    fireEvent.pointerMove(idle);
    await new Promise(resolve => setTimeout(resolve, 80));
    fireEvent.pointerLeave(idle);
    await new Promise(resolve => setTimeout(resolve, 210));
    expect(fake.recordCalls('setCompanionHover')).toHaveLength(0);
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'idle');

    fireEvent.pointerMove(idle);
    await waitFor(() => expect(fake.recordCalls('setCompanionHover').at(-1)).toEqual([{ hovering: true }]), { timeout: 600 });
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'hover_peek'));
    expect(document.activeElement).toBe(document.body);
    // 移出 hover_peek 后必须真正向主进程发 hovering:false 并回到 idle，不得永久卡在顶部。
    fireEvent.pointerLeave(screen.getByTestId('companion-root'));
    await waitFor(() => expect(fake.recordCalls('setCompanionHover').at(-1)).toEqual([{ hovering: false }]), { timeout: 600 });
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'idle'));

    // 重新悬停并点击四个快捷入口。
    fireEvent.pointerMove(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'hover_peek'), { timeout: 600 });

    await userEvent.click(screen.getByRole('button', { name: '文字输入' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);
    await emitCompanionState(fake, { surface: 'hover_peek' });
    await userEvent.click(screen.getByRole('button', { name: '任务概览' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
    await emitCompanionState(fake, { surface: 'hover_peek' });
    await userEvent.click(screen.getByRole('button', { name: '打开工作台' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench' }]);
    await emitCompanionState(fake, { surface: 'hover_peek' });
    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);
  });

  test('image-only drop stages every image and opens the chat drawer', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.surface = 'drop_zone';
    await mount(fake);
    fireEvent.dragOver(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([imageFile('one.png'), imageFile('two.webp', 'image/webp')]),
    });
    fireEvent.drop(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([imageFile('one.png'), imageFile('two.webp', 'image/webp')]),
    });

    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(2));
    expect(fake.recordCalls('stageImageAttachment').map(call => call[0])).toEqual([
      expect.objectContaining({ source: 'drop', label: 'one.png', mimeType: 'image/png' }),
      expect.objectContaining({ source: 'drop', label: 'two.webp', mimeType: 'image/webp' }),
    ]);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);
    await waitFor(() => expect(useAppStore.getState().screenContexts.companion?.stagedImages).toHaveLength(2));
  });

  test('non-image and mixed drops keep images and attach local files as read-only Context', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.surface = 'drop_zone';
    await mount(fake);
    fireEvent.drop(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([localFile('notes.txt', 'text/plain', '/tmp/notes.txt')]),
    });

    const notices = await screen.findAllByText(/已附带只读本地文件/);
    expect(notices[0]).toHaveTextContent('notes.txt');
    expect(fake.recordCalls('stageImageAttachment')).toHaveLength(0);
    expect(fake.recordCalls('stageFileContext')).toHaveLength(1);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);

    await emitCompanionState(fake, { surface: 'drop_zone' });
    fireEvent.drop(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([
        imageFile('mixed.png'),
        localFile('report.pdf', 'application/pdf', '/tmp/report.pdf'),
      ]),
    });
    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(1));
    const mixedNotices = await screen.findAllByText(/已暂存 1 张图片/);
    expect(mixedNotices[0]).toHaveTextContent('report.pdf');
    expect(fake.recordCalls('stageFileContext')).toHaveLength(2);
  });

  test('pointer hit testing toggles passthrough for the visible shell and mounted Radix layers', async () => {
    const fake = new FakeWickBridge();
    await mount(fake);
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: true }]));

    const shell = screen.getByTestId('island-shell');
    fireEvent.pointerMove(shell);
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: false }]));
    fireEvent.pointerLeave(shell);
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: true }]));

    const overlay = document.createElement('div');
    overlay.setAttribute('data-radix-popper-content-wrapper', '');
    document.body.append(overlay);
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: false }]));
    overlay.remove();
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: true }]));
  });

  test('hotkey summon while the pointer is outside the island restores passthrough for the transparent canvas', async () => {
    const fake = new FakeWickBridge();
    configured(fake);
    await mount(fake);
    await waitFor(() => expect(fake.recordCalls('setCompanionMousePassthrough').at(-1)).toEqual([{ ignore: true }]));
    const before = fake.recordCalls('setCompanionMousePassthrough').length;

    await act(async () => { fake.emitCompanionEvent({ kind: 'summon' }); });
    await emitCompanionState(fake, { surface: 'input', drawerOpen: true });

    // The host flipped passthrough off for the summoned card; the renderer must re-send ignore:true, not trust its cache.
    await waitFor(() => {
      const calls = fake.recordCalls('setCompanionMousePassthrough');
      expect(calls.length).toBeGreaterThan(before);
      expect(calls.at(-1)).toEqual([{ ignore: true }]);
    });
  });

  test('voice surface mounts live controls while desktop control shows the emergency banner and stealth stays inert', async () => {
    const fake = new FakeWickBridge();
    fake.companionState.surface = 'voice_listening';
    await mount(fake);
    expect(screen.getByLabelText('聆听中')).toBeInTheDocument();
    expect(screen.getByLabelText('取消语音')).toBeInTheDocument();
    expect(screen.queryByLabelText('语音聆听预留')).not.toBeInTheDocument();

    await emitCompanionState(fake, {
      surface: 'desktop_control',
      desktopControl: { taskId: 't-desktop', targetApp: 'Keynote', actionSummary: '点击「导出」', stopShortcutLabel: '⌥Esc' },
    });
    expect(screen.getByLabelText('桌面操控')).toHaveTextContent('Keynote');
    expect(screen.getByLabelText('桌面操控')).toHaveTextContent('点击「导出」');
    expect(screen.getByRole('button', { name: '急停 ⌥Esc' })).toBeInTheDocument();
    expect(screen.getByTestId('island-notch-safe-zone')).toBeEmptyDOMElement();

    await act(async () => {
      screen.getByRole('button', { name: '急停 ⌥Esc' }).click();
    });
    expect(fake.stopDesktopControlCalls).toBe(1);
    expect(fake.companionState.desktopControl).toBeNull();

    await emitCompanionState(fake, { surface: 'stealth' });
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'stealth');
    expect(screen.queryByTestId('island-shell')).not.toBeInTheDocument();
  });

  test('bridge state machine mirrors host arbitration for approval Esc, stealth wake, and preview reset', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const pendingTask = fake.seedTask({
      title: '需要方案确认',
      status: 'waiting',
      pending: [{
        sessionId,
        agentName: 'Wick',
        request: null,
        plan: { planId: crypto.randomUUID(), revision: 1, change: 'minor', summary: '确认步骤', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' },
      }],
    });
    fake.companionState.surface = 'approval';
    await mount(fake);

    expect(await screen.findByTestId('island-approval-card')).toBeInTheDocument();
    await waitFor(() => expect(fake.draftDirty).toBe(false));

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'live_tasks'));
    expect(fake.draftDirty).toBe(false);

    await act(async () => {
      await fake.setCompanionStealth({ stealth: true });
    });
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'stealth');
    expect(screen.queryByTestId('island-shell')).not.toBeInTheDocument();

    await act(async () => {
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    });
    expect(fake.companionState.stealth).toBe(false);
    expect(screen.getByTestId('companion-root')).toHaveAttribute('data-surface', 'input');
    expect(screen.getByTestId('companion-command-input')).toBeInTheDocument();

    await act(async () => {
      await fake.setCompanionSurface({ action: 'open_preview', taskId: pendingTask.id, focus: true });
    });
    expect(screen.getByTestId('island-quicklook')).toBeInTheDocument();

    await act(async () => {
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true });
    });
    expect(fake.companionState.previewTaskId).toBeNull();
    expect(screen.queryByTestId('island-quicklook')).not.toBeInTheDocument();
    expect(screen.getByLabelText('工作任务')).toBeInTheDocument();
  });
});
