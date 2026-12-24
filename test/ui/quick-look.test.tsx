import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { QuickLookView } from '../../src/renderer/components/QuickLookView.tsx';
import { splitSuggestions } from '../../src/renderer/components/TaskReply.tsx';
import { App } from '../../src/renderer/App.tsx';
import { Switch } from '../../src/renderer/components/ui/switch.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let cleanupBridge: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); cleanupBridge?.(); useAppStore.getState().resetForTest(); });

test('后续建议必须是报告末尾的简短纯文本，代码、链接和多余段落都保持原样', () => {
  for (const text of [
    '正文\n\n### 后续建议\n- 第一项\n- 第二项\n- 第三项',
    '正文\n\n### 后续建议\n- 第一项\n\n重要限制',
    '正文\n\n### 后续建议\n- [立即跳转](https://example.com)',
    '正文\n\n### 后续建议\n- 重复\n- 重复',
    '正文\n\n### 后续建议\n- abc\u202edef',
    '示例\n~~~md\n### 后续建议\n- 这是代码',
    '### 后续建议\n- 缺正文',
    '正文\n\n### 后续建议\n- ' + '超'.repeat(29),
  ]) expect(splitSuggestions(text)).toEqual({ body: text, suggestions: [] });
  expect(splitSuggestions('已核对。\r\n\r\n### 后续建议\r\n- 解释回滚条件\r\n'))
    .toEqual({ body: '已核对。', suggestions: ['解释回滚条件'] });
  expect(splitSuggestions('项目为海岸。\n\n### 后续建议\n- 上次 npm test 停在哪一步、有无输出？\n- fix/login 改了哪些登录相关代码？'))
    .toEqual({ body: '项目为海岸。', suggestions: ['上次 npm test 停在哪一步、有无输出？', 'fix/login 改了哪些登录相关代码？'] });
  expect(splitSuggestions('没有运行证据。\n\n### 后续建议\n- 「npm test」的完整日志还在吗？').suggestions)
    .toEqual(['「npm test」的完整日志还在吗？']);
});

test('新一轮没有回答时，预览不展示上轮结论、其他会话答复或操作建议', async () => {
  const fake = new FakeWickBridge();
  const agentId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const task = fake.seedTask({ title: '重试', primarySessionId: agentId, status: 'running', action: '重新核对',
    latestRun: { id, agentId, senderAgentId: null, status: 'running', text: '重试', result: null,
      error: null, startedAt: '2026-12-23T05:00:00Z', finishedAt: null },
  }, { messages: [0, 1].map(index => ({
    id: crypto.randomUUID(), role: 'assistant' as const, runId: index ? id : crypto.randomUUID(),
    sessionId: index ? crypto.randomUUID() : agentId, senderAgentId: null, senderName: null,
    agentName: 'Wick', at: '2026-12-23T04:50:00Z', text: '旧结论\n\n### 后续建议\n- 查看旧记录',
  })) });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);
  await waitFor(() => expect(useAppStore.getState().taskDetails[task.id]).toBeDefined());
  expect(screen.getByText('重新核对')).toBeVisible();
  expect(screen.queryByText('旧结论')).toBeNull();
  expect(screen.queryByText('查看旧记录')).toBeNull();
});

