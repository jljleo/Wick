import { act, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { QuickLookView } from '../../src/renderer/components/QuickLookView.tsx';
import { App } from '../../src/renderer/App.tsx';
import { Switch } from '../../src/renderer/components/ui/switch.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

let cleanupBridge: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;
afterEach(() => { unsubscribe?.(); cleanupBridge?.(); useAppStore.getState().resetForTest(); });

test('预览结果并向指定任务发送追问，清除草稿状态', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '研究报告', action: '完成摘要' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  const dirty = vi.fn(); const expand = vi.fn();
  render(<QuickLookView taskId={task.id} onClose={() => {}} onOpenInWorkbench={expand} onDraftDirtyChange={dirty} />);
  expect(await screen.findByText('完成摘要')).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
  expect(expand).toHaveBeenCalledWith(task.id);
  await userEvent.type(screen.getByLabelText('继续微调'), '增加一行');
  expect(dirty).toHaveBeenCalledWith(true);
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: task.id, text: '增加一行', requestId: expect.any(String) }));
  await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
});

test('Quick Look 使用分离的指令与错误标签并允许长内容换行', async () => {
  const fake = new FakeGoalLeadBridge();
  const task = fake.seedTask({ title: '长指令预览', error: '浏览器连接失败，请重试' });
  const detail = await fake.getTask({ taskId: task.id });
  detail.messages = [{ id: crypto.randomUUID(), role: 'user', text: '请整理超长中文指令与https://example.org/very/long/path', at: '2026-01-01T00:00:00.000Z', senderAgentId: null, runId: null, sessionId: task.primarySessionId, agentName: 'WALLA', senderName: null }];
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
  const fake = new FakeGoalLeadBridge();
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
  const fake = new FakeGoalLeadBridge();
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
  const fake = new FakeGoalLeadBridge(); fake.seedTask({ title: '提示任务', action: '结果' });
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
  const fake = new FakeGoalLeadBridge(); fake.seedTask({ title: '任务报告', action: '结果' });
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
  const fake = new FakeGoalLeadBridge();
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
  const fake = new FakeGoalLeadBridge(); const task = fake.seedTask({ archivedAt: '2026-01-01T00:00:00.000Z' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<QuickLookView taskId={task.id} onClose={() => {}} />);
  expect(screen.getByLabelText('继续微调')).toBeDisabled();
  expect(screen.getByTestId('quick-look-blocked-reason')).toHaveTextContent('任务已归档');
});

test('S09-7：暂停中的任务只接受 4,000 字干预，提交前拦截超长内容', async () => {
  const fake = new FakeGoalLeadBridge();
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

test('其他后台任务运行中时 QuickLook 仍可发送追问排队，已排队任务则禁止重复发送', async () => {
  const fake = new FakeGoalLeadBridge();
  fake.seedTask({ title: '正在运行的任务', status: 'running' });
  const idle = fake.seedTask({ title: '可排队追问的任务', status: 'succeeded', action: '上次结果' });
  const queued = fake.seedTask({ title: '已在排队的任务', status: 'queued', action: '等待执行' });
  cleanupBridge = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  expect(useAppStore.getState().workspace?.busy).toBe(true);

  const { rerender } = render(<QuickLookView taskId={idle.id} onClose={() => {}} />);
  const input = await screen.findByLabelText('继续微调');
  expect(input).not.toBeDisabled();
  await userEvent.type(input, '排队追问内容');
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: idle.id, text: '排队追问内容' }));
  await waitFor(() => expect(useAppStore.getState().workspace?.tasks.find(item => item.id === idle.id)?.status).toBe('queued'));

  rerender(<QuickLookView taskId={queued.id} onClose={() => {}} />);
  expect(screen.getByLabelText('继续微调')).toBeDisabled();
  expect(screen.getByTestId('quick-look-blocked-reason')).toHaveTextContent('任务正在排队中');
});
