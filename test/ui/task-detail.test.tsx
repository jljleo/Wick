import { useState } from 'react';
import { act, render, screen, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { ExecutionTimeline } from '../../src/renderer/workbench/ExecutionTimeline.tsx';
import { Progress } from '../../src/renderer/components/ui/progress.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

const at = '2026-01-01T00:00:00.000Z';
let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  unsubscribe?.(); uninstall?.();
  unsubscribe = undefined; uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge, taskId: string) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  function Wrapper() {
    const [selected, setSelected] = useState<string | null>(taskId);
    return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={vi.fn()} />;
  }
  render(<Wrapper />);
}

test('等待审批且没有附件时不渲染流水、等待状态或进度条', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '核对导出范围', status: 'waiting' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '检查', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '定位导出项', exitCode: 0 }];
  const { container } = render(<ExecutionTimeline detail={detail} runId={runId} />);
  expect(screen.queryByText('等待处理')).toBeNull();
  expect(screen.queryByRole('progressbar')).toBeNull();
  expect(container).toBeEmptyDOMElement();
});

test('多轮对话只在有附件的回复上方提供入口，截图只读取所属事件', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '多轮执行', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const firstRunId = crypto.randomUUID(); const secondRunId = crypto.randomUUID();
  detail.runs = [firstRunId, secondRunId].map(id => ({
    id, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded' as const,
    text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at,
  }));
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null };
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

  const secondSummary = await screen.findByText('1 张截图');
  expect(screen.queryByText(/已执行.*步/)).toBeNull();
  expect(secondSummary.compareDocumentPosition(screen.getByText('第一次回答')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(secondSummary.compareDocumentPosition(screen.getByText('第二次请求')) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  expect(secondSummary.compareDocumentPosition(screen.getByText('第二次回答')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText('第一轮步骤')).not.toBeInTheDocument();
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();

  await userEvent.click(secondSummary);
  expect(screen.queryByText(/第二轮步骤|浏览器 · 已完成|^状态$/)).toBeNull();
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toEqual([[{
    taskId: task.id, sessionId: task.primarySessionId, eventId: 2, path: 'second.png',
  }]]);
  expect(screen.queryByText('第一轮步骤')).not.toBeInTheDocument();
});

test('空文本截图事件仍计入 Run 并可展开查看', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '截图证据', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [
    { id: crypto.randomUUID(), runId, role: 'user', text: '请求', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null },
    { id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null },
  ];
  detail.events = [
    { id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '文字步骤', exitCode: 0 },
    { id: 2, agentId: task.primarySessionId, runId, at, kind: 'status', text: '', exitCode: 0,
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'only-shot.png' } },
  ];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('only-shot.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('1 张截图');
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(0);
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toEqual([[{
    taskId: task.id, sessionId: task.primarySessionId, eventId: 2, path: 'only-shot.png',
  }]]);
});

test('纯文件 Run 即使没有截图也渲染任务产物本地文件', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '纯文件产物', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  detail.events = [{
    id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '写入报告', exitCode: 0,
    localFileAction: {
      action: 'write', outcome: 'completed', scope: 'artifact', path: 'report.md',
      sizeBytes: 42, summary: '已写入 report.md',
    },
  }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const summary = await screen.findByText('1 个文件');
  expect(screen.queryByText('report.md')).toBeNull();
  expect(screen.queryByRole('img', { name: '任务截图' })).not.toBeInTheDocument();
  await userEvent.click(summary);
  expect(await screen.findByText('本地文件')).toBeInTheDocument();
  expect(screen.getAllByText('report.md').length).toBeGreaterThan(0);
  expect(screen.queryByText(/写入报告|本地文件 · 已完成/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '快速预览 report.md' }));
  expect(fake.revealedPaths).toEqual([{ taskId: task.id, path: 'report.md', mode: 'open' }]);
});