test('完整报告保留表格，末尾的具体建议只填当前任务草稿，发送前可编辑和撤销', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '核对截图', status: 'succeeded' }, { messages: [{
    id: crypto.randomUUID(), role: 'assistant', runId: null, senderAgentId: null, senderName: null,
    sessionId: crypto.randomUUID(), agentName: 'Wick', at: '2026-12-23T04:50:00Z',
    text: '运行已中断。\n\n| 字段 | 原文 |\n|---|---|\n| 项目 | Wick |\n\n### 后续建议\n- 提取会话标题和时间\n- 核对命令运行记录',
  }] });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  const dirty = vi.fn();
  render(<QuickLookView taskId={task.id} onClose={() => {}} onDraftDirtyChange={dirty} />);
  expect(await screen.findByRole('table')).toBeVisible();
  expect(screen.queryByText('后续建议')).toBeNull();
  const input = screen.getByLabelText('继续微调');
  await userEvent.click(input);
  await userEvent.tab();
  expect(input).toHaveValue('提取会话标题和时间');
  expect(input).toHaveFocus();
  expect(input).toHaveProperty('selectionStart', '提取会话标题和时间'.length);
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  await userEvent.tab();
  expect(screen.getByRole('button', { name: '发送' })).toHaveFocus();
  await userEvent.clear(input);
  expect(input).toHaveAttribute('aria-keyshortcuts', 'Tab');
  await userEvent.click(screen.getByRole('button', { name: '提取会话标题和时间' }));
  expect(input).toHaveFocus();
  expect(input).toHaveValue('提取会话标题和时间');
  expect(dirty).toHaveBeenLastCalledWith(true);
  expect(screen.queryByRole('button', { name: '核对命令运行记录' })).toBeNull();
  expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  await userEvent.clear(input);
  await userEvent.click(screen.getByRole('button', { name: '核对命令运行记录' }));
  await userEvent.type(input, '，只读');
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toEqual([[
    expect.objectContaining({ taskId: task.id, text: '核对命令运行记录，只读' }),
  ]]));
});

test('预览结果并向指定任务发送追问，清除草稿状态', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '研究报告', action: '完成摘要' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  const dirty = vi.fn(); const expand = vi.fn();
  render(<QuickLookView taskId={task.id} onClose={() => {}} onOpenInWorkbench={expand} onDraftDirtyChange={dirty} />);
  expect(await screen.findByText('完成摘要')).toBeInTheDocument();
  const input = screen.getByLabelText('继续微调');
  expect(input).not.toHaveAttribute('aria-keyshortcuts');
  await userEvent.click(input);
  await userEvent.tab();
  expect(input).toHaveValue('');
  expect(input).not.toHaveFocus();
  await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
  expect(expand).toHaveBeenCalledWith(task.id);
  await userEvent.type(screen.getByLabelText('继续微调'), '增加一行');
  expect(dirty).toHaveBeenCalledWith(true);
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '增加一行', requestId: expect.any(String) }));
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
});

test('长指令按需展开全文，报告里能直接看见语音入口的用途', async () => {
  const fake = new FakeWickBridge();
  const text = '从项目面板中提取原文与位置。'.repeat(10) + '不要代我操作。';
  const task = fake.seedTask({ title: '提取面板字段' }, { messages: [{
    id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'user', agentName: 'Wick',
    at: '2026-12-23T05:00:00Z', senderAgentId: null, senderName: null, runId: null, text,
  }] });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} showVoiceInput onClose={() => {}} />);
  const prompt = await screen.findByText(text);
  expect(prompt).not.toBeVisible();
  await userEvent.click(screen.getByText('原始指令'));
  expect(prompt).toBeVisible();
  expect(prompt).not.toHaveClass('line-clamp-2');
  await userEvent.click(screen.getByText('原始指令'));
  expect(prompt).not.toBeVisible();
  expect(screen.getByRole('button', { name: '语音输入' })).toHaveTextContent('语音输入');
});

test('Quick Look 使用分离的指令与错误标签并允许长内容换行', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '长指令预览', error: '浏览器连接失败，请重试' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.messages = [{ id: crypto.randomUUID(), role: 'user', text: '请整理超长中文指令与https://example.org/very/long/path', at: '2026-01-01T00:00:00.000Z', senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'Wick', senderName: null }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);

  expect(await screen.findByText('指令')).toBeInTheDocument();
  expect(screen.getByText('错误')).toBeInTheDocument();
  expect(screen.queryByText('指令:')).not.toBeInTheDocument();
  expect(screen.queryByText('错误:')).not.toBeInTheDocument();
  expect(screen.getByText('请整理超长中文指令与https://example.org/very/long/path')).toHaveClass('break-words');
  expect(screen.getByText('浏览器连接失败，请重试')).toHaveClass('break-words');
});

