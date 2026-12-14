import { useState } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { Progress } from '../../src/renderer/components/ui/progress.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

const at = '2026-01-01T00:00:00.000Z';
let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  unsubscribe?.(); uninstall?.();
  unsubscribe = undefined; uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeGoalLeadBridge, taskId: string) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() {
    const [selected, setSelected] = useState<string | null>(taskId);
    return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={vi.fn()} />;
  }
  render(<Wrapper />);
}

test('多轮 Run 时间轴位于对应回复上方，截图只读取所属事件', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '多轮执行', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const firstRunId = crypto.randomUUID(); const secondRunId = crypto.randomUUID();
  detail.runs = [firstRunId, secondRunId].map(id => ({
    id, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded' as const,
    text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at,
  }));
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
  detail.messages = [
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'user', text: '第一次请求' },
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'assistant', text: '第一次回答' },
    { ...meta, id: crypto.randomUUID(), runId: secondRunId, role: 'user', text: '第二次请求' },
    { ...meta, id: crypto.randomUUID(), runId: secondRunId, role: 'assistant', text: '第二次回答' },
  ];
  detail.events = [
    { id: 1, agentId: task.primarySessionId, runId: firstRunId, at, kind: 'status', text: '第一轮步骤', exitCode: 0 },
    { id: 2, agentId: task.primarySessionId, runId: secondRunId, at, kind: 'status', text: '第二轮步骤', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'second.png' } },
  ];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('second.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const firstSummary = await screen.findByText('已执行 1 步');
  const secondSummary = screen.getByText('已执行 1 步 · 含 1 张截图');
  expect(firstSummary.compareDocumentPosition(screen.getByText('第一次回答')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(secondSummary.compareDocumentPosition(screen.getByText('第二次回答')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText('第一轮步骤')).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();

  await userEvent.click(secondSummary);
  expect(screen.getByText('第二轮步骤')).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toEqual([[{
    taskId: task.id, sessionId: task.primarySessionId, eventId: 2, path: 'second.png',
  }]]);
  expect(screen.queryByText('第一轮步骤')).not.toBeInTheDocument();
});

test('空文本截图事件仍计入 Run 并可展开查看', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '截图证据', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [
    { id: crypto.randomUUID(), runId, role: 'user', text: '请求', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null },
    { id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null },
  ];
  detail.events = [
    { id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '文字步骤', exitCode: 0 },
    { id: 2, agentId: task.primarySessionId, runId, at, kind: 'status', text: '', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'only-shot.png' } },
  ];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('only-shot.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('已执行 1 步 · 含 1 张截图');
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(0);
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toEqual([[{
    taskId: task.id, sessionId: task.primarySessionId, eventId: 2, path: 'only-shot.png',
  }]]);
});

test('纯文件 Run 即使没有截图也渲染任务产物本地文件', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '纯文件产物', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  detail.events = [{
    id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '写入报告', exitCode: 0,
    localFileAction: {
      action: 'write', outcome: 'completed', scope: 'artifact', path: 'report.md',
      sizeBytes: 42, summary: '已写入 report.md',
    },
  }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const summary = await screen.findByText('已执行 1 步 · 含 1 个文件');
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();
  await userEvent.click(summary);
  expect(await screen.findByText('本地文件')).toBeInTheDocument();
  expect(screen.getAllByText('report.md').length).toBeGreaterThan(0);
});

test('失败 Run 的时间轴位于对应 system 结果上方', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '失败轮次', status: 'failed' });
  const detail = await fake.getTask({ taskId: task.id });
  const firstRunId = crypto.randomUUID(); const failedRunId = crypto.randomUUID();
  detail.runs = [
    { id: firstRunId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '第一轮', result: '第一轮回复', error: null, startedAt: at, finishedAt: at },
    { id: failedRunId, agentId: task.primarySessionId, senderAgentId: null, status: 'failed', text: '第二轮', result: null, error: '失败结果', startedAt: at, finishedAt: at },
  ];
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
  detail.messages = [
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'user', text: '第一轮' },
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'assistant', text: '第一轮回复' },
    { ...meta, id: crypto.randomUUID(), runId: failedRunId, role: 'user', text: '第二轮' },
    { ...meta, id: crypto.randomUUID(), runId: failedRunId, role: 'system', text: '失败结果' },
  ];
  detail.events = [1, 2].map(id => ({ id, agentId: task.primarySessionId, runId: id === 1 ? firstRunId : failedRunId, at, kind: 'status' as const, text: `步骤 ${id}`, exitCode: 0 }));
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const summaries = await screen.findAllByText('已执行 1 步');
  expect(summaries).toHaveLength(2);
  const failedTrace = summaries[1]!;
  expect(failedTrace.compareDocumentPosition(screen.getByText('失败结果')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(failedTrace.compareDocumentPosition(screen.getByText('第二轮')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(summaries[0]!.compareDocumentPosition(screen.getByText('第一轮回复')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

test('活跃 Run 在首个事件前紧跟用户指令显示等待进度', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '等待首个步骤', status: 'running' });
  const runId = crypto.randomUUID();
  const detail = await fake.getTask({ taskId: task.id });
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '正在请求', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'user', text: '请执行当前请求', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  detail.events = [];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const summary = await screen.findByText('正在执行 · 等待执行进展');
  expect(screen.getByText('请执行当前请求').compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: '当前执行进度' })).toBeInTheDocument();
});

test('时间轴折叠后重展开保留截图缓存', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '截图缓存', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'cached.png' } }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('cached.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('已执行 1 步 · 含 1 张截图');
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  await userEvent.click(summary);
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
});

