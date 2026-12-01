import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); uninstall?.(); unsubscribe = undefined; uninstall = undefined; useAppStore.getState().resetForTest(); });
const at = '2026-01-01T00:00:00.000Z';
function reviewRun(agentId: string) {
  return { id: crypto.randomUUID(), agentId, senderAgentId: null, status: 'failed' as const, text: '核对', result: null, error: '响应丢失', startedAt: at, finishedAt: at };
}
function configure(fake: FakeGoalLeadBridge) {
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
}
async function mount(fake: FakeGoalLeadBridge, initial: string | null = null, onOpenSettings = vi.fn()) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() { const [selected, setSelected] = useState(initial); return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={onOpenSettings} />; }
  render(<Wrapper />);
  return { onOpenSettings };
}

describe('WALLA workbench', () => {
  test('常驻对话创建并复用独立任务，且不显示在待办列表', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '你好');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    const homeTaskId = fake.companionState.homeTaskId;
    expect(homeTaskId).toBeTruthy();
    expect(fake.recordCalls('setAppPreferences')).toContainEqual([{ homeTaskId }]);
    expect(within(screen.getByLabelText('任务列表')).queryByText('WALLA 常驻对话')).not.toBeInTheDocument();
    const home = fake.workspace.tasks.find(task => task.id === homeTaskId)!; home.status = 'succeeded';
    await act(async () => { await useAppStore.getState().refreshWorkspace(); });
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '再来一次');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    expect(fake.recordCalls('sendTaskMessage')[1]?.[0]).toMatchObject({ taskId: homeTaskId, text: '再来一次' });
  });

  test('指定任务将消息发送到所选任务而非常驻对话', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: 'WALLA 常驻对话' });
    const work = fake.seedTask({ title: '工作任务' });
    fake.companionState.homeTaskId = home.id;
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '@ 指定任务' }));
    await userEvent.click(screen.getByRole('option', { name: '工作任务' }));
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '更新报告');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: work.id, text: '更新报告' }));
    expect((await fake.getTask({ taskId: home.id })).messages).toHaveLength(0);
  });
  test('在光标位置输入提及并选择任务会清除新建任务选项', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '指定目标' });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '作为独立任务' }));
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '前@后', selectionStart: 2, selectionEnd: 2 } });
    expect(await screen.findByRole('option', { name: '指定目标' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: '指定目标' }));
    expect(input).toHaveValue('前后');
    expect(screen.getByRole('button', { name: '作为独立任务' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '前后' }));
  });

  test('指定暂停任务时拒绝过长介入和任务命令冲突', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const target = fake.seedTask({ title: '暂停工作', status: 'paused', paused: true });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '@ 指定任务' }));
    await userEvent.click(screen.getByRole('option', { name: '暂停工作' }));
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '/task 新工作' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(screen.getByRole('alert')).toHaveTextContent('指定任务');
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
    fireEvent.change(input, { target: { value: '字'.repeat(4001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(screen.getByRole('alert')).toHaveTextContent('4000');
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
    expect(fake.workspace.tasks.some(item => item.id === target.id)).toBe(true);
  });

  test('任务卡同时保留最新提问与答复并显示准确状态', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '工作报告', status: 'failed' });
    const detail = await fake.getTask({ taskId: task.id });
    const message = { at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
    detail.messages.push({ ...message, id: crypto.randomUUID(), role: 'user', text: '请核对第二区域' }, { ...message, id: crypto.randomUUID(), role: 'assistant', text: '已核对完成' });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    expect(await screen.findByText('请核对第二区域')).toBeInTheDocument();
    expect(screen.getByText('已核对完成')).toBeInTheDocument();
    expect(screen.getByText('失败')).toBeInTheDocument();
  });

  test('任务卡显示最近步骤和交付截图', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '正在整理', status: 'running' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change', text: '已收集资料', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished', outcome: 'completed', screenshots: ['image.png'], truncated: false } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('image.png', 'data:image/png;base64,iVBORw0KGgo=');
    await mount(fake);
    expect(await screen.findByText('已收集资料')).toBeInTheDocument();
    expect(screen.getByRole('progressbar', { name: '任务进度' })).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: '任务截图' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
  });

  test('shows unlimited tasks, search, archived filter and FIFO queue navigation', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    for (let i = 0; i < 6; i++) fake.seedTask({ title: `Task ${i}` });
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const blocked = fake.seedTask({ title: '等待核对', primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true, updatedAt: at });
    fake.seedTask({ title: '历史任务', archivedAt: at });
    await mount(fake);
    for (let i = 0; i < 6; i++) expect(screen.getByRole('button', { name: new RegExp(`Task ${i}`) })).toBeInTheDocument();
    const queue = screen.getByRole('region', { name: '待处理队列' });
    await userEvent.click(within(queue).getByRole('button', { name: /等待核对/ }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue(blocked.title);
    await userEvent.type(screen.getByLabelText('搜索任务'), 'tAsK 4');
    expect(screen.getByRole('button', { name: /Task 4/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Task 3/ })).not.toBeInTheDocument();
    await userEvent.clear(screen.getByLabelText('搜索任务'));
    await userEvent.click(screen.getByRole('tab', { name: '已归档' }));
    expect(screen.getByRole('button', { name: /历史任务/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Task 4/ })).not.toBeInTheDocument();
  });

  test('onboarding navigates to model settings and draft-first creation waits for submit', async () => {
    const fake = new FakeGoalLeadBridge();
    for (let i = 0; i < 6; i++) fake.seedTask({ title: `任务 ${i}` });
    const { onOpenSettings } = await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '配置模型' }));
    expect(onOpenSettings).toHaveBeenCalledWith('model-usage');
    await userEvent.click(screen.getByTestId('create-task'));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(await screen.findByLabelText('任务标题')).toHaveValue('新任务');
    const draftInput = screen.getByLabelText('任务消息');
    expect(draftInput).toHaveFocus();
    await userEvent.type(draftInput, '首条真实内容');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
    expect(fake.recordCalls('createTask')[0]?.[0]).toMatchObject({ title: '新任务', operationId: expect.any(String) });
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ text: '首条真实内容' }));
  });

  test('rename validates and trims; deletion requires confirmation and retains usage notice', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '原始标题' });
    await mount(fake, task.id);
    const title = await screen.findByLabelText('任务标题');
    fireEvent.change(title, { target: { value: '  ' } }); fireEvent.blur(title);
    expect(await screen.findByRole('alert')).toHaveTextContent('1 到 160');
    expect(fake.recordCalls('renameTask')).toHaveLength(0);
    fireEvent.change(title, { target: { value: '字'.repeat(161) } }); fireEvent.blur(title);
    expect(fake.recordCalls('renameTask')).toHaveLength(0);
    fireEvent.change(title, { target: { value: '  新标题  ' } }); fireEvent.submit(title.closest('form')!);
    await waitFor(() => expect(fake.recordCalls('renameTask').at(-1)).toEqual([{ taskId: task.id, title: '新标题' }]));
    await userEvent.click(screen.getByRole('button', { name: '删除' }));
    const dialog = screen.getByRole('alertdialog');
    expect(dialog).toHaveTextContent('历史用量记录会保留');
    expect(fake.recordCalls('deleteTask')).toHaveLength(0);
    await userEvent.click(within(dialog).getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(fake.recordCalls('deleteTask').at(-1)).toEqual([{ taskId: task.id }]));
  });

  test('plan and input decisions invoke exact methods and disappear on refresh', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'WALLA', request: null, plan: { planId, revision: 1, change: 'initial', summary: '计划摘要', details: '计划详情', reason: '原因', basis: '依据', phase: 'proposed' } },
      { sessionId, agentName: 'WALLA', plan: null, request: { kind: 'input', requestId, prompt: '请补充信息', options: [] } },
    ] });
    await mount(fake, task.id);
    expect(screen.getByText('计划详情')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '批准执行' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: task.id, sessionId, planId, revision: 1, accepted: true }]));
    await waitFor(() => expect(screen.queryByText('计划详情')).not.toBeInTheDocument());
    await userEvent.type(screen.getByLabelText('补充回答'), '补充内容');
    await userEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { text: '补充内容' } }]));
    await waitFor(() => expect(screen.queryByText('请补充信息')).not.toBeInTheDocument());
  });

  test('review blocks send until confirmed, while historical uncertain flag remains true', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const task = fake.seedTask({ title: '核对结果', primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true });
    await mount(fake, task.id);
    expect(await screen.findByText('请先核对浏览器执行结果')).toBeInTheDocument();
    const input = await screen.findByLabelText('任务消息');
    expect(input).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '我已核对并确认' }));
    await waitFor(() => expect(screen.queryByText('请先核对浏览器执行结果')).not.toBeInTheDocument());
    expect(input).not.toBeDisabled();
    const refreshed = (await fake.getTask({ taskId: task.id })).task;
    expect(refreshed.browserOutcomeUncertain).toBe(true);
    expect(refreshed.browserOutcomeReviewedRunId).toBe(run.id);
    expect(fake.recordCalls('reviewBrowserOutcome').at(-1)).toEqual([{ taskId: task.id }]);
  });

  test('screenshot gallery opens preview and isolates rejected images', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '截图任务' });
    const detail = await fake.getTask({ taskId: task.id });
    const makeEvent = (id: number, path: string) => ({ id, agentId: task.primarySessionId, runId: null, at,
      kind: 'change' as const, text: '截图', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished' as const, outcome: 'completed' as const, screenshots: [path], truncated: false } });
    detail.events = [makeEvent(1, 'missing.png'), makeEvent(2, 'good.png')];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('good.png', 'data:image/png;base64,iVBORw0KGgo=');
    fake.setNextCallError('getTaskScreenshot', { code: 'GOALLEAD_403', message: '禁止访问' });
    await mount(fake, task.id);
    expect(await screen.findByText('截图不可用')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('img', { name: '截图预览' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  });

  test('paused intervention rejects over-limit content and running exposes pause and stop', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const paused = fake.seedTask({ title: '暂停任务', status: 'paused', paused: true });
    await mount(fake, paused.id);
    const input = await screen.findByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '字'.repeat(4001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送介入指令' }));
    expect(screen.getByRole('alert')).toHaveTextContent('4000');
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
  });

  test('running pause control calls pauseTask', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '执行中', status: 'running' });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(fake.recordCalls('pauseTask').at(-1)).toEqual([{ taskId: task.id }]));
  });

  for (const result of ['applied', 'not-applied', 'ambiguous'] as const) {
    test(`lost response ${result} reconciles without silently resending`, async () => {
      const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '恢复提交' });
      fake.submission = result;
      fake.setNextCallError('sendTaskMessage', { code: 'INTERNAL_ERROR', message: '连接中断' });
      await mount(fake, task.id);
      const input = await screen.findByLabelText('任务消息');
      await userEvent.type(input, '保留这条');
      await userEvent.click(screen.getByRole('button', { name: '发送' }));
      await waitFor(() => expect(fake.recordCalls('getTaskSubmission')).toHaveLength(1));
      if (result === 'applied') await waitFor(() => expect(input).toHaveValue(''));
      else { expect(input).toHaveValue('保留这条'); expect(await screen.findByRole('alert')).toHaveTextContent('草稿已保留'); }
      expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1);
    });
  }

  test('busy response retains draft after navigating to active task and back', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const running = fake.seedTask({ title: '正在执行的任务', status: 'running' });
    const task = fake.seedTask({ title: '稍后执行' }); fake.workspace.busy = true;
    await mount(fake, task.id);
    const input = await screen.findByLabelText('任务消息');
    await userEvent.type(input, '不能丢的草稿');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('正在执行的任务');
    expect(input).toHaveValue('不能丢的草稿');
    await userEvent.click(screen.getByRole('button', { name: '查看正在执行的任务' }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue(running.title);
    await userEvent.click(screen.getByRole('button', { name: /稍后执行/ }));
    expect(await screen.findByLabelText('任务消息')).toHaveValue('不能丢的草稿');
  });

  test('忙碌跳转不会暴露常驻对话任务', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: '常驻对话', status: 'running' });
    const task = fake.seedTask({ title: '工作任务' });
    fake.companionState.homeTaskId = home.id; fake.workspace.busy = true;
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '继续');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).not.toHaveTextContent('常驻对话');
    expect(screen.queryByRole('button', { name: '查看正在执行的任务' })).not.toBeInTheDocument();
  });

  test('busy response links to a waiting task', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const waiting = fake.seedTask({ title: '等待处理的任务', status: 'waiting' });
    const task = fake.seedTask({ title: '稍后执行' }); fake.workspace.busy = true;
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '保留草稿');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(waiting.title);
    await userEvent.click(screen.getByRole('button', { name: '查看正在执行的任务' }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue(waiting.title);
  });

  test('running stop control calls cancelTask', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '执行中', status: 'running' });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(fake.recordCalls('cancelTask').at(-1)).toEqual([{ taskId: task.id }]));
  });

  test('archived task can be restored but cannot send before restoration', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '已归档', archivedAt: at });
    await mount(fake, task.id);
    expect(await screen.findByText('恢复归档后可继续')).toBeInTheDocument();
    expect(await screen.findByLabelText('任务消息')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(fake.recordCalls('archiveTask').at(-1)).toEqual([{ taskId: task.id, archived: false }]));
    await waitFor(() => expect(screen.getByLabelText('任务消息')).not.toBeDisabled());
  });

  test('normal sends reject whitespace and overlong content', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '验证长度' });
    await mount(fake, task.id);
    const input = await screen.findByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '  ' } });
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    fireEvent.change(input, { target: { value: '字'.repeat(20001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(screen.getByRole('alert')).toHaveTextContent('20000');
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('selected browser context is attached to sends and can be focused', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '网页任务' });
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '日常浏览器', connectedAt: 1,
      tabs: [{ tabId: 7, windowId: 1, title: '网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByLabelText('任务网页标签'));
    await userEvent.click(await screen.findByRole('option', { name: '日常浏览器 · 网页' }));
    await userEvent.click(screen.getByRole('button', { name: '定位标签页' }));
    await waitFor(() => expect(fake.recordCalls('focusBrowserTab').at(-1)).toEqual([{ browserId: 'browser-1', tabId: 7 }]));
    await userEvent.type(screen.getByLabelText('任务消息'), '处理网页');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({ taskId: task.id, text: '处理网页', target: { browserId: 'browser-1', tabId: 7 } }));
  });

  test('a rejected plan and an option answer preserve exact identities', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'WALLA', request: null, plan: { planId, revision: 3, change: 'material', summary: '待选方案', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } },
      { sessionId, agentName: 'WALLA', plan: null, request: { kind: 'choice', requestId, prompt: '请选择', options: [{ id: 'a', label: '选项甲' }, { id: 'b', label: '选项乙' }] } },
    ] });
    await mount(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '暂不采用' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: task.id, sessionId, planId, revision: 3, accepted: false }]));
    await userEvent.click(screen.getByRole('button', { name: '选项乙' }));
    await userEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { optionId: 'b' } }]));
  });

  test('a corrupt screenshot becomes an individual error without crashing', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '损坏截图' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change', text: '截图', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished', outcome: 'completed', screenshots: ['bad.png'], truncated: false } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail); fake.screenshots.set('bad.png', 'data:image/png;base64,invalid');
    await mount(fake, task.id);
    const img = await screen.findByRole('img', { name: '任务截图' });
    fireEvent.error(img);
    expect(await screen.findByText('截图不可用')).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toBeInTheDocument();
  });


  test('quick starter opens an editable draft without creating an empty task until submit', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '调研网页' }));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(await screen.findByLabelText('任务标题')).toHaveValue('调研网页');
    expect(screen.getByLabelText('任务消息')).toHaveValue('请帮我调研：');
  });

  test('pending input blocks normal sending until the user answers', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'WALLA', plan: null, request: { kind: 'input', requestId, prompt: '补充内容', options: [] } }] });
    await mount(fake, task.id);
    expect(await screen.findByText('请先处理上方待办。')).toBeInTheDocument();
    expect(await screen.findByLabelText('任务消息')).toBeDisabled();
    await userEvent.type(screen.getByLabelText('补充回答'), '已补充');
    await userEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(screen.getByLabelText('任务消息')).not.toBeDisabled());
  });


  test('reviewed historical uncertainty does not re-block a task', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const task = fake.seedTask({ primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true, browserOutcomeReviewedRunId: run.id });
    await mount(fake, task.id);
    expect(await screen.findByLabelText('任务消息')).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: '我已核对并确认' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '待处理队列' })).not.toBeInTheDocument();
  });

  test('paused intervention sends with a unique request identity', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ status: 'paused', paused: true });
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '调整方向');
    await userEvent.click(screen.getByRole('button', { name: '发送介入指令' }));
    await waitFor(() => expect(fake.recordCalls('interveneTask').at(-1)?.[0]).toMatchObject({ taskId: task.id, text: '调整方向', requestId: expect.any(String) }));
  });

  test('manual retry after an unconfirmed send uses the same request identity', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({});
    fake.submission = 'not-applied'; fake.setNextCallError('sendTaskMessage', { code: 'INTERNAL_ERROR', message: '响应丢失' });
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '重试内容');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await screen.findByRole('alert');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendTaskMessage')[1]).toEqual(fake.recordCalls('sendTaskMessage')[0]);
  });

  test('confirmation requests can be declined without submitting empty answers', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'WALLA', plan: null, request: { kind: 'confirmation', requestId, prompt: '是否继续', options: [] } }] });
    await mount(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '暂不确认' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { confirmed: false } }]));
  });

  test('permanent chat preserves draft across task switches and filters @ mentions cleanly', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const research = fake.seedTask({ title: '调研竞品' });
    fake.seedTask({ title: '整理财报' });
    await mount(fake);

    const homeInput = screen.getByLabelText('WALLA 消息');
    fireEvent.change(homeInput, { target: { value: 'test@example.com', selectionStart: 5, selectionEnd: 5 } });
    expect(screen.queryByRole('listbox', { name: '选择任务' })).not.toBeInTheDocument();

    fireEvent.change(homeInput, { target: { value: '请帮我 @调研', selectionStart: 7, selectionEnd: 7 } });
    expect(await screen.findByRole('option', { name: '调研竞品' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '整理财报' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: '调研竞品' }));

    await userEvent.type(homeInput, '未发草稿');
    await userEvent.click(screen.getByRole('button', { name: /整理财报/ }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue('整理财报');
    await userEvent.click(screen.getByRole('button', { name: '返回 WALLA' }));
    expect(await screen.findByLabelText('WALLA 消息')).toHaveValue('请帮我 未发草稿');
    expect(screen.getByText(`@${research.title}`)).toBeInTheDocument();
  });

  test('localized execution trace renders Chinese labels and archived view hides active alerts', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const sessionId = crypto.randomUUID();
    fake.seedTask({ title: '活跃待办', primarySessionId: sessionId, latestRun: reviewRun(sessionId), browserOutcomeUncertain: true });
    const archivedTask = fake.seedTask({ title: '历史执行', archivedAt: at });
    const detail = await fake.getTask({ taskId: archivedTask.id });
    detail.events = [{
      id: 1, agentId: archivedTask.primarySessionId, runId: null, at, kind: 'browser', text: '访问页面', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: archivedTask.primarySessionId, session: 'browser', phase: 'finished', outcome: 'completed', screenshots: [], truncated: false },
    }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake, archivedTask.id);
    expect(await screen.findByText('浏览器')).toBeInTheDocument();
    expect(screen.getByText(/完成 · 已完成/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: '已归档' }));
    expect(screen.queryByRole('region', { name: '待处理队列' })).not.toBeInTheDocument();
  });

  test('companion handoff routes draft to explicit target taskId without overwriting active task draft', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const taskA = fake.seedTask({ title: '任务 A', status: 'succeeded' });
    const taskB = fake.seedTask({ title: '任务 B', status: 'succeeded' });
    await mount(fake, taskA.id);

    const composerA = await screen.findByLabelText('任务消息');
    await userEvent.type(composerA, 'A 原草稿');

    // Emit companion handoff targeting taskB even before selectedTaskId switches away from taskA
    act(() => fake.emitCompanionEvent({
      kind: 'navigate',
      view: 'workbench',
      taskId: taskB.id,
      handoff: { text: 'B 新草稿', taskId: taskB.id },
    }));

    expect(await screen.findByLabelText('任务标题')).toHaveValue('任务 B');
    expect(await screen.findByLabelText('任务消息')).toHaveValue('B 新草稿');

    await userEvent.click(screen.getByRole('button', { name: /任务 A/ }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue('任务 A');
    expect(await screen.findByLabelText('任务消息')).toHaveValue('A 原草稿');
  });

  test('ArtifactGallery preserves in-flight screenshot load when newer screenshots arrive', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '截图并发任务', status: 'running' });
    const event1 = {
      id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change' as const, text: '首张截图', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished' as const, outcome: 'completed' as const, screenshots: ['shot-a.png'], truncated: false },
    };
    const event2 = {
      id: 2, agentId: task.primarySessionId, runId: null, at: '2026-01-01T00:01:00.000Z', kind: 'change' as const, text: '新增截图', exitCode: 0,
      browser: { executionId: crypto.randomUUID(), workerId: task.primarySessionId, session: 'browser', phase: 'finished' as const, outcome: 'completed' as const, screenshots: ['shot-b.png'], truncated: false },
    };
    let resolveShotA!: (src: string) => void;
    const shotAPromise = new Promise<string>(resolve => { resolveShotA = resolve; });
    vi.spyOn(fake, 'getTaskScreenshot').mockImplementation(({ path }) =>
      path === 'shot-a.png' ? shotAPromise : Promise.resolve('data:image/png;base64,iVBORw0KGgo='),
    );
    const detail1 = await fake.getTask({ taskId: task.id });
    detail1.events = [event1];
    const getTaskSpy = vi.spyOn(fake, 'getTask').mockResolvedValue(detail1);

    await mount(fake, task.id);
    expect(await screen.findByText('加载截图…')).toBeInTheDocument();

    // Update task events while shot-a.png is still in flight
    const detail2 = { ...detail1, events: [event1, event2] };
    getTaskSpy.mockResolvedValue(detail2);
    fake.workspace.tasks[0]!.updatedAt = '2026-01-01T00:01:00.000Z';
    act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));

    await waitFor(() => expect(screen.getAllByRole('button', { name: '预览截图' })).toHaveLength(1));

    await act(async () => {
      resolveShotA('data:image/png;base64,iVBORw0KGgo=');
      await shotAPromise;
    });

    await waitFor(() => expect(screen.getAllByRole('button', { name: '预览截图' })).toHaveLength(2));
    expect(screen.queryByText('加载截图…')).not.toBeInTheDocument();

    await userEvent.click(screen.getAllByRole('button', { name: '预览截图' })[0]!);
    expect(await screen.findByText('1 / 2')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '下一张截图' }));
    expect(await screen.findByText('2 / 2')).toBeInTheDocument();
  });

  test('TaskSidebar 行快捷菜单支持重命名、归档与确认删除', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '旧名称任务', status: 'succeeded' });
    await mount(fake);

    await userEvent.click(screen.getByRole('button', { name: '更多操作' }));
    await userEvent.click(await screen.findByRole('button', { name: '重命名' }));
    const renameInput = await screen.findByLabelText('重命名任务');
    await userEvent.clear(renameInput);
    await userEvent.type(renameInput, '已重命名任务{Enter}');
    await waitFor(() => expect(fake.recordCalls('renameTask').at(-1)).toEqual([{ taskId: task.id, title: '已重命名任务' }]));
    expect(await within(screen.getByLabelText('任务列表')).findByText('已重命名任务')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '更多操作' }));
    await userEvent.click(await screen.findByRole('button', { name: '归档任务' }));
    await waitFor(() => expect(fake.recordCalls('archiveTask').at(-1)).toEqual([{ taskId: task.id, archived: true }]));

    await userEvent.click(screen.getByRole('tab', { name: '已归档' }));
    await userEvent.click(await screen.findByRole('button', { name: '更多操作' }));
    await userEvent.click(await screen.findByRole('button', { name: '删除任务' }));
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '确认删除' }));
    await waitFor(() => expect(fake.recordCalls('deleteTask').at(-1)).toEqual([{ taskId: task.id }]));
    expect(screen.queryByRole('button', { name: /已重命名任务/ })).not.toBeInTheDocument();
  });

  test('TaskCard 为短卡与长卡预留独立流式操作行且使用命名分组隔离悬停', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const shortIdle = fake.seedTask({ title: '短标题待命卡', status: 'idle' });
    const longTask = fake.seedTask({ title: '长回复任务卡', status: 'succeeded' });
    const longDetail = await fake.getTask({ taskId: longTask.id });
    const message = { at, senderAgentId: null, runId: null, sessionId: longTask.primarySessionId, agentName: 'WALLA', senderName: null };
    longDetail.messages.push(
      { ...message, id: crypto.randomUUID(), role: 'user', text: '请整理多段说明' },
      { ...message, id: crypto.randomUUID(), role: 'assistant', text: '第一段答复。\n\n第二段答复用于验证长卡布局。' },
    );
    vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) =>
      taskId === longTask.id ? longDetail : { task: shortIdle, messages: [], events: [], messageCursor: 0 },
    );

    const onOpenQuickLook = vi.fn();
    uninstall = fake.installAsWindowGlobal();
    await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
    function Wrapper() {
      const [selected, setSelected] = useState<string | null>(null);
      return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={vi.fn()} onOpenQuickLook={onOpenQuickLook} />;
    }
    render(<Wrapper />);

    const cards = [...document.querySelectorAll('.permanent-card')];
    expect(cards).toHaveLength(2);
    for (const card of cards) {
      expect(card.className).toContain('group/task-card');
      expect(card.className.split(/\s+/)).not.toContain('group');
      const actions = card.querySelector('.permanent-card-actions');
      expect(actions).toBeTruthy();
      expect(actions!.className.split(/\s+/)).not.toContain('absolute');
      expect(actions!.className).toContain('opacity-0');
      expect(actions!.className).toContain('group-hover/task-card:opacity-100');
      expect(actions!.className).toContain('group-focus-within/task-card:opacity-100');
    }

    const shortCard = cards.find(card => card.textContent?.includes('短标题待命卡')) as HTMLElement;
    const longCard = cards.find(card => card.textContent?.includes('长回复任务卡')) as HTMLElement;
    expect(shortCard).toBeTruthy();
    expect(longCard).toBeTruthy();

    await userEvent.click(within(shortCard).getByRole('button', { name: '直接预览' }));
    expect(onOpenQuickLook).toHaveBeenCalledWith(shortIdle.id);
    await userEvent.click(within(longCard).getByRole('button', { name: '完整报告与对话' }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue(longTask.title);
  });

  test('TaskDetail 手动展开 55 条执行记录保留阅读位置，新消息仅在贴底时自动跟随', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '长执行记录任务', status: 'succeeded' });
    const messageMeta = { at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
    const messages = [
      { ...messageMeta, id: crypto.randomUUID(), role: 'user' as const, text: '请执行多步检查' },
      { ...messageMeta, id: crypto.randomUUID(), role: 'assistant' as const, text: '已完成全部检查项。' },
    ];
    const events = Array.from({ length: 55 }, (_, i) => ({
      id: i + 1,
      agentId: task.primarySessionId,
      runId: null,
      at,
      kind: 'step' as const,
      text: `步骤记录 ${i + 1}`,
      exitCode: 0,
      browser: null,
    }));
    let currentDetail = { task, messages: [...messages], events, messageCursor: 2 };
    vi.spyOn(fake, 'getTask').mockImplementation(async () => currentDetail);

    const { container } = await (async () => {
      uninstall = fake.installAsWindowGlobal();
      await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
      function Wrapper() {
        const [selected, setSelected] = useState<string | null>(task.id);
        return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={vi.fn()} />;
      }
      return render(<Wrapper />);
    })();

    const content = container.querySelector('.task-content') as HTMLDivElement;
    expect(content).toBeTruthy();
    let mockScrollHeight = 1000;
    const mockClientHeight = 400;
    let mockScrollTop = 600;
    Object.defineProperty(content, 'scrollHeight', { configurable: true, get: () => mockScrollHeight });
    Object.defineProperty(content, 'clientHeight', { configurable: true, get: () => mockClientHeight });
    Object.defineProperty(content, 'scrollTop', {
      configurable: true,
      get: () => mockScrollTop,
      set: (value: number) => { mockScrollTop = value; },
    });
    const scrollToSpy = vi.fn(({ top }: { top?: number }) => {
      if (typeof top === 'number') mockScrollTop = Math.max(0, Math.min(mockScrollHeight - mockClientHeight, top));
    });
    (content as unknown as { scrollTo: typeof scrollToSpy }).scrollTo = scrollToSpy;

    expect(await screen.findByText('执行记录 (55)')).toBeInTheDocument();
    scrollToSpy.mockClear();

    const traceDetails = container.querySelector('details.execution-trace') as HTMLDetailsElement;
    expect(traceDetails).toBeTruthy();
    traceDetails.open = true;
    mockScrollHeight = 2600;
    fireEvent(traceDetails, new Event('toggle'));

    expect(scrollToSpy).not.toHaveBeenCalled();
    expect(mockScrollTop).toBe(600);
    expect(screen.getByRole('button', { name: '回到底部' })).toBeInTheDocument();

    traceDetails.open = false;
    mockScrollHeight = 1000;
    fireEvent(traceDetails, new Event('toggle'));
    expect(screen.queryByRole('button', { name: '回到底部' })).not.toBeInTheDocument();

    scrollToSpy.mockClear();
    currentDetail = {
      ...currentDetail,
      messages: [...currentDetail.messages, { ...messageMeta, id: crypto.randomUUID(), role: 'assistant' as const, text: '贴底时抵达的新回复' }],
      messageCursor: 3,
    };
    fake.workspace.tasks[0]!.updatedAt = '2026-01-01T00:01:00.000Z';
    act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));
    expect(await screen.findByText('贴底时抵达的新回复')).toBeInTheDocument();
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 1000 });

    mockScrollTop = 100;
    fireEvent.scroll(content);
    scrollToSpy.mockClear();
    currentDetail = {
      ...currentDetail,
      messages: [...currentDetail.messages, { ...messageMeta, id: crypto.randomUUID(), role: 'assistant' as const, text: '翻看历史时抵达的新回复' }],
      messageCursor: 4,
    };
    fake.workspace.tasks[0]!.updatedAt = '2026-01-01T00:02:00.000Z';
    act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));
    expect(await screen.findByText('翻看历史时抵达的新回复')).toBeInTheDocument();
    expect(scrollToSpy).not.toHaveBeenCalled();
  });

});