test('失败轮次仍在对应指令后展示系统结果，不重复流水', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '失败轮次', status: 'failed' });
  const detail = await fake.getTask({ taskId: task.id });
  const firstRunId = crypto.randomUUID(); const failedRunId = crypto.randomUUID();
  detail.runs = [
    { id: firstRunId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '第一轮', result: '第一轮回复', error: null, startedAt: at, finishedAt: at },
    { id: failedRunId, agentId: task.primarySessionId, senderAgentId: null, status: 'failed', text: '第二轮', result: null, error: '失败结果', startedAt: at, finishedAt: at },
  ];
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null };
  detail.messages = [
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'user', text: '第一轮' },
    { ...meta, id: crypto.randomUUID(), runId: firstRunId, role: 'assistant', text: '第一轮回复' },
    { ...meta, id: crypto.randomUUID(), runId: failedRunId, role: 'user', text: '第二轮' },
    { ...meta, id: crypto.randomUUID(), runId: failedRunId, role: 'system', text: '失败结果' },
  ];
  detail.events = [1, 2].map(id => ({ id, agentId: task.primarySessionId, runId: id === 1 ? firstRunId : failedRunId, at, kind: 'status' as const, text: `步骤 ${id}`, exitCode: 0 }));
  detail.events.push({ ...detail.events[1]!, id: 3, text: '启动失败：失败结果' });
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const failure = await screen.findByText('失败结果');
  expect(failure).toBeVisible();
  const request = screen.getByText('第二轮');
  expect(request.compareDocumentPosition(failure) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByText('第一轮回复').compareDocumentPosition(request) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.queryByText(/已执行.*步|步骤 [12]|启动失败/)).toBeNull();
});

test('未创建轮次时保留启动失败原因，后续已开工时不再提示旧失败', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '整理材料', status: 'idle' });
  const detail = await fake.getTask({ taskId: task.id });
  const event = { runId: null, agentId: task.primarySessionId, at, exitCode: null, kind: 'status' as const };
  detail.events = [
    { ...event, id: 1, text: '启动失败：/Users/private/task' },
    { ...event, id: 2, text: '启动失败：请先选择可用模型。' },
    { ...event, id: 3, text: '模型用量' },
  ];
  const { rerender, container } = render(<ExecutionTimeline detail={detail} runId={null} />);
  expect(screen.getByText(/启动失败：请先选择可用模型/)).toBeVisible();
  expect(screen.queryByText(/private|模型用量|已执行.*步/)).toBeNull();
  detail.runs = [{ id: crypto.randomUUID(), agentId: task.primarySessionId, senderAgentId: null, status: 'running',
    text: '再试一次', result: null, error: null, startedAt: '2026-01-02T00:00:00.000Z', finishedAt: null }];
  rerender(<ExecutionTimeline detail={detail} runId={null} />);
  expect(container).toBeEmptyDOMElement();
});

test('无系统消息的历史采集错误只提示一次，隐藏内部路径与普通用量事件', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '恢复记录' });
  const detail = await fake.getTask({ taskId: task.id });
  const event = { runId: null, agentId: task.primarySessionId, at, exitCode: null };
  const text = '历史会话用量暂未采集：文件缺失、损坏或归属不符，原文件已保留。';
  detail.events = [
    { ...event, id: 1, kind: 'error', text },
    { ...event, id: 2, kind: 'error', text },
    { ...event, id: 3, kind: 'status', text: '启动失败：/Users/private/task' },
    { ...event, id: 4, kind: 'status', text: '模型用量' },
  ];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);
  expect(await screen.findByText(/历史会话用量暂未采集/)).toBeVisible();
  expect(screen.getByText(/启动失败/)).toBeVisible();
  expect(screen.queryByText(/private|模型用量|已执行.*步/)).toBeNull();
});

test('没有轮次的内部状态不会挤掉正在执行的提示', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '后台整理', status: 'running' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'status', text: '模型用量', exitCode: null }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);
  expect(await screen.findByText('Wick 正在执行…')).toBeVisible();
  expect(screen.queryByText(/模型用量|已执行.*步/)).toBeNull();
});

