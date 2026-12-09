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
function configureCatalog(fake: FakeGoalLeadBridge) {
  configure(fake);
  fake.agentState.catalog = [
    { id: 'example', name: '示例供应商', configured: true, authTypes: ['api_key'], models: [
      { id: 'sample', name: '示例模型', thinkingLevels: ['medium', 'high'], supportsImage: false },
      { id: 'vision-model', name: '视觉模型', thinkingLevels: ['low', 'medium', 'high'], supportsImage: true },
    ] },
    { id: 'locked', name: '未配置供应商', configured: false, authTypes: ['api_key'], models: [
      { id: 'hidden-model', name: '隐藏模型', thinkingLevels: ['medium'], supportsImage: false },
    ] },
  ];
}
async function mount(fake: FakeGoalLeadBridge, initial: string | null = null, onOpenSettings = vi.fn()) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() { const [selected, setSelected] = useState(initial); return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={onOpenSettings} />; }
  render(<Wrapper />);
  return { onOpenSettings };
}

describe('WALLA workbench', () => {
  test('左侧栏固定常驻入口、共用状态词典且移除行内模型名', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '失败工作', status: 'failed' });
    await mount(fake, task.id);

    const sidebar = screen.getByLabelText('任务列表');
    const main = document.querySelector('.workbench-main');
    expect(sidebar.nextElementSibling).toBe(main);
    const permanent = within(sidebar).getByRole('button', { name: 'WALLA · 专属对话' });
    expect(permanent).not.toHaveAttribute('aria-current');
    expect(within(sidebar).getByRole('button', { name: /失败工作/ })).toHaveTextContent('失败');
    expect(within(sidebar).queryByText('sample')).not.toBeInTheDocument();

    const resize = screen.getByRole('separator', { name: '调整任务侧栏宽度' });
    fireEvent.mouseDown(resize, { clientX: 272 });
    fireEvent.mouseMove(window, { clientX: 292 });
    fireEvent.mouseUp(window);
    expect(sidebar).toHaveStyle({ width: '292px' });

    await userEvent.click(permanent);
    expect(await screen.findByLabelText('WALLA 消息')).toBeInTheDocument();
    expect(permanent).toHaveAttribute('aria-current', 'page');
    await userEvent.click(screen.getByTestId('create-task'));
    expect(permanent).not.toHaveAttribute('aria-current');
    expect(screen.getByTestId('create-task')).toHaveAttribute('aria-current', 'page');
    await userEvent.click(permanent);
    expect(screen.getByTestId('create-task')).not.toHaveAttribute('aria-current');
    expect(permanent).toHaveAttribute('aria-current', 'page');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('Cmd+N 仅在工作台激活且没有打开弹窗时新建任务', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    uninstall = fake.installAsWindowGlobal();
    await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
    const { rerender } = render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} active={false} />);
    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(screen.queryByRole('heading', { name: '新任务' })).not.toBeInTheDocument();

    rerender(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} active />);
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.append(dialog);
    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(screen.queryByRole('heading', { name: '新任务' })).not.toBeInTheDocument();
    dialog.remove();

    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
  });

  test('@ 菜单点击触发按钮后不闪退，且锚定在输入区上方', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    fake.seedTask({ title: '可提及任务' });
    await mount(fake);
    const textarea = screen.getByLabelText('WALLA 消息');
    await userEvent.click(textarea);
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    expect(await screen.findByRole('listbox', { name: '选择任务' })).toBeInTheDocument();
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByRole('listbox', { name: '选择任务' })).toBeInTheDocument();
    const picker = screen.getByRole('listbox', { name: '选择任务' }).parentElement;
    expect(picker).toHaveAttribute('data-side', 'top');
    const anchor = document.querySelector('.permanent-composer > .h-0');
    expect(anchor).not.toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '选择任务' })).not.toBeInTheDocument());
  });

  test('输入区区分 Task 实际模型与常驻默认模型', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '专属模型任务' });
    fake.workspace.tasks[0]!.participants = [{ sessionId: task.primarySessionId, name: 'WALLA', model: { provider: 'example', model: 'task-special-model', thinkingLevel: 'medium' }, status: 'idle', action: '', error: null, skillIds: ['browser-use'], toolIds: ['list_tabs'] }];
    await mount(fake, task.id);
    await waitFor(() => expect(screen.getAllByText('task-special-model')).toHaveLength(2));
    await userEvent.click(screen.getByRole('button', { name: '返回专属对话' }));
    expect(screen.getByText('sample')).toBeInTheDocument();
    expect(screen.queryByText('task-special-model')).not.toBeInTheDocument();
  });

  test('[X-2]：语音入口跟随所选目的地，独立任务模式给出禁用提示而不劫持 Home', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: 'WALLA · 专属对话' });
    const work = fake.seedTask({ title: '语音目标' });
    fake.companionState.homeTaskId = home.id;
    await mount(fake);

    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('option', { name: '语音目标' }));
    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    await waitFor(() => expect(fake.recordCalls('startVoiceCapture').at(-1)?.[0]).toMatchObject({
      target: { kind: 'task', taskId: work.id },
    }));

    await userEvent.click(screen.getByRole('button', { name: '取消指定任务' }));
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('button', { name: '新建独立任务' }));
    // 语音按钮的文案会随语音阶段变化，这里按图标按钮的可访问名范围断言禁用态。
    const voice = screen.getByRole('button', { name: /语音输入|停止并识别/ });
    expect(voice).toBeDisabled();
  });

  test('S08-1：专属对话直接渲染待处理事项，并能停止正在执行的 Home', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: 'WALLA · 专属对话', status: 'running' });
    fake.companionState.homeTaskId = home.id;
    fake.workspace.tasks[0]!.pending = [{
      sessionId: home.primarySessionId,
      agentName: 'WALLA',
      plan: null,
      request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '补充一下目标', options: [] },
    }];
    await mount(fake);
    expect(await screen.findByLabelText('待处理事项')).toBeInTheDocument();
    expect(screen.getByText('补充一下目标')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(fake.recordCalls('cancelTask').at(-1)?.[0]).toMatchObject({ taskId: home.id }));
  });

  test('S08-4：工作台同步中按 Enter 会明确提示而不是静默吞掉', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    fake.workspace.busy = true;
    await act(async () => { await useAppStore.getState().refreshWorkspace(); });
    const input = screen.getByLabelText('WALLA 消息');
    await userEvent.type(input, '同步期间发送');
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByText(/工作台正在同步/)).toBeInTheDocument();
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(input).toHaveValue('同步期间发送');
  });

  test('S08-7：@ 列表无匹配时回车只关列表，不跌落成发送', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    fake.seedTask({ title: '已有任务' });
    await mount(fake);
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '看看 @不存在', selectionStart: 8, selectionEnd: 8 } });
    expect(await screen.findByText('没有匹配的任务')).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '选择任务' })).not.toBeInTheDocument());
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(input).toHaveValue('看看 @不存在');
  });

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
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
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
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('button', { name: '新建独立任务' }));
    expect(screen.getByText('独立任务')).toBeInTheDocument();
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '前@后', selectionStart: 2, selectionEnd: 2 } });
    expect(await screen.findByRole('option', { name: '指定目标' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('option', { name: '指定目标' }));
    expect(input).toHaveValue('前后');
    expect(screen.queryByText('独立任务')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '前后' }));
  });

  test('指定暂停任务时拒绝过长介入和任务命令冲突', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const target = fake.seedTask({ title: '暂停工作', status: 'paused', paused: true });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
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

  test('超长独立任务消息在创建前拒绝且不产生空任务', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('button', { name: '新建独立任务' }));
    fireEvent.change(screen.getByLabelText('WALLA 消息'), { target: { value: '字'.repeat(20001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('20000');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('@ 选择列表不响应 IME 组合态 Enter', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    fake.seedTask({ title: '调研竞品' });
    await mount(fake);
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '@调研', selectionStart: 3, selectionEnd: 3 } });
    expect(await screen.findByRole('option', { name: '调研竞品' })).toBeInTheDocument();
    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(screen.queryByRole('button', { name: '取消指定任务' })).not.toBeInTheDocument();
    expect(input).toHaveValue('@调研');
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('从 @ 搜索新建独立任务会清除查询词', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    const input = screen.getByLabelText('WALLA 消息');
    fireEvent.change(input, { target: { value: '@不存在', selectionStart: 4, selectionEnd: 4 } });
    expect(await screen.findAllByText('没有匹配的任务')).not.toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '新建独立任务' }));
    expect(input).toHaveValue('');
    expect(screen.getByText('独立任务')).toBeInTheDocument();
  });

  test('常驻任务暂停时计数与发送都使用 4000 字上限', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: 'WALLA 常驻对话', status: 'paused', paused: true });
    fake.companionState.homeTaskId = home.id;
    await mount(fake);
    fireEvent.change(screen.getByLabelText('WALLA 消息'), { target: { value: '字'.repeat(3201) } });
    expect(screen.getByText('3201 / 4000')).toBeInTheDocument();
  });

  test('历史 Task 不混排进常驻流，可从左栏进入完整对话', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '工作报告', status: 'failed' });
    const detail = await fake.getTask({ taskId: task.id });
    const message = { at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
    detail.messages.push({ ...message, id: crypto.randomUUID(), role: 'user', text: '请核对第二区域' }, { ...message, id: crypto.randomUUID(), role: 'assistant', text: '已核对完成' });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    expect(screen.queryByText('请核对第二区域')).not.toBeInTheDocument();
    expect(screen.queryByText('已核对完成')).not.toBeInTheDocument();
    expect(screen.getByText('失败')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: /工作报告/ }));
    expect(await screen.findByText('请核对第二区域')).toBeInTheDocument();
    expect(screen.getByText('已核对完成')).toBeInTheDocument();
    expect(screen.getAllByText('失败')).toHaveLength(2);
  });

  test('常驻流不预载历史执行和截图，Task 详情仍可查看 Artifact', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '正在整理', status: 'running' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change', text: '已收集资料', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'image.png' } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('image.png', 'data:image/png;base64,iVBORw0KGgo=');
    await mount(fake);
    expect(screen.queryByText('已收集资料')).not.toBeInTheDocument();
    expect(screen.queryByRole('progressbar', { name: '任务进度' })).not.toBeInTheDocument();
    expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: /正在整理/ }));
    await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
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

  test('冷启动侧栏可按未打开任务的正文搜索', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '正文任务', status: 'succeeded' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.messages.push({ id: crypto.randomUUID(), role: 'assistant', text: '独特的正文短语', at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    await userEvent.type(screen.getByLabelText('搜索任务'), '独特的正文短语');
    expect(await screen.findByRole('button', { name: /正文任务/ })).toBeInTheDocument();
  });

  test('空态使用 WALLA 品牌并保持安静聚焦', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    expect(screen.getByTestId('walla-buddy-svg')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'WALLA · 专属对话' })).toBeInTheDocument();
    expect(screen.queryByText('把笔记或会议纪要整理成摘要与行动项')).not.toBeInTheDocument();
    expect(screen.queryByText('比较多个网页中的方案、价格与结论')).not.toBeInTheDocument();
    expect(screen.queryByText('把目标拆成步骤、优先级与检查清单')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '附加当前浏览器标签页' })).not.toBeInTheDocument();
  });

  test('onboarding navigates to model settings and draft-first creation waits for submit', async () => {
    const fake = new FakeGoalLeadBridge();
    for (let i = 0; i < 6; i++) fake.seedTask({ title: `任务 ${i}` });
    const { onOpenSettings } = await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '配置模型' }));
    expect(onOpenSettings).toHaveBeenCalledWith('model-usage');
    await userEvent.click(screen.getByTestId('create-task'));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(screen.getByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.queryByLabelText('任务标题')).not.toBeInTheDocument();
    expect(screen.queryByText('草稿（发送后创建）')).not.toBeInTheDocument();
    const draftInput = screen.getByLabelText('任务消息');
    expect(draftInput).toHaveFocus();
    await userEvent.type(draftInput, '首条真实内容');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
    expect(fake.recordCalls('createTask')[0]?.[0]).toMatchObject({ title: '首条真实内容', operationId: expect.any(String) });
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ text: '首条真实内容' }));
  });

  test('新 Task 空白提交不落库，发送失败保留草稿和请求身份', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    const input = screen.getByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(fake.recordCalls('createTask')).toHaveLength(0);

    fireEvent.change(input, { target: { value: '保留这条新任务草稿' } });
    fake.setNextCallError('sendTaskMessage', { code: 'GOALLEAD_500', message: '发送失败' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('发送失败');
    expect(input).toHaveValue('保留这条新任务草稿');
    const firstSend = fake.recordCalls('sendTaskMessage')[0];

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    expect(fake.recordCalls('createTask')[0]?.[0]).toMatchObject({ title: '保留这条新任务草稿', operationId: expect.any(String) });
    expect(fake.recordCalls('sendTaskMessage')[1]?.[0]).toEqual(firstSend?.[0]);
  });

  test('新任务首发失败后编辑正文，重试复用已创建任务', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    const input = screen.getByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '原始标题' } });
    fake.setNextCallError('sendTaskMessage', { code: 'GOALLEAD_500', message: '发送失败' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('发送失败');
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    const firstSend = fake.recordCalls('sendTaskMessage')[0]?.[0] as { taskId: string; requestId: string };

    fireEvent.change(input, { target: { value: '编辑后的正文' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    const retry = fake.recordCalls('sendTaskMessage')[1]?.[0] as { taskId: string; requestId: string; text: string };
    expect(retry).toMatchObject({ taskId: firstSend.taskId, text: '编辑后的正文' });
    expect(retry.requestId).not.toBe(firstSend.requestId);
    expect(await screen.findByLabelText('任务标题')).toHaveValue('原始标题');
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
    await userEvent.click(screen.getByRole('button', { name: '更多任务操作' }));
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
    expect(screen.getByRole('button', { name: '批准执行' })).toHaveClass('bg-[var(--accent-solid)]');
    expect(screen.getByRole('button', { name: '提交回答' })).toHaveClass('bg-[var(--bg-elevated)]');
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
    expect(screen.getByRole('button', { name: '发送' })).toHaveClass('bg-[var(--bg-elevated)]');
    expect(screen.getByRole('button', { name: '我已核对并确认' })).toHaveClass('bg-[var(--accent-solid)]');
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
      browserAction: { name: 'observe' as const, browserId: 'fixture-browser', tabId: 1, outcome: 'completed' as const, summary: '已观察任务页面', screenshot: path } });
    detail.events = [makeEvent(1, 'missing.png'), makeEvent(2, 'good.png')];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('good.png', 'data:image/png;base64,iVBORw0KGgo=');
    fake.setNextCallError('getTaskScreenshot', { code: 'GOALLEAD_403', message: '禁止访问' });
    await mount(fake, task.id);
    await userEvent.click(await screen.findByText('已执行 2 步 · 含 2 张截图'));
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
    await userEvent.click(screen.getByRole('button', { name: '更多任务操作' }));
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

  test('Composer 超过 80% 才显示计数，并按内容增高后限制滚动', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '输入体验' });
    await mount(fake, task.id);
    const input = await screen.findByLabelText('任务消息');
    let scrollHeight = 40;
    Object.defineProperty(input, 'scrollHeight', { configurable: true, get: () => scrollHeight });

    fireEvent.change(input, { target: { value: '字'.repeat(16000) } });
    expect(screen.queryByText('16000 / 20000')).not.toBeInTheDocument();
    scrollHeight = 120;
    fireEvent.change(input, { target: { value: '字'.repeat(16001) } });
    expect(screen.getByText('16001 / 20000')).toBeInTheDocument();
    expect(input).toHaveStyle({ height: '120px', overflowY: 'hidden' });

    scrollHeight = 220;
    fireEvent.change(input, { target: { value: '字'.repeat(16002) } });
    expect(input).toHaveStyle({ height: '160px', overflowY: 'auto' });
    scrollHeight = 40;
    fireEvent.change(input, { target: { value: '' } });
    expect(screen.queryByText('/ 20000')).not.toBeInTheDocument();
    expect(input).toHaveStyle({ height: '40px', overflowY: 'hidden' });
  });

  test('常驻对话可附加当前网页，失效时保留草稿且不先创建新 Task', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '日常浏览器', connectedAt: 1,
      tabs: [{ tabId: 7, windowId: 1, title: '网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '附加网页' }));
    await userEvent.click(screen.getByRole('option', { name: '日常浏览器 · 网页' }));
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '总结当前页面');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ text: '总结当前页面', target: { browserId: 'browser-1', tabId: 7 } }));
    expect(fake.recordCalls('createTask')).toHaveLength(1);

    const homeId = fake.companionState.homeTaskId!;
    fake.workspace.tasks.find(item => item.id === homeId)!.status = 'succeeded';
    await act(async () => { await useAppStore.getState().refreshWorkspace(); });
    await userEvent.click(screen.getByRole('button', { name: '附加网页' }));
    await userEvent.click(screen.getByRole('option', { name: '日常浏览器 · 网页' }));
    fake.browserTree.browsers[0]!.tabs = [];
    act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'browser' }));
    expect(await screen.findByText('原附加网页已关闭')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '失效时保留');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('原附加网页已关闭');
    expect(fake.recordCalls('createTask')).toHaveLength(1);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1);
    expect(screen.getByLabelText('WALLA 消息')).toHaveValue('失效时保留');

    await userEvent.click(screen.getByRole('button', { name: '移除网页' }));
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendTaskMessage')[1]?.[0]).not.toHaveProperty('target');
  });

  test('selected browser context is attached to sends and can be focused', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake); const task = fake.seedTask({ title: '网页任务' });
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '日常浏览器', connectedAt: 1,
      tabs: [{ tabId: 7, windowId: 1, title: '网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByRole('button', { name: '附加网页' }));
    await userEvent.click(await screen.findByRole('option', { name: '日常浏览器 · 网页' }));
    await userEvent.click(screen.getByRole('button', { name: '定位标签页' }));
    await waitFor(() => expect(fake.recordCalls('focusBrowserTab').at(-1)).toEqual([{ browserId: 'browser-1', tabId: 7 }]));
    await userEvent.type(screen.getByLabelText('任务消息'), '处理网页');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({ taskId: task.id, text: '处理网页', target: { browserId: 'browser-1', tabId: 7 } }));
  });

  test('未配置模型时设置入口优先于 Intervention 主操作', async () => {
    const fake = new FakeGoalLeadBridge();
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'WALLA', request: null, plan: { planId, revision: 1, change: 'initial', summary: '待批准方案', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } },
    ] });
    await mount(fake, task.id);
    expect(screen.getByRole('button', { name: '配置模型' })).toHaveClass('bg-[var(--accent-solid)]');
    expect(await screen.findByRole('button', { name: '批准执行' })).toHaveClass('bg-[var(--bg-elevated)]');
    expect(screen.getByRole('button', { name: /^发送$/ })).toHaveClass('bg-[var(--bg-elevated)]');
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
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'bad.png' } }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail); fake.screenshots.set('bad.png', 'data:image/png;base64,invalid');
    await mount(fake, task.id);
    await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
    const img = await screen.findByRole('img', { name: '任务截图' });
    fireEvent.error(img);
    expect(await screen.findByText('截图不可用')).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toBeInTheDocument();
  });


  test('empty permanent state has no starter cards or duplicate browser entry, while new draft still opens', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    await mount(fake);
    expect(screen.getByRole('heading', { name: 'WALLA · 专属对话' })).toBeInTheDocument();
    expect(screen.queryByText('整理信息')).not.toBeInTheDocument();
    expect(screen.queryByText('调研网页')).not.toBeInTheDocument();
    expect(screen.queryByText('梳理计划')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '附加当前浏览器标签页' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('create-task'));
    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toHaveValue('');
    expect(screen.getByLabelText('任务消息')).toHaveFocus();
  });

  test('常驻输入区可就地切换默认模型与思考强度，并从浮层进入供应商设置', async () => {
    const fake = new FakeGoalLeadBridge(); configureCatalog(fake);
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
    const list = await screen.findByRole('listbox', { name: '示例供应商 的模型' });
    expect(within(list).queryByRole('option', { name: /隐藏模型/ })).not.toBeInTheDocument();
    await userEvent.click(within(list).getByRole('option', { name: /视觉模型/ }));
    await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({
      agent: { provider: 'example', model: 'vision-model', thinkingLevel: 'medium' },
    }));
    expect(fake.recordCalls('selectModel').at(-1)?.[0]).not.toHaveProperty('taskId');

    await userEvent.click(await screen.findByRole('button', { name: '高' }));
    await waitFor(() => expect(fake.recordCalls('selectModel').at(-1)?.[0]).toMatchObject({
      agent: { provider: 'example', model: 'vision-model', thinkingLevel: 'high' },
    }));
    await userEvent.click(screen.getByRole('button', { name: '管理供应商与认证…' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([
      { view: 'settings', settingsSection: 'model-usage' },
    ]));
  });

  test('任务详情输入区切换模型携带当前 taskId', async () => {
    const fake = new FakeGoalLeadBridge(); configureCatalog(fake);
    const task = fake.seedTask({ title: '任务级模型' });
    await mount(fake, task.id);
    await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
    const list = await screen.findByRole('listbox', { name: '示例供应商 的模型' });
    await userEvent.click(within(list).getByRole('option', { name: /视觉模型/ }));
    await waitFor(() => expect(fake.recordCalls('selectTaskModel').at(-1)?.[0]).toMatchObject({
      taskId: task.id,
      provider: 'example',
      model: 'vision-model',
    }));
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
    await userEvent.click(screen.getByRole('button', { name: '返回专属对话' }));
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
      id: 1, agentId: archivedTask.primarySessionId, runId: null, at, kind: 'status', text: '访问页面', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面' },
    }];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake, archivedTask.id);
    await userEvent.click(await screen.findByText('已执行 1 步'));
    expect(await screen.findByText('浏览器 · 已完成')).toBeInTheDocument();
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

  test('伴侣纯文本交接重建常驻草稿，不继承旧目的地和网页', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const home = fake.seedTask({ title: 'WALLA 常驻对话' });
    fake.companionState.homeTaskId = home.id;
    fake.browserTree.browsers.push({ browserId: 'browser-1', browserName: '日常浏览器', connectedAt: 1,
      tabs: [{ tabId: 7, windowId: 1, title: '旧网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] });
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: /^附加网页$/ }));
    await userEvent.click(await screen.findByRole('option', { name: /旧网页/ }));
    expect(screen.getByText(/旧网页/)).toBeInTheDocument();

    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench', handoff: { text: '只交接这一条文字', taskId: null },
    }));
    expect(await screen.findByLabelText('WALLA 消息')).toHaveValue('只交接这一条文字');
    expect(screen.queryByText(/旧网页/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /^发送$/ }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: home.id, text: '只交接这一条文字' });
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).not.toHaveProperty('target');
  });

  test('ArtifactGallery preserves in-flight screenshot load when newer screenshots arrive', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    const task = fake.seedTask({ title: '截图并发任务', status: 'running' });
    const event1 = {
      id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'change' as const, text: '首张截图', exitCode: 0,
      browserAction: { name: 'observe' as const, browserId: 'fixture-browser', tabId: 1, outcome: 'completed' as const, summary: '已观察任务页面', screenshot: 'shot-a.png' },
    };
    const event2 = {
      id: 2, agentId: task.primarySessionId, runId: null, at: '2026-01-01T00:01:00.000Z', kind: 'change' as const, text: '新增截图', exitCode: 0,
      browserAction: { name: 'observe' as const, browserId: 'fixture-browser', tabId: 1, outcome: 'completed' as const, summary: '已观察任务页面', screenshot: 'shot-b.png' },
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
    await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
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

  test('常驻对话只保留本次新建独立 Task 的紧凑引用并在切换后恢复', async () => {
    const fake = new FakeGoalLeadBridge(); configure(fake);
    fake.seedTask({ title: '历史任务', status: 'succeeded' });
    await mount(fake);
    const stream = document.querySelector('.permanent-stream') as HTMLElement;
    expect(within(stream).queryByText('历史任务')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('button', { name: '新建独立任务' }));
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '整理新的竞品报告');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    const reference = await screen.findByRole('button', { name: '打开任务 整理新的竞品报告' });
    expect(reference).toHaveTextContent('执行中');
    expect(screen.queryByRole('button', { name: '打开任务 历史任务' })).not.toBeInTheDocument();

    await userEvent.click(reference);
    expect(await screen.findByLabelText('任务标题')).toHaveValue('整理新的竞品报告');
    await userEvent.click(screen.getByRole('button', { name: '返回专属对话' }));
    expect(await screen.findByRole('button', { name: '打开任务 整理新的竞品报告' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '选择任务目的地' }));
    await userEvent.click(screen.getByRole('option', { name: '历史任务' }));
    await userEvent.type(screen.getByLabelText('WALLA 消息'), '补充历史任务');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(screen.queryByRole('button', { name: '打开任务 历史任务' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开任务 整理新的竞品报告' })).toBeInTheDocument();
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
      kind: 'status' as const,
      text: `步骤记录 ${i + 1}`,
      exitCode: 0,
    }));
    let currentDetail = { task, messages: [...messages], events, runs: [], messageCursor: 2 };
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

    expect(await screen.findByText('已执行 55 步')).toBeInTheDocument();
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

test('纯文本伴侣交接不会清空已暂存的截图', async () => {
  const fake = new FakeGoalLeadBridge(); configure(fake);
  const task = fake.seedTask({ title: '交接任务' });
  await mount(fake, task.id);

  await userEvent.click(await screen.findByRole('button', { name: '看屏幕' }));
  await waitFor(() => expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toHaveLength(1));

  act(() => {
    useAppStore.setState({ companionHandoff: { text: '继续推进（纯文本）', handoffId: crypto.randomUUID() } });
  });
  await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
    expect.objectContaining({ ok: true }),
  ]));
  expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toHaveLength(1);
});