test('切换任务后返回复用已加载截图缓存', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '缓存截图任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '无关任务', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'switch-cache.png' } }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('switch-cache.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('已执行 1 步 · 含 1 张截图');
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /无关任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /缓存截图任务/ }));
  await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
  expect(other.title).toBe('无关任务');
});

test('截图临时读取失败不进入永久缓存，切换任务后返回可重新加载成功', async () => {
  const fake = new FakeGoalLeadBridge();
  const runId = crypto.randomUUID();
  const task = fake.seedTask({ title: '失败重试截图任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '其他任务', status: 'succeeded' });
  const taskDetail = await fake.getTask({ taskId: task.id });
  taskDetail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  taskDetail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  taskDetail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'retry-shot.png' } }];
  const otherDetail = await fake.getTask({ taskId: other.id });
  vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) => (taskId === task.id ? taskDetail : otherDetail));
  vi.spyOn(fake, 'getTaskScreenshot')
    .mockRejectedValueOnce(new Error('temporary read error'))
    .mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
  expect(await screen.findByText('截图不可用')).toBeInTheDocument();
  expect(fake.getTaskScreenshot).toHaveBeenCalledTimes(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /其他任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /失败重试截图任务/ }));
  await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.getTaskScreenshot).toHaveBeenCalledTimes(2);
});

test('超过阈值的大图不进入跨任务模块缓存，切换返回后重新读取', async () => {
  const fake = new FakeGoalLeadBridge();
  const runId = crypto.randomUUID();
  const task = fake.seedTask({ title: '大图不缓存任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '切换用任务', status: 'succeeded' });
  const taskDetail = await fake.getTask({ taskId: task.id });
  taskDetail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  taskDetail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  taskDetail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'oversized.png' } }];
  const otherDetail = await fake.getTask({ taskId: other.id });
  vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) => (taskId === task.id ? taskDetail : otherDetail));
  fake.screenshots.set('oversized.png', `data:image/png;base64,${'A'.repeat(2 * 1024 * 1024 + 32)}`);
  await mount(fake, task.id);

  await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /切换用任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /大图不缓存任务/ }));
  await userEvent.click(await screen.findByText('已执行 1 步 · 含 1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(2);
});

test('运行中输入框只读并提示暂停或停止', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  const running = fake.seedTask({ title: '运行中任务', status: 'running' });
  await mount(fake, running.id);
  const textarea = await screen.findByLabelText('任务消息');
  expect(textarea).toHaveAttribute('readonly');
  expect(textarea).toHaveAttribute('placeholder', '任务正在执行，可暂停或停止后再输入…');
});