test('没有文字或轮次的历史截图仍能单独查看', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '保留截图', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = [{
    id: 1, agentId: task.primarySessionId, runId: null, at, kind: 'status', text: '', exitCode: null,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '观察', screenshot: 'legacy.png' },
  }];
  fake.screenshots.set('legacy.png', 'data:image/png;base64,iVBORw0KGgo=');
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);
  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeVisible();
  expect(screen.queryByText(/已执行.*步|无文字进展/)).toBeNull();
});

test('活跃 Run 在首个事件前紧跟用户指令显示等待进度', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '等待首个步骤', status: 'running' });
  const runId = crypto.randomUUID();
  const detail = await fake.getTask({ taskId: task.id });
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '正在请求', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'user', text: '请执行当前请求', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  detail.events = [];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);

  const summary = await screen.findByText('等待执行进展');
  expect(screen.getByText('请执行当前请求').compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('progressbar', { name: '当前执行进度' })).toBeInTheDocument();
});

test('附件折叠后重展开保留截图缓存', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '截图缓存', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'cached.png' } }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('cached.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('1 张截图');
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  await userEvent.click(summary);
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
});

test('切换任务后返回复用已加载截图缓存', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '缓存截图任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '无关任务', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  detail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'switch-cache.png' } }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('switch-cache.png', 'data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  const summary = await screen.findByText('1 张截图');
  await userEvent.click(summary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /无关任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /缓存截图任务/ }));
  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
  expect(other.title).toBe('无关任务');
});

test('截图临时读取失败不进入永久缓存，切换任务后返回可重新加载成功', async () => {
  const fake = new FakeWickBridge();
  const runId = crypto.randomUUID();
  const task = fake.seedTask({ title: '失败重试截图任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '其他任务', status: 'succeeded' });
  const taskDetail = await fake.getTask({ taskId: task.id });
  taskDetail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  taskDetail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  taskDetail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'retry-shot.png' } }];
  const otherDetail = await fake.getTask({ taskId: other.id });
  vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) => (taskId === task.id ? taskDetail : otherDetail));
  vi.spyOn(fake, 'getTaskScreenshot')
    .mockRejectedValueOnce(new Error('temporary read error'))
    .mockResolvedValue('data:image/png;base64,iVBORw0KGgo=');
  await mount(fake, task.id);

  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByText('截图不可用')).toBeInTheDocument();
  expect(fake.getTaskScreenshot).toHaveBeenCalledTimes(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /其他任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /失败重试截图任务/ }));
  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.getTaskScreenshot).toHaveBeenCalledTimes(2);
});

test('超过阈值的大图不进入跨任务模块缓存，切换返回后重新读取', async () => {
  const fake = new FakeWickBridge();
  const runId = crypto.randomUUID();
  const task = fake.seedTask({ title: '大图不缓存任务', status: 'succeeded' });
  const other = fake.seedTask({ title: '切换用任务', status: 'succeeded' });
  const taskDetail = await fake.getTask({ taskId: task.id });
  taskDetail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'succeeded', text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at }];
  taskDetail.messages = [{ id: crypto.randomUUID(), runId, role: 'assistant', text: '回复', at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  taskDetail.events = [{ id: 1, agentId: task.primarySessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
    browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '已观察任务页面', screenshot: 'oversized.png' } }];
  const otherDetail = await fake.getTask({ taskId: other.id });
  vi.spyOn(fake, 'getTask').mockImplementation(async ({ taskId }) => (taskId === task.id ? taskDetail : otherDetail));
  fake.screenshots.set('oversized.png', `data:image/png;base64,${'A'.repeat(2 * 1024 * 1024 + 32)}`);
  await mount(fake, task.id);

  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);

  const sidebar = screen.getByLabelText('任务列表');
  await userEvent.click(within(sidebar).getByRole('button', { name: /切换用任务/ }));
  await userEvent.click(within(sidebar).getByRole('button', { name: /大图不缓存任务/ }));
  await userEvent.click(await screen.findByText('1 张截图'));
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(2);
});

