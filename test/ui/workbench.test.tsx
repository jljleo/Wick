import { useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); uninstall?.(); unsubscribe = undefined; uninstall = undefined; useAppStore.getState().resetForTest(); });
const at = '2026-01-01T00:00:00.000Z';
function reviewRun(agentId: string) {
  return { id: crypto.randomUUID(), agentId, senderAgentId: null, status: 'failed' as const, text: '核对', result: null, error: '响应丢失', startedAt: at, finishedAt: at };
}
function configure(fake: FakeWickBridge) {
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
}
function configureCatalog(fake: FakeWickBridge) {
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
async function mount(fake: FakeWickBridge, initial: string | null = null, onOpenSettings = vi.fn()) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() { const [selected, setSelected] = useState(initial); return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={onOpenSettings} />; }
  render(<Wrapper />);
  return { onOpenSettings };
}
function seedScopeImage(scope: 'draft' | 'permanent' | 'companion' | `task:${string}`, id: string, label: string) {
  act(() => {
    const current = useAppStore.getState().screenContexts[scope]
      ?? { stagedImages: [], windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0 };
    useAppStore.setState({
      screenContexts: {
        ...useAppStore.getState().screenContexts,
        [scope]: {
          ...current,
          stagedImages: [...current.stagedImages, {
            id, source: 'paste' as const, label, mimeType: 'image/png' as const,
            previewDataUrl: 'data:image/png;base64,AA==', byteLength: 1,
          }],
        },
      },
    });
  });
}

