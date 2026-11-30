import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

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
afterEach(() => { unsubscribe?.(); uninstall?.(); unsubscribe = undefined; uninstall = undefined; useAppStore.getState().resetForTest(); vi.unstubAllGlobals(); });
async function mount(fake: FakeGoalLeadBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  return render(<CompanionRoot />);
}
function configured(fake: FakeGoalLeadBridge) {
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
}
const at = '2026-01-01T00:00:00.000Z';

describe('WALLA companion', () => {
  test('常驻任务不会计入伴侣待办或显示在交付卡', async () => {
    const fake = new FakeGoalLeadBridge();
    const home = fake.seedTask({ title: '常驻对话', ...reviewSummary() });
    const work = fake.seedTask({ title: '工作成果', status: 'succeeded' });
    fake.companionState.homeTaskId = home.id;
    await mount(fake);
    expect(screen.queryByTestId('companion-pending-badge')).not.toBeInTheDocument();
    act(() => fake.emitCompanionEvent({ kind: 'state', state: { ...fake.companionState, mode: 'bubble' } }));
    expect(screen.getByText('工作成果')).toBeInTheDocument();
    expect(screen.queryByText('常驻对话')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '直接预览' }));
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'preview', taskId: work.id, focus: true }]);
    expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
  });

  test('桌面预览大图 Esc 仅关闭大图，草稿仍受保护', async () => {
    const fake = new FakeGoalLeadBridge();
    const task = fake.seedTask({ title: '截图任务', status: 'succeeded' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change', text: '截图', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished', outcome: 'completed', screenshots: ['image.png'], truncated: false } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('image.png', 'data:image/png;base64,iVBORw0KGgo=');
    fake.companionState.mode = 'preview'; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    await userEvent.type(screen.getByLabelText('继续微调'), '草稿');
    await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
    expect(screen.getByRole('dialog', { name: '截图预览' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
    expect(fake.companionState.mode).toBe('preview');
    await userEvent.keyboard('{Escape}');
    expect(fake.companionState.mode).toBe('preview');
    await userEvent.clear(screen.getByLabelText('继续微调'));
    await userEvent.click(screen.getByRole('button', { name: '预览截图' }));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
    expect(fake.companionState.mode).toBe('preview');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.companionState.mode).toBe('buddy'));
  });

  test('桌面预览有草稿时 Esc 保留窗口，清空后 Esc 收起', async () => {
    const fake = new FakeGoalLeadBridge();
    const task = fake.seedTask({ title: '预览任务', status: 'succeeded' });
    fake.companionState.mode = 'preview'; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    const input = screen.getByLabelText('继续微调');
    await userEvent.type(input, '草稿');
    await userEvent.keyboard('{Escape}');
    expect(fake.companionState.mode).toBe('preview');
    await userEvent.clear(input);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.companionState.mode).toBe('buddy'));
  });

  test('桌面预览追问同步草稿并可展开工作台', async () => {
    const fake = new FakeGoalLeadBridge();
    const task = fake.seedTask({ title: '交付报告', status: 'succeeded', action: '结果摘要' });
    fake.companionState.mode = 'preview'; fake.companionState.previewTaskId = task.id;
    await mount(fake);
    expect(await screen.findByText('结果摘要')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('继续微调'), '增加结论');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]);
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '增加结论' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'buddy', focus: false }]);
  });
  test('buddy is transparent, excludes archived pending items and opens appropriate mode', async () => {
    const fake = new FakeGoalLeadBridge();
    await mount(fake);
    expect(screen.getByTestId('companion-root')).toHaveStyle({ background: 'transparent' });
    expect(screen.getByTestId('walla-buddy-svg')).toBeInTheDocument();
    expect(screen.queryByTestId('companion-pending-badge')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'command', focus: true }]);
  });

  test('buddy counts pending active tasks, ignores archived tasks, and offers actions', async () => {
    const fake = new FakeGoalLeadBridge();
    fake.seedTask({ title: '一', updatedAt: at, ...reviewSummary() });
    fake.seedTask({ title: '二', updatedAt: at, ...reviewSummary() });
    fake.seedTask({ title: '归档', archivedAt: at, ...reviewSummary() });
    await mount(fake);
    expect(screen.getByTestId('companion-pending-badge')).toHaveTextContent('2');
    await userEvent.click(screen.getByRole('button', { name: '伴侣快捷操作' }));
    expect(fake.recordCalls('showCompanionMenu')).toHaveLength(1);
    fireEvent.contextMenu(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    expect(fake.recordCalls('showCompanionMenu')).toHaveLength(2);
    await userEvent.click(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'bubble', focus: false }]);
  });

  test('dragging buddy updates window bounds and suppresses accidental click expansion', async () => {
    const fake = new FakeGoalLeadBridge();
    fake.companionState.bounds = { x: 400, y: 300, width: 124, height: 124 };
    await mount(fake);
    const buddy = screen.getByRole('button', { name: 'WALLA 桌面伴侣' });
    fireEvent.pointerDown(buddy, { button: 0, pointerId: 1, screenX: 450, screenY: 350 });
    fireEvent.pointerMove(buddy, { pointerId: 1, screenX: 480, screenY: 370 });
    fireEvent.pointerUp(buddy, { button: 0, pointerId: 1, screenX: 480, screenY: 370 });
    fireEvent.click(buddy);
    expect(fake.recordCalls('moveCompanion').at(-1)).toEqual([{ x: 430, y: 320, commit: true }]);
    expect(fake.recordCalls('setCompanionMode')).toHaveLength(0);
    await userEvent.click(buddy);
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'command', focus: true }]);
  });

  test('already reviewed run does not display a pending badge', async () => {
    const fake = new FakeGoalLeadBridge();
    const summary = reviewSummary();
    fake.seedTask({ ...summary, browserOutcomeReviewedRunId: summary.latestRun.id });
    await mount(fake);
    expect(screen.queryByTestId('companion-pending-badge')).not.toBeInTheDocument();
  });

  test('eye tracking responds to pointer and honors reduced motion', async () => {
    const fake = new FakeGoalLeadBridge();
    await mount(fake);
    fireEvent.mouseMove(window, { clientX: 90, clientY: 100 });
    expect(screen.getByTestId('buddy-pupil-0').getAttribute('transform')).not.toBe('translate(0 0)');
    act(() => fake.emitCompanionEvent({ kind: 'state', state: { ...fake.companionState, reduceMotion: true } }));
    expect(screen.getByTestId('buddy-pupil-0')).toHaveAttribute('transform', 'translate(0 0)');
    fireEvent.mouseMove(window, { clientX: 200, clientY: 200 });
    expect(screen.getByTestId('buddy-pupil-0')).toHaveAttribute('transform', 'translate(0 0)');
  });

  test('command focuses on summon, protects drafts and respects escape', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    input.blur(); act(() => fake.emitCompanionEvent({ kind: 'summon', mode: 'command' }));
    expect(input).toHaveFocus();
    await userEvent.type(input, '查一下百度首页');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveValue('查一下百度首页');
    expect(fake.recordCalls('setCompanionMode')).toHaveLength(0);
    await userEvent.clear(input);
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
  });

  test('attaches a tab and submits a task, while whitespace does not submit', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '日常浏览器', connectedAt: 1,
      tabs: [{ tabId: 7, windowId: 1, title: '首页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '   {Enter}');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole('combobox', { name: '网页标签' }));
    await userEvent.click(await screen.findByRole('option', { name: '日常浏览器 · 首页' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.type(input, '查看首页{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    const create = fake.recordCalls('createTask')[0]?.[0] as { title: string; operationId: string };
    const sent = fake.recordCalls('sendTaskMessage')[0]?.[0] as { taskId: string; text: string; requestId: string; target: unknown };
    expect(create.title).toBe('查看首页'); expect(create.operationId).toMatch(/^[\da-f-]{36}$/);
    expect(sent).toMatchObject({ text: '查看首页', target: { browserId: 'browser-1', tabId: 7 } });
    expect(sent.requestId).toMatch(/^[\da-f-]{36}$/);
    await waitFor(() => expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'bubble', focus: false }]));
  });

  test('busy and unconfigured failures preserve draft and provide a recovery destination', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.seedTask({ status: 'running' });
    fake.setNextCallError('sendTaskMessage', { code: 'GOALLEAD_409', message: 'busy' });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留草稿{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('已有任务正在执行');
    expect(input).toHaveValue('保留草稿');
    await userEvent.click(screen.getByRole('button', { name: '打开工作台' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench' }]);
  });

  test('unconfigured provider failure links to settings without clearing draft', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command';
    fake.setNextCallError('createTask', { code: 'GOALLEAD_409', message: '请先选择默认 Agent 模型。' });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留这一条{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('请先选择默认 Agent 模型。');
    expect(input).toHaveValue('保留这一条');
    await userEvent.click(screen.getByRole('button', { name: '配置模型' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'settings', settingsSection: 'model-usage' }]);
  });

  test('other 409 errors do not claim a task is running', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.setNextCallError('createTask', { code: 'GOALLEAD_409', message: '最多保留 100 项任务。' });
    await mount(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '保留草稿{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('最多保留 100 项任务。');
  });

  test('bubble accepts a plan and opens or collapses with exact task identity', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'bubble';
    const planId = crypto.randomUUID(); const sessionId = crypto.randomUUID();
    const task = fake.seedTask({ title: '审核方案', pending: [{ sessionId, agentName: 'WALLA', request: null,
      plan: { planId, revision: 2, change: 'minor', summary: '方案摘要', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);
    await userEvent.click(screen.getByRole('button', { name: '接受方案' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: task.id, sessionId, planId, revision: 2, accepted: true }]));
    await userEvent.click(screen.getByRole('button', { name: '收起' }));
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'buddy', focus: false }]);
  });

  test('bubble responds to input and verifies browser result', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'bubble';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ title: '补充信息', pending: [{ sessionId, agentName: 'WALLA', plan: null,
      request: { kind: 'input', requestId, prompt: '请补充', options: [] } }], ...reviewSummary() });
    await mount(fake);
    await userEvent.type(screen.getByLabelText('快速回复'), '补充内容');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { text: '补充内容' } }]));
    const confirm = await screen.findByRole('button', { name: '确认结果' });
    await userEvent.click(confirm);
    await waitFor(() => expect(fake.recordCalls('reviewBrowserOutcome').at(-1)).toEqual([{ taskId: task.id }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认结果' })).not.toBeInTheDocument());
    const reviewed = (await fake.getTask({ taskId: task.id })).task;
    expect(reviewed.browserOutcomeUncertain).toBe(true);
    expect(reviewed.browserOutcomeReviewedRunId).toBe(reviewed.latestRun?.id);
  });

  test('selected context protects an empty draft and Shift+Enter inserts a newline', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '浏览器', connectedAt: 1,
      tabs: [{ tabId: 9, windowId: 1, title: '网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('combobox', { name: '网页标签' }));
    await userEvent.click(await screen.findByRole('option', { name: '浏览器 · 网页' }));
    const input = screen.getByTestId('companion-command-input'); input.focus();
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionMode')).toHaveLength(0);
    await userEvent.type(input, '第一行{Shift>}{Enter}{/Shift}第二行');
    expect(input).toHaveValue('第一行\n第二行');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    await userEvent.clear(input);
    await userEvent.click(screen.getByRole('button', { name: '移除网页' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]));
  });

  test('retry after a rejected send reuses task and request identity', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.setNextCallError('sendTaskMessage', { code: 'GOALLEAD_409', message: '忙碌' });
    await mount(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '稍后重试{Enter}');
    await screen.findByRole('alert');
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    const [first, second] = fake.recordCalls('sendTaskMessage');
    expect(second).toEqual(first);
  });

  test('closing and reopening a failed draft keeps its existing request identity', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.setNextCallError('sendTaskMessage', { code: 'GOALLEAD_409', message: '忙碌' });
    await mount(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '恢复草稿{Enter}');
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '收起投喂口' }));
    await fake.setCompanionDraftDirty({ dirty: false });
    await userEvent.click(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    const input = screen.getByTestId('companion-command-input');
    expect(input).toHaveValue('恢复草稿');
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
    await userEvent.type(input, '{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    expect(fake.recordCalls('sendTaskMessage')[1]).toEqual(fake.recordCalls('sendTaskMessage')[0]);
  });

  test('restoring a selected tab resynchronizes draft protection', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'command'; configured(fake);
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '浏览器', connectedAt: 1,
      tabs: [{ tabId: 9, windowId: 1, title: '网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('combobox', { name: '网页标签' }));
    await userEvent.click(await screen.findByRole('option', { name: '浏览器 · 网页' }));
    await userEvent.click(screen.getByRole('button', { name: '收起投喂口' }));
    await fake.setCompanionDraftDirty({ dirty: false });
    await userEvent.click(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));
  });

  test('choice and structured questions return the actual selected answers', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'bubble';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'WALLA', plan: null,
      request: { kind: 'choice', requestId, prompt: '选一个', options: [{ id: 'one', label: '选项一' }, { id: 'two', label: '选项二' }] } }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选项二' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { optionId: 'two' } }]));
  });

  test('structured input requires answers and sends question identities', async () => {
    const fake = new FakeGoalLeadBridge(); fake.companionState.mode = 'bubble';
    const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'WALLA', plan: null,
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

  test('OS reduced motion centers pupils and empty bubble omits invalid follow-up CTA', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }));
    const fake = new FakeGoalLeadBridge();
    await mount(fake);
    fireEvent.mouseMove(window, { clientX: 200, clientY: 200 });
    expect(screen.getByTestId('buddy-pupil-0')).toHaveAttribute('transform', 'translate(0 0)');
    await userEvent.click(screen.getByRole('button', { name: '伴侣快捷操作' }));
    expect(fake.recordCalls('showCompanionMenu')).toHaveLength(1);
    act(() => fake.emitCompanionEvent({ kind: 'state', state: { ...fake.companionState, mode: 'bubble' } }));
    expect(screen.queryByRole('button', { name: '继续追问' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在工作台展开' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起' })).toBeInTheDocument();
  });


  test('recent assistant reply opens the bubble and is shown there', async () => {
    const fake = new FakeGoalLeadBridge();
    const task = fake.seedTask({ title: '最近任务', status: 'succeeded' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.messages.push({ id: crypto.randomUUID(), role: 'assistant', text: '已经完成。', at, senderAgentId: null,
      runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    await waitFor(() => expect(useAppStore.getState().taskDetails[task.id]?.messages).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: 'WALLA 桌面伴侣' }));
    expect(fake.recordCalls('setCompanionMode').at(-1)).toEqual([{ mode: 'bubble', focus: false }]);
    expect(await screen.findByText('已经完成。')).toBeInTheDocument();
  });

});