test('Quick Look 展示截图并可打开大图，读取失败时给出回退', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '截图报告' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = ['good.png', 'missing.png'].map((path, index) => ({ id: index + 1, agentId: task.primarySessionId, runId: null,
    at: '2026-01-01T00:00:00.000Z', kind: 'change' as const, text: '截图', exitCode: 0,
    browserAction: { name: 'observe' as const, browserId: 'fixture-browser', tabId: 1,
      outcome: 'completed' as const, summary: '已观察任务页面', screenshot: path } }));
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('good.png', 'data:image/png;base64,iVBORw0KGgo=');
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);
  const preview = await screen.findByRole('button', { name: '预览截图' });
  expect(await screen.findByText('截图不可用')).toBeInTheDocument();
  expect(fake.recordCalls('getTaskScreenshot')).toContainEqual([{ taskId: task.id, sessionId: task.primarySessionId, eventId: 1, path: 'good.png' }]);
  await userEvent.click(preview);
  const dialog = screen.getByRole('dialog', { name: '截图预览' });
  expect(within(dialog).getByRole('img', { name: '截图预览' })).toHaveAttribute('src', 'data:image/png;base64,iVBORw0KGgo=');
  await userEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
  expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument();
});

test('QuickLook 内截图预览使用更高层级并在 Esc 时只关闭最上层', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '嵌套截图', action: '结果' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.events = [{ id: 1, agentId: task.primarySessionId, runId: null, at: '2026-01-01T00:00:00.000Z', kind: 'change',
    text: '截图', exitCode: 0, browserAction: { name: 'observe', browserId: 'fixture-browser', tabId: 1,
      outcome: 'completed', summary: '已观察任务页面', screenshot: 'nested.png' } }];
  vi.spyOn(fake, 'getTask').mockResolvedValue(detail);
  fake.screenshots.set('nested.png', 'data:image/png;base64,iVBORw0KGgo=');
  cleanupBridge = fake.installAsWindowGlobal();
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /嵌套截图/ }));
  await userEvent.click(await screen.findByRole('button', { name: '直接预览' }));
  const quickLook = await screen.findByRole('dialog', { name: '任务预览' });
  expect(quickLook.className).toContain('z-80');
  await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
  const nested = screen.getByRole('dialog', { name: '截图预览' });
  expect(nested.className).toContain('z-[90]');
  const nestedOverlay = document.querySelector('.workbench-overlay');
  expect(nestedOverlay?.className).toContain('z-[85]');

  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
  expect(screen.getByRole('dialog', { name: '任务预览' })).toBeInTheDocument();
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '任务预览' })).not.toBeInTheDocument());
});

test('主窗预览脏草稿 Esc 给出提示，双击 Escape 放弃草稿并关闭', async () => {
  const fake = new FakeWickBridge(); fake.seedTask({ title: '提示任务', action: '结果' });
  cleanupBridge = fake.installAsWindowGlobal();
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /提示任务/ }));
  await userEvent.click(await screen.findByRole('button', { name: '直接预览' }));
  const dialog = await screen.findByRole('dialog', { name: '任务预览' });
  expect(within(dialog).queryByRole('button', { name: '在工作台展开' })).not.toBeInTheDocument();
  await userEvent.type(within(dialog).getByLabelText('继续微调'), '草稿');
  await userEvent.keyboard('{Escape}');
  expect(screen.getByRole('dialog', { name: '任务预览' })).toBeInTheDocument();
  expect(within(dialog).getByRole('status')).toHaveTextContent('再按一次 Esc');
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '任务预览' })).not.toBeInTheDocument());
});