describe('Wick workbench', () => {
  test('专属对话优先列出待处理与未读交付，只打开所选任务并保留原草稿', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const pending = fake.seedTask({ title: '核对范围', status: 'waiting', pending: [{
      sessionId: crypto.randomUUID(), agentName: 'Wick', plan: null,
      request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '是否包含窄窗口？', options: [] },
    }] });
    const result = fake.seedTask({ title: '调整间距', status: 'succeeded' });
    fake.seedTask({ title: '已读的旧结果', status: 'succeeded' });
    fake.companionState.unreadTaskIds = [result.id, pending.id];
    fake.refreshIslandSurface();
    await mount(fake);
    const brief = within(await screen.findByRole('region', { name: '工作简报' }));
    const rows = brief.getAllByRole('button');
    expect(rows).toHaveLength(2);
    expect(rows[0]).toHaveTextContent(pending.title);
    expect(rows[0]).toHaveTextContent('是否包含窄窗口？');
    expect(rows[1]).toHaveTextContent(result.title);
    expect(brief.queryByText('已读的旧结果')).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Wick 消息'), '只改间距');
    await userEvent.click(rows[1]!);
    expect(await screen.findByLabelText('任务标题')).toHaveValue(result.title);
    await userEvent.click(screen.getByRole('button', { name: '返回专属对话' }));
    expect(await screen.findByLabelText('Wick 消息')).toHaveValue('只改间距');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
  });

  test('左侧栏固定常驻入口、共用状态词典且移除行内模型名', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '失败工作', status: 'failed' });
    await mount(fake, task.id);

    const sidebar = screen.getByLabelText('任务列表');
    const main = document.querySelector('.workbench-main');
    expect(sidebar.nextElementSibling).toBe(main);
    const permanent = within(sidebar).getByRole('button', { name: 'Wick · 专属对话' });
    expect(permanent).not.toHaveAttribute('aria-current');
    expect(within(sidebar).getByRole('button', { name: /失败工作/ })).toHaveTextContent('失败');
    expect(within(sidebar).queryByText('sample')).not.toBeInTheDocument();

    const resize = screen.getByRole('separator', { name: '调整任务侧栏宽度' });
    fireEvent.mouseDown(resize, { clientX: 272 });
    fireEvent.mouseMove(window, { clientX: 292 });
    fireEvent.mouseUp(window);
    expect(sidebar).toHaveStyle({ width: '292px' });

    await userEvent.click(permanent);
    expect(await screen.findByLabelText('Wick 消息')).toBeInTheDocument();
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
    const fake = new FakeWickBridge(); configure(fake);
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

  test('P1-A：另起新任务会丢弃上一份草稿的暂存图', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    seedScopeImage('draft', 'img-old', '旧图.png');
    expect(await screen.findByLabelText('预览图片 旧图.png')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('create-task'));
    expect(screen.queryByLabelText('预览图片 旧图.png')).not.toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('discardStagedImage').at(-1)).toEqual([{ id: 'img-old' }]));

    fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '全新任务' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).not.toHaveProperty('stagedImageIds');
  });

  test('P1-A：提交后立刻新建任务不会重复携带已提交的暂存图', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    fake.completeImagesImmediately = false;
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    seedScopeImage('draft', 'img-sent', '已发图.png');
    fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '第一条' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ text: '第一条', stagedImageIds: ['img-sent'] });
    expect(await screen.findByLabelText('任务标题')).toHaveValue('第一条');

    fireEvent.keyDown(window, { key: 'n', metaKey: true });
    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.queryByLabelText('预览图片 已发图.png')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '第二条' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendTaskMessage')[1]?.[0]).not.toHaveProperty('stagedImageIds');
  });

  test('输入区区分 Task 实际模型与常驻默认模型', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '专属模型任务' });
    fake.workspace.tasks[0]!.participants = [{ sessionId: task.primarySessionId, name: 'Wick', model: { provider: 'example', model: 'task-special-model', thinkingLevel: 'medium' }, status: 'idle', action: '', error: null, skillIds: ['browser-use'], toolIds: ['list_tabs'] }];
    await mount(fake, task.id);
    await waitFor(() => expect(screen.getAllByText('task-special-model')).toHaveLength(2));
    await userEvent.click(screen.getByRole('button', { name: '返回专属对话' }));
    expect(screen.getByText('sample')).toBeInTheDocument();
    expect(screen.queryByText('task-special-model')).not.toBeInTheDocument();
  });

  test('S08-4：后台任务运行并同步工作台时 Home 仍可发送', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    fake.seedTask({ title: '后台运行任务', status: 'running' });
    await act(async () => { await useAppStore.getState().refreshWorkspace(); });
    expect(useAppStore.getState().workspace?.tasks.filter(task => task.status === 'running')).toHaveLength(1);
    const input = screen.getByLabelText('Wick 消息');
    await userEvent.type(input, '同步期间发送');
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(input).toHaveValue('');
  });

  test('Home 可选择浏览器标签并随消息发送，交接后仍保留同一目标', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    fake.browserTree.browsers = [{
      browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
      tabs: [{ tabId: 8, windowId: 1, title: '示例页', url: 'https://example.com/', active: true, pinned: false, debuggerAttached: false }],
    }];
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 示例页/ }));
    await userEvent.type(screen.getByLabelText('Wick 消息'), '读取这个标签页');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      text: '读取这个标签页', target: { browserId: 'chrome-1', tabId: 8 },
    });

    await act(async () => {
      fake.emitCompanionEvent({
        kind: 'navigate', view: 'workbench',
        handoff: { text: '继续看交接标签', taskId: null, target: { browserId: 'chrome-1', tabId: 8 } },
      });
    });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendHomeMessage')[1]?.[0]).toMatchObject({
      text: '继续看交接标签', target: { browserId: 'chrome-1', tabId: 8 },
    });
  });

  test('Home 语音捕获与失败重试都保留浏览器目标和请求身份', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    fake.browserTree.browsers = [{
      browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
      tabs: [{ tabId: 8, windowId: 1, title: '示例页', url: 'https://example.com/', active: true, pinned: false, debuggerAttached: false }],
    }];
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 示例页/ }));
    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)?.[0]).toMatchObject({
      target: { kind: 'home' }, browserTarget: { browserId: 'chrome-1', tabId: 8 },
    });

    await userEvent.type(screen.getByLabelText('Wick 消息'), '失败后继续读取');
    fake.setNextCallError('sendHomeMessage', { code: 'INTERNAL_ERROR', message: '模拟网络中断' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(2));
    const [first, second] = fake.recordCalls('sendHomeMessage');
    expect(first?.[0]).toMatchObject({ target: { browserId: 'chrome-1', tabId: 8 } });
    expect(second?.[0]).toMatchObject({ target: { browserId: 'chrome-1', tabId: 8 } });
    expect(second?.[0]).toMatchObject({ requestId: (first?.[0] as { requestId: string }).requestId });
  });

  test('Home 已有标签时，交接不同标签必须确认且可保留原目标', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    fake.browserTree.browsers = [{
      browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
      tabs: [
        { tabId: 8, windowId: 1, title: '当前页', url: 'https://example.com/current', active: true, pinned: false, debuggerAttached: false },
        { tabId: 9, windowId: 1, title: '另一页', url: 'https://example.com/other', active: false, pinned: false, debuggerAttached: false },
      ],
    }];
    await mount(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 当前页/ }));
    await act(async () => {
      fake.emitCompanionEvent({
        kind: 'navigate', view: 'workbench',
        handoff: { text: '', taskId: null, target: { browserId: 'chrome-1', tabId: 9 } },
      });
    });
    expect(await screen.findByRole('region', { name: '伴侣草稿待确认' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '保留当前草稿' }));
    await userEvent.type(screen.getByLabelText('Wick 消息'), '继续使用当前标签');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      target: { browserId: 'chrome-1', tabId: 8 },
    });
  });

  test('历史 Task 不混排进常驻流，可从左栏进入完整对话', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '工作报告', status: 'failed' });
    const detail = await fake.getTask({ taskId: task.id });
    const message = { at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null };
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
    const fake = new FakeWickBridge(); configure(fake);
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
    const fake = new FakeWickBridge(); configure(fake);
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
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '正文任务', status: 'succeeded' });
    const detail = await fake.getTask({ taskId: task.id });
    detail.messages.push({ id: crypto.randomUUID(), role: 'assistant', text: '独特的正文短语', at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null });
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    await mount(fake);
    await userEvent.type(screen.getByLabelText('搜索任务'), '独特的正文短语');
    expect(await screen.findByRole('button', { name: /正文任务/ })).toBeInTheDocument();
  });

  test('空态使用 Wick 品牌并保持安静聚焦', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    expect(screen.getByTestId('walla-buddy-svg')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Wick · 专属对话' })).toBeInTheDocument();
    expect(screen.queryByText('把笔记或会议纪要整理成摘要与行动项')).not.toBeInTheDocument();
    expect(screen.queryByText('比较多个网页中的方案、价格与结论')).not.toBeInTheDocument();
    expect(screen.queryByText('把目标拆成步骤、优先级与检查清单')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '附加当前浏览器标签页' })).not.toBeInTheDocument();
  });

  test('onboarding navigates to model settings and draft-first creation waits for submit', async () => {
    const fake = new FakeWickBridge();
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
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    const input = screen.getByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(fake.recordCalls('createTask')).toHaveLength(0);

    fireEvent.change(input, { target: { value: '保留这条新任务草稿' } });
    fake.setNextCallError('sendTaskMessage', { code: 'WICK_500', message: '发送失败' });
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
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    await userEvent.click(screen.getByTestId('create-task'));
    const input = screen.getByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '原始标题' } });
    fake.setNextCallError('sendTaskMessage', { code: 'WICK_500', message: '发送失败' });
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
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '原始标题' });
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
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'Wick', request: null, plan: { planId, revision: 1, change: 'initial', summary: '计划摘要', details: '计划详情', reason: '原因', basis: '依据', phase: 'proposed' } },
      { sessionId, agentName: 'Wick', plan: null, request: { kind: 'input', requestId, prompt: '请补充信息', options: [] } },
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
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const task = fake.seedTask({ title: '核对结果', primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true });
    await mount(fake, task.id);
    expect(await screen.findByText('请先核对外部执行结果')).toBeInTheDocument();
    const input = await screen.findByLabelText('任务消息');
    expect(input).toBeDisabled();
    expect(screen.getByRole('button', { name: '发送' })).toHaveClass('bg-[var(--bg-elevated)]');
    expect(screen.getByRole('button', { name: '我已核对并确认' })).toHaveClass('bg-[var(--accent-solid)]');
    await userEvent.click(screen.getByRole('button', { name: '我已核对并确认' }));
    await waitFor(() => expect(screen.queryByText('请先核对外部执行结果')).not.toBeInTheDocument());
    expect(input).not.toBeDisabled();
    const refreshed = (await fake.getTask({ taskId: task.id })).task;
    expect(refreshed.browserOutcomeUncertain).toBe(true);
    expect(refreshed.browserOutcomeReviewedRunId).toBe(run.id);
    expect(fake.recordCalls('reviewBrowserOutcome').at(-1)).toEqual([{ taskId: task.id, runId: task.latestRun!.id }]);
  });

  test('screenshot gallery opens preview and isolates rejected images', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '截图任务' });
    const detail = await fake.getTask({ taskId: task.id });
    const makeEvent = (id: number, path: string) => ({ id, agentId: task.primarySessionId, runId: null, at,
      kind: 'change' as const, text: '截图', exitCode: 0,
      browserAction: { name: 'observe' as const, browserId: 'fixture-browser', tabId: 1, outcome: 'completed' as const, summary: '已观察任务页面', screenshot: path } });
    detail.events = [makeEvent(1, 'missing.png'), makeEvent(2, 'good.png')];
    vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
    fake.screenshots.set('good.png', 'data:image/png;base64,iVBORw0KGgo=');
    fake.setNextCallError('getTaskScreenshot', { code: 'WICK_403', message: '禁止访问' });
    await mount(fake, task.id);
    await userEvent.click(await screen.findByText('已执行 2 步 · 含 2 张截图'));
    expect(await screen.findByText('截图不可用')).toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByRole('img', { name: '截图预览' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
    await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  });

  test('paused intervention rejects over-limit content and running exposes pause and stop', async () => {
    const fake = new FakeWickBridge(); configure(fake); const paused = fake.seedTask({ title: '暂停任务', status: 'paused', paused: true });
    await mount(fake, paused.id);
    const input = await screen.findByLabelText('任务消息');
    fireEvent.change(input, { target: { value: '字'.repeat(4001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送介入指令' }));
    expect(screen.getByRole('alert')).toHaveTextContent('4000');
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
  });

  test('running pause control calls pauseTask', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '执行中', status: 'running' });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(fake.recordCalls('pauseTask').at(-1)).toEqual([{ taskId: task.id }]));
  });

  for (const result of ['applied', 'not-applied', 'ambiguous'] as const) {
    test(`lost response ${result} reconciles without silently resending`, async () => {
      const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '恢复提交' });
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

  test('D1 并发模式：409 冲突直接透传宿主错误并保留草稿，不把其他运行/等待任务当成阻塞源', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    fake.seedTask({ title: '其他正在执行的任务', status: 'running' });
    fake.seedTask({ title: '其他等待处理的任务', status: 'waiting' });
    const task = fake.seedTask({ title: '当前任务' });
    await mount(fake, task.id);
    fake.setNextCallError('sendTaskMessage', { code: 'WICK_409', message: '该任务正在执行中，请稍候。' });
    const input = await screen.findByLabelText('任务消息');
    await userEvent.type(input, '不能丢的草稿');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('该任务正在执行中，请稍候。');
    expect(alert).not.toHaveTextContent('其他正在执行的任务');
    expect(alert).not.toHaveTextContent('其他等待处理的任务');
    expect(screen.queryByRole('button', { name: '查看正在执行的任务' })).not.toBeInTheDocument();
    expect(input).toHaveValue('不能丢的草稿');
  });

  test('running stop control calls cancelTask', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '执行中', status: 'running' });
    await mount(fake, task.id);
    await screen.findByLabelText('任务消息');
    await userEvent.click(screen.getByRole('button', { name: '停止' }));
    await waitFor(() => expect(fake.recordCalls('cancelTask').at(-1)).toEqual([{ taskId: task.id }]));
  });

  test('archived task can be restored but cannot send before restoration', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '已归档', archivedAt: at });
    await mount(fake, task.id);
    expect(await screen.findByText('恢复归档后可继续')).toBeInTheDocument();
    expect(await screen.findByLabelText('任务消息')).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: '更多任务操作' }));
    await userEvent.click(screen.getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(fake.recordCalls('archiveTask').at(-1)).toEqual([{ taskId: task.id, archived: false }]));
    await waitFor(() => expect(screen.getByLabelText('任务消息')).not.toBeDisabled());
  });

  test('normal sends reject whitespace and overlong content', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '验证长度' });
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
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '输入体验' });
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

  test('未配置模型时设置入口优先于 Intervention 主操作', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'Wick', request: null, plan: { planId, revision: 1, change: 'initial', summary: '待批准方案', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } },
    ] });
    await mount(fake, task.id);
    expect(screen.getByRole('button', { name: '配置模型' })).toHaveClass('bg-[var(--accent-solid)]');
    expect(await screen.findByRole('button', { name: '批准执行' })).toHaveClass('bg-[var(--bg-elevated)]');
    expect(screen.getByRole('button', { name: /^发送$/ })).toHaveClass('bg-[var(--bg-elevated)]');
  });

  test('高危审批在工作台展示目标与风险，批准不再提供永久免批', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', request: null, plan: null,
      approval: { approvalId, phase: 'requested', capability: 'desktop_click', actionSummary: '点击「发送」',
        targetApp: 'Safari', targetElement: '发送按钮', riskReason: '会提交表单' } }] });
    await mount(fake, task.id);
    expect(await screen.findByText('目标应用：Safari')).toBeInTheDocument();
    expect(screen.getByText('目标元素：发送按钮')).toBeInTheDocument();
    expect(screen.getByText('风险：会提交表单')).toBeInTheDocument();
    expect(screen.queryByText(/永久/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '仅本次任务' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '长期授权' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '批准本次' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      { taskId: task.id, sessionId, approvalId, approved: true },
    ]));
  });

  test('Folder Grant 审批在工作台展示详情与告警，并透传长期授权范围', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', request: null, plan: null,
      approval: { approvalId, phase: 'requested', capability: 'folder_grant', actionSummary: '授予写入 Documents/项目',
        targetApp: 'Finder', riskReason: '需要写入用户目录',
        detailLines: ['路径：~/Documents/项目', '可写范围：项目目录及其子目录'],
        sandboxWarning: '当前环境无法启用 OS 沙箱，请确认命令来源。',
        grantScopeOptions: ['task', 'persistent'] } }] });
    await mount(fake, task.id);
    expect(await screen.findByText('路径：~/Documents/项目')).toBeInTheDocument();
    expect(screen.getByText('当前环境无法启用 OS 沙箱，请确认命令来源。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '仅本次任务' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '批准本次' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '长期授权' }));
    expect(screen.queryByRole('button', { name: '批准本次' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '确认长期授权' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      { taskId: task.id, sessionId, approvalId, approved: true, grantScope: 'persistent' },
    ]));
  });

  test('同任务两会话共用审批 ID，切换长期授权只影响对应卡片', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [0, 1].map(i => ({
      sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: null,
      approval: { approvalId, phase: 'requested', capability: 'folder_grant', actionSummary: '目录' + i,
        targetApp: 'Finder', riskReason: '写入', grantScopeOptions: ['task', 'persistent'] },
    })) });
    await mount(fake, task.id);
    await userEvent.click((await screen.findAllByRole('button', { name: '长期授权' }))[0]!);
    expect(screen.getAllByRole('button', { name: '确认长期授权' })).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: '批准本次' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      { taskId: task.id, sessionId: task.pending[1]!.sessionId, approvalId, approved: true, grantScope: 'task' },
    ]));
  });

  test('a rejected plan and an option answer preserve exact identities', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const planId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [
      { sessionId, agentName: 'Wick', request: null, plan: { planId, revision: 3, change: 'material', summary: '待选方案', details: '详情', reason: '原因', basis: '依据', phase: 'proposed' } },
      { sessionId, agentName: 'Wick', plan: null, request: { kind: 'choice', requestId, prompt: '请选择', options: [{ id: 'a', label: '选项甲' }, { id: 'b', label: '选项乙' }] } },
    ] });
    await mount(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '暂不采用' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([{ taskId: task.id, sessionId, planId, revision: 3, accepted: false }]));
    await userEvent.click(screen.getByRole('button', { name: '选项乙' }));
    await userEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { optionId: 'b' } }]));
  });

  test('a corrupt screenshot becomes an individual error without crashing', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ title: '损坏截图' });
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
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    expect(screen.getByRole('heading', { name: 'Wick · 专属对话' })).toBeInTheDocument();
    expect(screen.queryByText('整理信息')).not.toBeInTheDocument();
    expect(screen.queryByText('调研网页')).not.toBeInTheDocument();
    expect(screen.queryByText('梳理计划')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '附加当前浏览器标签页' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByTestId('create-task'));
    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toHaveValue('');
    expect(screen.getByLabelText('任务消息')).toHaveFocus();
  });

  test('任务详情输入区切换模型携带当前 taskId', async () => {
    const fake = new FakeWickBridge(); configureCatalog(fake);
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

  test('P2：模型选择器支持方向键在选项间移动', async () => {
    const fake = new FakeWickBridge(); configureCatalog(fake);
    const task = fake.seedTask({ title: '键盘模型' });
    await mount(fake, task.id);
    await userEvent.click(await screen.findByRole('button', { name: '选择模型' }));
    const list = await screen.findByRole('listbox', { name: '示例供应商 的模型' });
    const options = within(list).getAllByRole('option');
    expect(options).toHaveLength(2);
    options[0]!.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(options[1]).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(options[0]).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(options.at(-1)).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(options[0]).toHaveFocus();
    await userEvent.keyboard('{End}');
    expect(options.at(-1)).toHaveFocus();
    await userEvent.keyboard('{Home}');
    expect(options[0]).toHaveFocus();
  });

  test('pending input blocks normal sending until the user answers', async () => {
    const fake = new FakeWickBridge(); configure(fake); const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', plan: null, request: { kind: 'input', requestId, prompt: '补充内容', options: [] } }] });
    await mount(fake, task.id);
    expect(await screen.findByText('请先处理上方待办。')).toBeInTheDocument();
    expect(await screen.findByLabelText('任务消息')).toBeDisabled();
    await userEvent.type(screen.getByLabelText('补充回答'), '已补充');
    await userEvent.click(screen.getByRole('button', { name: '提交回答' }));
    await waitFor(() => expect(screen.getByLabelText('任务消息')).not.toBeDisabled());
  });


  test('reviewed historical uncertainty does not re-block a task', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const sessionId = crypto.randomUUID(); const run = reviewRun(sessionId);
    const task = fake.seedTask({ primarySessionId: sessionId, latestRun: run, browserOutcomeUncertain: true, browserOutcomeReviewedRunId: run.id });
    await mount(fake, task.id);
    expect(await screen.findByLabelText('任务消息')).not.toBeDisabled();
    expect(screen.queryByRole('button', { name: '我已核对并确认' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '待处理队列' })).not.toBeInTheDocument();
  });

  test('paused intervention sends with a unique request identity', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({ status: 'paused', paused: true });
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '调整方向');
    await userEvent.click(screen.getByRole('button', { name: '发送介入指令' }));
    await waitFor(() => expect(fake.recordCalls('interveneTask').at(-1)?.[0]).toMatchObject({ taskId: task.id, text: '调整方向', requestId: expect.any(String) }));
  });

  test('manual retry after an unconfirmed send uses the same request identity', async () => {
    const fake = new FakeWickBridge(); configure(fake); const task = fake.seedTask({});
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
    const fake = new FakeWickBridge(); configure(fake); const sessionId = crypto.randomUUID(); const requestId = crypto.randomUUID();
    const task = fake.seedTask({ pending: [{ sessionId, agentName: 'Wick', plan: null, request: { kind: 'confirmation', requestId, prompt: '是否继续', options: [] } }] });
    await mount(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '暂不确认' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{ taskId: task.id, sessionId, requestId, answer: { confirmed: false } }]));
  });

  test('localized execution trace renders Chinese labels and archived view hides active alerts', async () => {
    const fake = new FakeWickBridge(); configure(fake);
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
    const fake = new FakeWickBridge(); configure(fake);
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

  test('伴侣纯文本交接重建常驻草稿', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const home = fake.workspace.home!;
    await mount(fake);
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench', handoff: { text: '只交接这一条文字', taskId: null },
    }));
    expect(await screen.findByLabelText('Wick 消息')).toHaveValue('只交接这一条文字');
    await userEvent.click(screen.getByRole('button', { name: /^发送$/ }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({ text: '只交接这一条文字' });
    expect(home.id).toBeTruthy();
  });

  test('P1-B：伴侣“新建独立任务”交接打开新任务输入框，不覆盖当前任务草稿', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '原任务', status: 'succeeded' });
    await mount(fake, task.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), '原任务草稿');

    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '岛上的新任务', taskId: null, newTask: true, handoffId: crypto.randomUUID() },
    }));

    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toHaveValue('岛上的新任务');
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId: expect.any(String), ok: true },
    ]));

    await userEvent.click(screen.getByRole('button', { name: /原任务/ }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue('原任务');
    expect(screen.getByLabelText('任务消息')).toHaveValue('原任务草稿');
  });

  test('伴侣 handoff 把已暂存文件 Context 也 adopt 到目标草稿', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    const staged = await fake.stageFileContext({ scope: 'companion', paths: ['/tmp/handoff-notes.md'] });
    const fileId = staged.items[0]!.id;
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '', taskId: null, handoffId: crypto.randomUUID(), stagedFileContextIds: [fileId] },
    }));

    expect(await screen.findByText('handoff-notes.md')).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('adoptFileContext').at(-1)).toEqual([{
      ids: [fileId], scope: 'workbench',
    }]));
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId: expect.any(String), ok: true },
    ]));
  });

  test('P1-B：伴侣空草稿选择新建任务时打开空白新任务输入框', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '', taskId: null, newTask: true },
    }));

    expect(await screen.findByRole('heading', { name: '新任务' })).toBeInTheDocument();
    expect(screen.getByLabelText('任务消息')).toHaveValue('');
    expect(fake.recordCalls('acknowledgeCompanionHandoff')).toHaveLength(0);
  });

  test('P1-C：常驻已有草稿时伴侣交接先确认，保留与替换都不丢文字和附件', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    fireEvent.change(screen.getByLabelText('Wick 消息'), { target: { value: '我自己的草稿' } });
    seedScopeImage('permanent', 'img-mine', '我的图.png');
    expect(await screen.findByLabelText('预览图片 我的图.png')).toBeInTheDocument();

    const incoming = await fake.stageImageAttachment({ source: 'paste', label: '交接图.png', mimeType: 'image/png', dataBase64: 'AA==' });
    const firstHandoffId = crypto.randomUUID();
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '岛上的草稿', taskId: null, handoffId: firstHandoffId, stagedImageIds: [incoming.id] },
    }));

    const banner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    expect(within(banner).getByText(/岛上的草稿/)).toBeInTheDocument();
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('我自己的草稿');
    expect(screen.getByLabelText('预览图片 我的图.png')).toBeInTheDocument();
    expect(fake.recordCalls('adoptStagedImages')).toHaveLength(0);
    expect(fake.recordCalls('acknowledgeCompanionHandoff')).toHaveLength(0);

    await userEvent.click(within(banner).getByRole('button', { name: '保留当前草稿' }));
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId: firstHandoffId, ok: false },
    ]));
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('我自己的草稿');
    expect(screen.getByLabelText('预览图片 我的图.png')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '伴侣草稿待确认' })).not.toBeInTheDocument();

    const second = await fake.stageImageAttachment({ source: 'paste', label: '第二张交接图.png', mimeType: 'image/png', dataBase64: 'AA==' });
    const secondHandoffId = crypto.randomUUID();
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '第二次交接', taskId: null, handoffId: secondHandoffId, stagedImageIds: [second.id] },
    }));
    await userEvent.click(await screen.findByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(fake.recordCalls('adoptStagedImages').at(-1)).toEqual([
      { ids: [second.id], discardIds: ['img-mine'] },
    ]));
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId: secondHandoffId, ok: true },
    ]));
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('第二次交接');
    expect(screen.getByLabelText('预览图片 第二张交接图.png')).toBeInTheDocument();
    expect(screen.queryByLabelText('预览图片 我的图.png')).not.toBeInTheDocument();
  });

  test('P1-C：已有文字时仅附件交接也要先确认，替换才清空文字并换图', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    await mount(fake);
    fireEvent.change(screen.getByLabelText('Wick 消息'), { target: { value: '不能丢的文字' } });
    seedScopeImage('permanent', 'img-mine', '我的图.png');
    expect(await screen.findByLabelText('预览图片 我的图.png')).toBeInTheDocument();

    const incoming = await fake.stageImageAttachment({ source: 'paste', label: '只有图.png', mimeType: 'image/png', dataBase64: 'AA==' });
    const handoffId = crypto.randomUUID();
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench',
      handoff: { text: '', taskId: null, handoffId, stagedImageIds: [incoming.id] },
    }));

    const banner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    expect(within(banner).getByText('含 1 个附件')).toBeInTheDocument();
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('不能丢的文字');
    expect(fake.recordCalls('adoptStagedImages')).toHaveLength(0);

    await userEvent.click(within(banner).getByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(fake.recordCalls('adoptStagedImages').at(-1)).toEqual([
      { ids: [incoming.id], discardIds: ['img-mine'] },
    ]));
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId, ok: true },
    ]));
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('');
    expect(screen.getByLabelText('预览图片 只有图.png')).toBeInTheDocument();
  });

  test('P1-C：新的交接到来时旧确认项自动放弃且不残留', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const taskA = fake.seedTask({ title: '任务 A', status: 'succeeded' });
    const taskB = fake.seedTask({ title: '任务 B', status: 'succeeded' });
    await mount(fake, taskA.id);
    await userEvent.type(await screen.findByLabelText('任务消息'), 'A 原草稿');

    const firstHandoffId = crypto.randomUUID();
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench', taskId: taskA.id,
      handoff: { text: '第一份岛内草稿', taskId: taskA.id, handoffId: firstHandoffId },
    }));
    expect(await screen.findByRole('region', { name: '伴侣草稿待确认' })).toBeInTheDocument();

    const secondHandoffId = crypto.randomUUID();
    act(() => fake.emitCompanionEvent({
      kind: 'navigate', view: 'workbench', taskId: taskB.id,
      handoff: { text: '任务 B 的草稿', taskId: taskB.id, handoffId: secondHandoffId },
    }));

    expect(await screen.findByLabelText('任务标题')).toHaveValue('任务 B');
    expect(await screen.findByLabelText('任务消息')).toHaveValue('任务 B 的草稿');
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff')).toContainEqual([
      { handoffId: firstHandoffId, ok: false },
    ]));
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
      { handoffId: secondHandoffId, ok: true },
    ]));
    expect(screen.queryByRole('region', { name: '伴侣草稿待确认' })).not.toBeInTheDocument();
  });

  test('ArtifactGallery preserves in-flight screenshot load when newer screenshots arrive', async () => {
    const fake = new FakeWickBridge(); configure(fake);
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
    const fake = new FakeWickBridge(); configure(fake);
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

  test('TaskDetail 手动展开 55 条执行记录保留阅读位置，新消息仅在贴底时自动跟随', async () => {
    const fake = new FakeWickBridge(); configure(fake);
    const task = fake.seedTask({ title: '长执行记录任务', status: 'succeeded' });
    const messageMeta = { at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null };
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
  const fake = new FakeWickBridge(); configure(fake);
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
  const fake = new FakeWickBridge(); configureCatalog(fake);
  fake.agentState.settings.agent = { provider: 'example', model: 'vision-model', thinkingLevel: 'medium' };
  await mount(fake);
  await userEvent.click(screen.getByTestId('create-task'));

  // 首发前先暂存一张图，让 requestId 在发送瞬间才被轮换（草稿快照里的还是旧值）。
  act(() => {
    const scope = useAppStore.getState().screenContexts['draft'] ?? { stagedImages: [], windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0 };
    useAppStore.setState({
      screenContexts: {
        ...useAppStore.getState().screenContexts,
        draft: { ...scope, stagedImages: [{ id: 'img-first', source: 'paste', label: '首图.png', mimeType: 'image/png', previewDataUrl: 'data:image/png;base64,AA', byteLength: 2 }] },
      },
    });
  });

  const sent: Parameters<FakeWickBridge['sendTaskMessage']>[0][] = [];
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

test('建任务期间草稿被同文交接替换时，旧 taskId 不得并进新草稿', async () => {
  const fake = new FakeWickBridge(); configure(fake);
  await mount(fake);
  await userEvent.click(screen.getByTestId('create-task'));

  // 卡住建任务回包，让交接在 await 期间落地并替换草稿。
  let releaseCreate!: () => void;
  const createGate = new Promise<void>(resolve => { releaseCreate = resolve; });
  const originalCreate = fake.createTask.bind(fake);
  fake.createTask = async (input) => {
    await createGate;
    return originalCreate(input);
  };

  fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '同一句草稿' } });
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await screen.findByRole('button', { name: '创建中' });

  act(() => {
    useAppStore.setState({ companionHandoff: { text: '同一句草稿', newTask: true, handoffId: crypto.randomUUID() } });
  });
  await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff').at(-1)).toEqual([
    expect.objectContaining({ ok: true }),
  ]));

  releaseCreate();
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
  await screen.findByRole('button', { name: '发送' });
  expect(screen.getByLabelText('任务消息')).toHaveValue('同一句草稿');

  // 新草稿是新的一份：再次发送必须新建任务，而不是落进上一份草稿建出的任务。
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
  expect(fake.recordCalls('createTask')).toHaveLength(2);
  const sends = fake.recordCalls('sendTaskMessage') as [{ taskId: string }][];
  expect(sends[1]?.[0].taskId).not.toBe(sends[0]?.[0].taskId);
});