test('阻断态不再展示网页 Context 选择且禁用输入框', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  fake.browserTree.browsers = [{ browserId: 'browser', browserName: '浏览器', connectedAt: 1,
    tabs: [{ tabId: 7, windowId: 1, title: '现有网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] }];
  const blocked = fake.seedTask({ title: '待办任务', pending: [{ sessionId: crypto.randomUUID(), agentName: 'WALLA', plan: null,
    request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '请补充', options: [] } }] });
  await mount(fake, blocked.id);
  expect(screen.queryByRole('button', { name: '附加网页' })).not.toBeInTheDocument();
  expect(await screen.findByLabelText('任务消息')).toBeDisabled();
});

test('活跃 Run 跟随用户指令，结束后自动折叠且可手动展开', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '活跃执行', status: 'running' });
  const runId = crypto.randomUUID();
  let detail = await fake.getTask({ taskId: task.id });
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null };
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '正在请求', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.messages = [{ ...meta, id: crypto.randomUUID(), runId, role: 'user', text: '请执行当前请求' }];
  detail.events = [1, 2].map(id => ({ id, agentId: task.primarySessionId, runId, at, kind: 'status' as const, text: `步骤 ${id}`, exitCode: 0 }));
  vi.spyOn(fake, 'getTask').mockImplementation(async () => detail);
  await mount(fake, task.id);

  const runningSummary = await screen.findByText('正在执行 · 步骤 2');
  const trace = runningSummary.closest('details')!;
  expect(trace.open).toBe(true);
  const activeProgress = screen.getByRole('progressbar', { name: '当前执行进度' });
  expect(activeProgress).not.toHaveAttribute('aria-valuenow');
  expect(activeProgress).toHaveAttribute('aria-valuetext', '正在执行');
  expect(activeProgress.firstElementChild).toHaveClass('progress-indeterminate');
  expect(activeProgress.firstElementChild).not.toHaveClass('animate-pulse');
  expect(screen.getByText('请执行当前请求').compareDocumentPosition(trace) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  detail = {
    ...detail,
    task: { ...detail.task, status: 'succeeded' },
    runs: [{ ...detail.runs[0]!, status: 'succeeded', result: '执行完成', finishedAt: at }],
    messages: [...detail.messages, { ...meta, id: crypto.randomUUID(), runId, role: 'assistant', text: '执行完成' }],
  };
  fake.workspace.tasks[0]!.status = 'succeeded';
  act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));

  const completedSummary = await screen.findByText('已执行 2 步');
  expect(completedSummary.closest('details')!.open).toBe(false);
  expect(screen.queryByText('步骤 2')).not.toBeInTheDocument();
  expect(screen.queryByRole('progressbar', { name: '当前执行进度' })).not.toBeInTheDocument();
  expect(completedSummary.compareDocumentPosition(screen.getByText('执行完成')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(completedSummary);
  expect(screen.getByText('步骤 2')).toBeInTheDocument();
});

test('未缓存 Task 显示可访问骨架，详情抵达后替换为真实内容', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '延迟加载', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.messages = [{ id: crypto.randomUUID(), role: 'assistant', text: '延迟内容已抵达', at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
  let resolveDetail!: (value: typeof detail) => void;
  const pending = new Promise<typeof detail>(resolve => { resolveDetail = resolve; });
  vi.spyOn(fake, 'getTask').mockReturnValue(pending);
  await mount(fake, task.id);

  expect(await screen.findByTestId('task-loading')).toHaveAttribute('aria-busy', 'true');
  expect(screen.getByText('正在加载任务…')).toBeInTheDocument();
  expect(screen.queryByText('延迟内容已抵达')).not.toBeInTheDocument();
  await act(async () => { resolveDetail(detail); await pending; });
  expect(await screen.findByText('延迟内容已抵达')).toBeInTheDocument();
  expect(screen.queryByTestId('task-loading')).not.toBeInTheDocument();
});

test('Progress 确定态保留数值、范围和边界截断', () => {
  const { rerender } = render(<Progress ariaLabel="确定进度" value={1} max={4} />);
  expect(screen.getByRole('progressbar', { name: '确定进度' })).toHaveAttribute('aria-valuenow', '1');
  expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '25%' });
  rerender(<Progress ariaLabel="确定进度" value={4} max={2} />);
  expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '100%' });
  rerender(<Progress ariaLabel="确定进度" value={-1} max={2} />);
  expect(screen.getByRole('progressbar').firstElementChild).toHaveStyle({ width: '0%' });
});