test('运行中输入框只读并提示暂停或停止', async () => {
  const fake = new FakeWickBridge();
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  const running = fake.seedTask({ title: '运行中任务', status: 'running' });
  await mount(fake, running.id);
  const textarea = await screen.findByLabelText('任务消息');
  expect(textarea).toHaveAttribute('readonly');
  expect(textarea).toHaveAttribute('placeholder', '任务正在执行，可暂停或停止后再输入…');
});

test('阻断态不再展示网页 Context 选择且禁用输入框', async () => {
  const fake = new FakeWickBridge();
  fake.setAgentState({ available: true, settings: { version: 3, agent: { provider: 'example', model: 'sample', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 } });
  fake.browserTree.browsers = [{ browserId: 'browser', browserName: '浏览器', connectedAt: 1,
    tabs: [{ tabId: 7, windowId: 1, title: '现有网页', url: 'https://example.org', active: true, pinned: false, debuggerAttached: false }] }];
  const blocked = fake.seedTask({ title: '待办任务', pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick', plan: null,
    request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '请补充', options: [] } }] });
  await mount(fake, blocked.id);
  expect(screen.queryByRole('button', { name: '附加网页' })).not.toBeInTheDocument();
  expect(await screen.findByLabelText('任务消息')).toBeDisabled();
  expect(screen.queryByText('告诉 Wick 你想完成什么。')).not.toBeInTheDocument();
});

test('命令结束后不再声称命令正在运行，也不能展开命令原文', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '检查登录', status: 'running' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  const command = '/bin/zsh -lc "npm test"';
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '检查', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.events = [{
    id: 1, agentId: task.primarySessionId, runId, at, kind: 'command', text: command, exitCode: null,
    commandAction: {
      command, cwd: '/tmp/task', tier: 2, network: false, writable: false,
      exitCode: 0, truncated: true, logPath: 'command-abcd.log',
    },
  }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  await mount(fake, task.id);
  await screen.findByRole('progressbar', { name: '当前执行进度' });
  expect(screen.queryByText(/npm test|告诉 Wick 你想完成什么/)).toBeNull();
  expect(screen.queryByText(/正在运行命令/)).toBeNull();
  expect(screen.getByText('正在执行').closest('details')).toBeNull();
  expect(screen.queryByText(command)).toBeNull();
  await userEvent.click(screen.getByText('1 个文件'));
  expect(await screen.findByText('command-abcd.log')).toBeVisible();
  expect(screen.queryByText(/npm test|退出码|^命令$/)).toBeNull();
});

test('模型重试和上下文压缩覆盖旧进度，结束后不再显示过期状态', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '继续分析', status: 'running' });
  const detail = await fake.getTask({ taskId: task.id });
  const runId = crypto.randomUUID();
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '检查', result: null, error: null, startedAt: at, finishedAt: null }];
  const event = { runId, at, agentId: task.primarySessionId, exitCode: null, kind: 'status' as const };
  detail.events = [
    { ...event, id: 1, kind: 'change', text: '正在整理' },
    { ...event, id: 2, text: '模型服务暂时不可用，正在自动重试（第 1/3 次）…' },
  ];
  const view = () => <ExecutionTimeline detail={detail} runId={runId} />;
  const { rerender } = render(view());
  expect(screen.getByText(/正在自动重试/)).toBeVisible();
  expect(screen.queryByText('正在整理')).toBeNull();
  // 重试成功后直调 web_fetch，Pi 先写入用量，等工具返回才有新的进度。
  detail.events.push({ ...event, id: 3, text: '模型用量' });
  rerender(view());
  expect(screen.queryByText(/正在自动重试|模型用量|正在整理/)).toBeNull();
  expect(screen.getByText('正在执行')).toBeVisible();
  detail.events.push({ ...event, id: 4, text: '正在压缩历史上下文…' });
  rerender(view());
  expect(screen.getByText(/正在压缩历史上下文/)).toBeVisible();
  expect(screen.queryByText(/正在自动重试/)).toBeNull();
  detail.events.push({ ...event, id: 5, text: '历史上下文已压缩。' });
  rerender(view());
  expect(screen.queryByText(/正在压缩历史上下文|正在自动重试/)).toBeNull();
  expect(screen.getByRole('progressbar')).toBeVisible();
});