test('主窗预览有草稿时 Esc 不关闭，清空后可关闭', async () => {
  const fake = new FakeWickBridge(); fake.seedTask({ title: '任务报告', action: '结果' });
  cleanupBridge = fake.installAsWindowGlobal();
  render(<App />);
  await userEvent.click(await screen.findByRole('button', { name: /任务报告/ }));
  await userEvent.click(await screen.findByRole('button', { name: '直接预览' }));
  const dialog = await screen.findByRole('dialog', { name: '任务预览' });
  const input = within(dialog).getByLabelText('继续微调');
  await userEvent.type(input, '草稿');
  await userEvent.keyboard('{Escape}');
  expect(screen.getByRole('dialog', { name: '任务预览' })).toBeInTheDocument();
  await userEvent.clear(input);
  await userEvent.keyboard('{Escape}');
  await waitFor(() => expect(screen.queryByRole('dialog', { name: '任务预览' })).not.toBeInTheDocument());
});

test('切换预览任务会清除草稿并显示等待状态', async () => {
  const fake = new FakeWickBridge();
  const first = fake.seedTask({ title: '第一项', action: '结果一' });
  const second = fake.seedTask({ title: '第二项', status: 'waiting', action: '结果二' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  const dirty = vi.fn();
  const { rerender } = render(<QuickLookView taskId={first.id} onClose={() => {}} onDraftDirtyChange={dirty} />);
  await userEvent.type(screen.getByLabelText('继续微调'), '保留草稿');
  rerender(<QuickLookView taskId={second.id} onClose={() => {}} onDraftDirtyChange={dirty} />);
  await waitFor(() => expect(screen.getByLabelText('继续微调')).toHaveValue(''));
  expect(dirty).toHaveBeenLastCalledWith(false);
  expect(screen.getByText('等待处理')).toHaveClass('pill-wait');
});

test('开关可用空格键操作并暴露选中状态', async () => {
  const onChange = vi.fn();
  render(<Switch ariaLabel="减少动态效果" checked={false} onCheckedChange={onChange} />);
  const toggle = screen.getByRole('checkbox', { name: '减少动态效果' });
  toggle.focus();
  await userEvent.keyboard(' ');
  expect(onChange).toHaveBeenCalledWith(true);
});

test('已归档任务不可发送追问且解释原因', async () => {
  const fake = new FakeWickBridge(); const task = fake.seedTask({ archivedAt: '2026-01-01T00:00:00.000Z' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);
  expect(screen.getByLabelText('继续微调')).toBeDisabled();
  expect(screen.getByTestId('quick-look-blocked-reason')).toHaveTextContent('任务已归档');
});

test('S09-7：暂停中的任务只接受 4,000 字干预，提交前拦截超长内容', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '暂停中的追问', status: 'paused' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);

  const input = await screen.findByLabelText('继续微调');
  expect(input).toHaveAttribute('maxLength', '4000');
  await userEvent.type(input, '补充一句');
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('interveneTask')[0]?.[0]).toMatchObject({ taskId: task.id, text: '补充一句' }));
});

test('其他后台任务运行中时 QuickLook 仍可并发发送追问，运行中任务则禁止重复发送', async () => {
  const fake = new FakeWickBridge();
  const running = fake.seedTask({ title: '正在运行的任务', status: 'running' });
  const idle = fake.seedTask({ title: '可追问的任务', status: 'succeeded', action: '上次结果' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });

  const { rerender } = render(<QuickLookView taskId={idle.id} onClose={() => {}} />);
  const input = await screen.findByLabelText('继续微调');
  expect(input).not.toBeDisabled();
  await userEvent.type(input, '并发追问内容');
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: idle.id, text: '并发追问内容' }));
  await waitFor(() => expect(useAppStore.getState().workspace?.tasks.find(item => item.id === idle.id)?.status).toBe('running'));
  expect(useAppStore.getState().workspace?.tasks.filter(item => item.status === 'running').map(item => item.id).sort())
    .toEqual([running.id, idle.id].sort());

  rerender(<QuickLookView taskId={running.id} onClose={() => {}} />);
  expect(screen.getByLabelText('继续微调')).toBeDisabled();
  expect(screen.getByTestId('quick-look-blocked-reason')).toHaveTextContent('任务正在执行中');
});