test('⑪：新草稿首发回包失败时用实际发送的 taskId/requestId 对账，换图也不串号', async () => {
  const fake = new FakeGoalLeadBridge(); configureCatalog(fake);
  fake.agentState.settings.agent = { provider: 'example', model: 'vision-model', thinkingLevel: 'medium' };
  await mount(fake);
  await userEvent.click(screen.getByTestId('create-task'));

  // 首发前先暂存一张图，让 requestId 在发送瞬间才被轮换（草稿快照里的还是旧值）。
  act(() => {
    const scope = useAppStore.getState().screenContexts['draft'] ?? { stagedImages: [], windows: [], busy: false, error: null, permissionError: false };
    useAppStore.setState({
      screenContexts: {
        ...useAppStore.getState().screenContexts,
        draft: { ...scope, stagedImages: [{ id: 'img-first', source: 'paste', label: '首图.png', mimeType: 'image/png', previewDataUrl: 'data:image/png;base64,AA', byteLength: 2 }] },
      },
    });
  });

  const sent: Parameters<FakeGoalLeadBridge['sendTaskMessage']>[0][] = [];
  const original = fake.sendTaskMessage.bind(fake);
  fake.sendTaskMessage = async (input) => {
    sent.push(input);
    throw Object.assign(new Error('bridge dropped'), { code: 'INTERNAL_ERROR' });
  };
  fake.submission = 'applied';

  fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '首发失败也要对账' } });
  await userEvent.click(screen.getByRole('button', { name: '发送' }));

  await waitFor(() => expect(fake.recordCalls('getTaskSubmission')).toHaveLength(1));
  const created = fake.recordCalls('createTask')[0]?.[0] as { operationId: string };
  const sendCall = sent[0]!;
  const reconcile = fake.recordCalls('getTaskSubmission')[0]?.[0] as { taskId: string; requestId: string; stagedImageIds?: string[] };
  expect(created.operationId).toBeTruthy();
  expect(reconcile.taskId).toBe(sendCall.taskId);
  expect(reconcile.requestId).toBe(sendCall.requestId);
  expect(reconcile.stagedImageIds).toEqual(['img-first']);
  expect(reconcile.taskId).not.toBeUndefined();

  fake.sendTaskMessage = original;
});