test('运行中只保留最新有效进展，结束时移除进度并收起附件', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '活跃执行', status: 'running' });
  const runId = crypto.randomUUID();
  let detail = await fake.getTask({ taskId: task.id });
  const meta = { at, senderAgentId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null };
  detail.runs = [{ id: runId, agentId: task.primarySessionId, senderAgentId: null, status: 'running', text: '正在请求', result: null, error: null, startedAt: at, finishedAt: null }];
  detail.messages = [{ ...meta, id: crypto.randomUUID(), runId, role: 'user', text: '请执行当前请求' }];
  const event = { agentId: task.primarySessionId, runId, at, exitCode: null };
  detail.events = [
    { ...event, id: 1, kind: 'change', text: '正在准备' },
    { ...event, id: 2, kind: 'change', text: '正在整理实时步骤。后续细节' },
    { ...event, id: 3, kind: 'message', text: '重复回答' },
    { ...event, id: 4, kind: 'status', text: '模型用量',
      browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed', summary: '观察', screenshot: 'active.png' } },
  ];
  fake.screenshots.set('active.png', 'data:image/png;base64,iVBORw0KGgo=');
  vi.spyOn(fake, 'getTask').mockImplementation(async () => detail);
  await mount(fake, task.id);

  const progress = await screen.findByText('正在整理实时步骤');
  expect(progress.closest('details')).toBeNull();
  const summary = screen.getByText('1 张截图');
  expect(summary.closest('details')!.open).toBe(false);
  expect(screen.queryByText('Wick 正在执行…')).not.toBeInTheDocument();
  await userEvent.click(summary);
  expect(summary.closest('details')!.open).toBe(true);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeVisible();
  expect(screen.queryByText(/正在准备|后续细节|重复回答|模型用量|^进展$/)).toBeNull();
  const activeProgress = screen.getByRole('progressbar', { name: '当前执行进度' });
  expect(activeProgress).not.toHaveAttribute('aria-valuenow');
  expect(activeProgress).toHaveAttribute('aria-valuetext', '正在执行');
  expect(activeProgress.firstElementChild).toHaveClass('progress-indeterminate');
  expect(activeProgress.firstElementChild).not.toHaveClass('animate-pulse');
  expect(screen.getByText('请执行当前请求').compareDocumentPosition(progress) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  detail = {
    ...detail,
    task: { ...detail.task, status: 'succeeded' },
    runs: [{ ...detail.runs[0]!, status: 'succeeded', result: '执行完成', finishedAt: at }],
    messages: [...detail.messages, { ...meta, id: crypto.randomUUID(), runId, role: 'assistant', text: '执行完成' }],
  };
  fake.workspace.tasks[0]!.status = 'succeeded';
  act(() => fake.emitCompanionEvent({ kind: 'sync', scope: 'workspace' }));

  const result = await screen.findByText('执行完成');
  const completedSummary = screen.getByText('1 张截图');
  expect(completedSummary.closest('details')!.open).toBe(false);
  expect(screen.queryByText(/正在整理实时步骤|已执行.*步/)).toBeNull();
  expect(screen.queryByRole('progressbar', { name: '当前执行进度' })).not.toBeInTheDocument();
  expect(completedSummary.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await userEvent.click(completedSummary);
  expect(await screen.findByRole('img', { name: '任务截图' })).toBeVisible();
  expect(screen.queryByText(/正在整理实时步骤|重复回答|模型用量/)).toBeNull();
});

test('未缓存 Task 显示可访问骨架，详情抵达后替换为真实内容', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '延迟加载', status: 'succeeded' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.messages = [{ id: crypto.randomUUID(), role: 'assistant', text: '延迟内容已抵达', at, senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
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