test('后台有任务运行时，工作台新建草稿仍可并发提交并进入运行态', async () => {
  const fake = new FakeWickBridge(); configure(fake);
  const running = fake.seedTask({ title: '运行中的后台任务', status: 'running' });
  await mount(fake);
  expect(useAppStore.getState().workspace?.tasks.filter(task => task.status === 'running').map(task => task.id)).toEqual([running.id]);

  await userEvent.click(screen.getByTestId('create-task'));
  fireEvent.change(screen.getByLabelText('任务消息'), { target: { value: '并发执行的新草稿任务' } });
  const sendButton = screen.getByRole('button', { name: '发送' });
  expect(sendButton).not.toBeDisabled();
  await userEvent.click(sendButton);

  await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
  expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ text: '并发执行的新草稿任务' });
  await waitFor(() => {
    const runningIds = useAppStore.getState().workspace?.tasks
      .filter(item => item.status === 'running')
      .map(item => item.id) ?? [];
    expect(runningIds).toHaveLength(2);
    expect(runningIds).toContain(running.id);
    expect(useAppStore.getState().workspace?.tasks.find(item => item.title === '并发执行的新草稿任务')?.status).toBe('running');
  });
});

test('C07-2 工作台只上报当前查看的任务，窗口聚焦与卸载都按逐条已读处理', async () => {
  const fake = new FakeWickBridge(); configure(fake);
  const taskA = fake.seedTask({ title: '任务 A', status: 'succeeded' });
  const taskB = fake.seedTask({ title: '任务 B', status: 'succeeded' });
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  fake.companionState.unreadTaskIds = [taskA.id, taskB.id];

  const view = render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  await waitFor(() => expect(fake.recordCalls('setCompanionFocusTask').at(-1)).toEqual([{ taskId: null }]));
  // 仅工作台窗口聚焦、未选中任务时不得清空任何未读交付。
  expect(fake.companionState.unreadTaskIds).toEqual([taskA.id, taskB.id]);

  view.rerender(<WorkbenchView selectedTaskId={taskA.id} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  await waitFor(() => expect(fake.recordCalls('setCompanionFocusTask').at(-1)).toEqual([{ taskId: taskA.id }]));
  expect(fake.companionState.unreadTaskIds).toEqual([taskB.id]);

  view.rerender(<WorkbenchView selectedTaskId={taskB.id} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  await waitFor(() => expect(fake.recordCalls('setCompanionFocusTask').at(-1)).toEqual([{ taskId: taskB.id }]));
  expect(fake.companionState.unreadTaskIds).toBeUndefined();

  view.rerender(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  await waitFor(() => expect(fake.recordCalls('setCompanionFocusTask').at(-1)).toEqual([{ taskId: null }]));

  const callsBeforeUnmount = fake.recordCalls('setCompanionFocusTask').length;
  view.unmount();
  await waitFor(() => expect(fake.recordCalls('setCompanionFocusTask').length).toBeGreaterThan(callsBeforeUnmount));
  expect(fake.recordCalls('setCompanionFocusTask').at(-1)).toEqual([{ taskId: null }]);
  // 只上报被查看的那一个任务，绝不把整组未读一起清除。
  for (const [input] of fake.recordCalls('setCompanionFocusTask') as [{ taskId: string | null }][]) {
    expect(Array.isArray(input)).toBe(false);
    expect(Object.keys(input)).toEqual(['taskId']);
    expect([null, taskA.id, taskB.id]).toContain(input.taskId);
  }
});
