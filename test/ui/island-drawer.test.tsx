import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import type { OpenMainWindowInput } from '../../src/electron/contract.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  cleanup();
  unsubscribe?.();
  uninstall?.();
  unsubscribe = undefined;
  uninstall = undefined;
  useAppStore.getState().resetForTest();
  vi.useRealTimers();
});

function configure(fake: FakeWickBridge, supportsImage = true) {
  fake.setAgentState({
    available: true,
    settings: {
      version: 3,
      agent: { provider: 'fixture', model: supportsImage ? 'vision-model' : 'text-model', thinkingLevel: 'medium' },
      timeoutMinutes: 5,
      maxTurns: 16,
    },
    catalog: [{
      id: 'fixture',
      name: '测试供应商',
      configured: true,
      authTypes: ['api_key'],
      models: [
        { id: 'vision-model', name: '视觉模型', thinkingLevels: ['medium'], supportsImage: true },
        { id: 'text-model', name: '文本模型', thinkingLevels: ['medium'], supportsImage: false },
      ],
    }],
  });
}

async function mountCompanion(fake: FakeWickBridge) {
  if (fake.companionState.surface === 'idle') {
    fake.companionState.surface = 'input';
    fake.companionState.drawerOpen = true;
  }
  uninstall = fake.installAsWindowGlobal();
  await act(async () => {
    unsubscribe = await useAppStore.getState().bootstrap();
  });
  render(<CompanionRoot />);
}

function imageFile(name: string, type = 'image/png'): File {
  return new File([name], name, { type });
}

function fileTransfer(files: File[]): DataTransfer {
  return {
    files,
    items: files.map(file => ({ kind: 'file', getAsFile: () => file })),
    types: ['Files'],
  } as unknown as DataTransfer;
}

function connectTab(fake: FakeWickBridge) {
  fake.browserTree.browsers = [{
    browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
    tabs: [{ tabId: 8, windowId: 1, title: '示例页', url: 'https://example.com/', active: true, pinned: false, debuggerAttached: false }],
  }];
}

async function toggleOptions() {
  await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
  await userEvent.click(await screen.findByRole('option', { name: '对话选项' }));
}

function taskCard(title: string): HTMLElement {
  const card = screen.getByText(title).closest('article');
  if (!card) throw new Error(`未找到任务卡片：${title}`);
  return card;
}

function handoffId(fake: FakeWickBridge, index = -1): string {
  const input = fake.recordCalls('openMainWindow').at(index)?.[0] as OpenMainWindowInput | undefined;
  const id = input?.handoff?.handoffId;
  if (!id) throw new Error('未找到 handoffId');
  return id;
}

describe('Wick island drawer', () => {
  test('对话底栏两侧独立放置麦克风和展开键，空白草稿保留禁用的发送键', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByPlaceholderText('问问 Wick…');
    const row = input.closest('.island-composer-row')!;
    const mic = screen.getByRole('button', { name: '语音输入' });
    const expand = screen.getByRole('button', { name: '在工作台展开' });
    expect(mic.nextElementSibling).toBe(row);
    expect(row.nextElementSibling).toBe(expand);
    const send = screen.getByRole('button', { name: '发送' });
    expect(row).toContainElement(screen.getByRole('button', { name: '添加文件' }));
    expect(row).toContainElement(screen.getByRole('button', { name: '语音播报' }));
    expect(row).toContainElement(send);
    expect(send).toBeDisabled();
    await userEvent.type(input, '   ');
    expect(send).toBeDisabled();
    await userEvent.type(input, '继续');
    expect(send).toBeEnabled();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: '语音播报' })).toHaveFocus();
    await userEvent.tab();
    expect(send).toHaveFocus();
    await userEvent.tab();
    expect(expand).toHaveFocus();
  });

  test('唤起只显示当前输入，最近对话与附件工具按需切换，切换保留草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await fake.sendHomeMessage({ text: '上一轮的私人内容', requestId: crypto.randomUUID() });
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    expect(screen.queryByText('上一轮的私人内容')).toBeNull();
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull();
    expect(screen.queryByRole('button', { name: '看屏幕' })).toBeNull();
    expect(screen.getByRole('button', { name: '语音输入' })).toBeVisible();
    expect(screen.getByRole('button', { name: '语音输入' })).toHaveAttribute('title', '语音输入');
    await userEvent.type(input, '我的草稿');
    const recent = await screen.findByRole('button', { name: '最近对话' });
    await userEvent.click(recent);
    expect(screen.getByText('上一轮的私人内容')).toBeVisible();
    const add = screen.getByRole('button', { name: '添加文件' });
    await userEvent.click(add);
    expect(recent).toHaveAttribute('aria-expanded', 'true');
    expect(input).toHaveFocus();
    fake.pickedImageLabels = ['说明图.png'];
    await userEvent.click(add);
    expect(await screen.findByRole('button', { name: '预览图片 说明图.png' })).toBeVisible();
    expect(screen.getByText('上一轮的私人内容')).toBeVisible();
    expect(input).toHaveFocus();
    await toggleOptions();
    expect(recent).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText('上一轮的私人内容')).toBeNull();
    expect(screen.getByRole('button', { name: '选择模型' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /看屏幕|选择特定窗口|文件夹/ })).toBeNull();
    expect(screen.getByRole('button', { name: '添加文件' })).toBeVisible();
    expect(screen.getByRole('button', { name: '语音播报' })).toBeVisible();
    screen.getByRole('button', { name: '语音播报' }).focus();
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveFocus();
    await toggleOptions();
    await toggleOptions();
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull();
    expect(input).toHaveValue('我的草稿');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1);
  });

  test('重新打开正在回复的对话时解释忙碌状态，回车和按钮都不能重复投递', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedHome({ status: 'running' });
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    expect(screen.getByText('正在回复…')).toBeVisible();
    await userEvent.type(input, '保留我的下一条{Enter}');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(input).toHaveValue('保留我的下一条');
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('专属对话正在执行，请稍后再试。');
  });

  test('没有消息时不显示空白历史、重复说明或无效的历史按钮', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    expect(screen.queryByText(/直接与 Wick 对话|专属对话还没有消息/)).toBeNull();
    expect(screen.queryByRole('button', { name: '最近对话' })).toBeNull();
    expect(screen.getByTestId('companion-command-input')).toBeEnabled();
  });

  test('宿主先到的新任务需要刷新工作区，未找到目标时不能继续发给前一个任务或 Home', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const a = fake.seedTask({ title: '先到的任务' });
    fake.companionState.commandTaskId = a.id;
    await mountCompanion(fake);
    await userEvent.type(screen.getByLabelText('继续追问：先到的任务'), '仅给 A');
    const b = fake.seedTask({ title: '后到的新任务' });
    const select = async (taskId: string | null) => act(async () => {
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId });
    });
    await select(b.id);
    expect(await screen.findByLabelText('继续追问：后到的新任务')).toHaveValue('');
    await select('unknown');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('请选择发送目标');
    expect(screen.queryByTestId('companion-command-input')).toBeNull();
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    expect(screen.queryByRole('button', { name: '在工作台展开' })).toBeNull();
    await select(a.id);
    expect(screen.getByLabelText('继续追问：先到的任务')).toHaveValue('仅给 A');
    await select(null);
    expect(screen.getByLabelText('告诉 Wick 你想做什么')).toHaveValue('');
  });

  test('微调引用仅属于原目标，给另一个任务发送不会消费或带上引用', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const a = fake.seedTask({ title: '原任务' });
    const b = fake.seedTask({ title: '另一个任务' });
    const offer = fake.seedOffer({
      taskId: a.id, title: '审阅原文', reason: '核实', preview: '请核实来源',
      actions: [{ id: 'ask', kind: 'dispatch_task', taskId: a.id, label: '核实', prompt: '请核实来源' }],
    });
    await mountCompanion(fake);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '微调后再做' }));
    expect(await screen.findByLabelText('继续追问：原任务')).toHaveValue('请核实来源');
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: b.id }); });
    expect(screen.queryByTestId('island-offer-refine-bar')).toBeNull();
    await userEvent.type(screen.getByLabelText('继续追问：另一个任务'), '只发给 B');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: b.id, text: '只发给 B' }));
    expect(fake.recordCalls('proactivityConsumeOffer')).toHaveLength(0);
    expect(fake.proactivitySnapshot.activeOffers.some(item => item.id === offer.id)).toBe(true);
  });

  test('不确定投递重试仅在文件上下文也相同的情况下沿用 requestId', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const send = vi.spyOn(fake, 'sendHomeMessage').mockRejectedValue(new Error('未收到响应'));
    await userEvent.type(screen.getByTestId('companion-command-input'), '总结材料');
    const submit = () => userEvent.click(screen.getByRole('button', { name: '发送' }));
    await submit();
    await submit();
    await act(async () => { await useAppStore.getState().stageFileContextPaths('companion', ['/tmp/补充.md']); });
    await submit();
    expect(send).toHaveBeenCalledTimes(3);
    const [first, retry, changed] = send.mock.calls.map(([payload]) => payload);
    expect(first?.requestId).toBeTruthy();
    expect(retry?.requestId).toBe(first?.requestId);
    expect(changed?.stagedFileContextIds).toHaveLength(1);
    expect(changed?.requestId).not.toBe(first?.requestId);
  });

  test('顶部计数排除 Home 与归档任务，切换同步权威状态并保留刘海安全距', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const home = fake.seedTask({ title: '常驻对话' });
    const running = fake.seedTask({ title: '执行任务', status: 'running', action: '读取页面', updatedAt: '2026-12-22T11:00:01Z' });
    fake.seedTask({ title: '暂停的任务', status: 'paused', updatedAt: '2026-12-22T11:00:00Z' });
    fake.seedTask({ title: '归档任务', archivedAt: new Date().toISOString() });
    fake.companionState.homeTaskId = home.id;
    await mountCompanion(fake);

    const tasksTab = screen.getByRole('button', { name: '任务 2' });
    expect(screen.getByRole('button', { name: '在工作台展开' })).toBeVisible();
    const input = screen.getByTestId('companion-command-input');
    fireEvent.change(input, { target: { value: '第一行\n第二行\n第三行' } });
    expect(screen.queryByTestId('island-current-task')).toBeNull();
    expect(screen.getByTestId('island-shell').getAttribute('style')).toContain('var(--island-safe-top)');

    await userEvent.click(tasksTab);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
    expect(screen.getByTestId('island-current-task')).toHaveTextContent('执行任务');
    expect(screen.getByTestId('island-side-task')).toHaveTextContent('暂停的任务');
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: running.id }]);
    expect(screen.queryByText('常驻对话')).not.toBeInTheDocument();
    expect(screen.queryByText('归档任务')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '对话' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', taskId: null, focus: true }]);
    const target = screen.getByRole('combobox', { name: '发送目标' });
    expect(screen.getByTestId('companion-command-input')).toHaveValue('第一行\n第二行\n第三行');
    expect(screen.getByTestId('companion-command-input')).toHaveFocus();
    expect(target).toHaveTextContent('Wick');
    expect(target).toHaveAttribute('title', 'Home 专属对话');
    await userEvent.click(target);
    expect(screen.getByRole('option', { name: 'Home 专属对话' })).toHaveAttribute('aria-selected', 'true');
  });

  test('任务页实时暂停、取消、追问、岛内预览与跳转工作台', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const first = fake.seedTask({
      title: '暂停对象', status: 'running', action: '读取页面', updatedAt: '2026-01-01T00:00:02.000Z',
    });
    const second = fake.seedTask({
      title: '取消对象', status: 'running', action: '写入页面', updatedAt: '2026-01-01T00:00:01.000Z',
    });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 2' }));

    expect(screen.getByRole('button', { name: '取消对象，执行中' })).toBeVisible();
    expect(screen.getAllByRole('button', { name: '取消' })).toHaveLength(1);
    expect(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' })).toHaveAccessibleDescription('暂停对象');
    expect(within(taskCard('暂停对象')).getByText('读取页面')).toBeVisible();
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(fake.recordCalls('pauseTask').at(-1)).toEqual([{ taskId: first.id }]));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: '取消对象，执行中' }));
    expect(within(taskCard('取消对象')).getByRole('button', { name: '取消' })).toHaveAccessibleDescription('取消对象');
    await userEvent.click(within(taskCard('取消对象')).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(fake.recordCalls('cancelTask').at(-1)).toEqual([{ taskId: second.id }]));
    await waitFor(() => expect(within(taskCard('取消对象')).getByText('已停止')).toBeInTheDocument());

    await userEvent.click(screen.getByRole('button', { name: '暂停对象，已暂停' }));
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: first.id }]));
    expect(screen.getByLabelText('继续追问：暂停对象')).toHaveValue('');
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '取消对象，已停止' }));
    await userEvent.click(within(taskCard('取消对象')).getByRole('button', { name: '查看详情' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_preview', taskId: second.id, focus: true },
    ]));
  });

  test('任务详情一次展开一项，按键切换不执行任务操作', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '对照说明', status: 'succeeded', action: '已校对第一个文件' });
    fake.seedTask({ title: '整理附件', status: 'succeeded', action: '已归类第二个文件' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 2' }));
    const main = screen.getByTestId('island-current-task');
    if (main.textContent?.includes('整理附件')) await userEvent.click(screen.getByTestId('island-side-task'));
    expect(main).toHaveTextContent('已校对第一个文件');
    expect(screen.queryByText('已归类第二个文件')).toBeNull();
    screen.getByRole('button', { name: '整理附件，已完成' }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.queryByText('已校对第一个文件')).toBeNull();
    expect(main).toHaveTextContent('已归类第二个文件');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveFocus();
    await userEvent.keyboard('{ArrowUp}');
    expect(main).toHaveTextContent('已校对第一个文件');
    expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('任务页无工作任务时呈现空态', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const home = fake.seedTask({ title: '常驻对话' });
    fake.seedTask({ title: '归档任务', archivedAt: new Date().toISOString() });
    fake.companionState.homeTaskId = home.id;
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
    expect(screen.getByText('还没有工作任务')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('任务控件卸载失焦时指针仍在岛内，抽屉不会误收起', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('Wick 灵动岛抽屉');
    await userEvent.hover(drawer);
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());

    fireEvent.focusOut(drawer);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByLabelText('Wick 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
  });

  test('任务控件卸载后移出鼠标，抽屉不会误收起', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('Wick 灵动岛抽屉');
    await userEvent.hover(drawer);
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());
    expect(drawer).toContainElement(document.activeElement as HTMLElement);

    await userEvent.unhover(drawer);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByLabelText('Wick 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
  });

  test('慢刷新期间暂停控件卸载也不会收起抽屉', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('Wick 灵动岛抽屉');
    const originalGetWorkspace = fake.getWorkspace.bind(fake);
    let release!: () => void;
    const refreshGate = new Promise<void>(resolve => { release = resolve; });
    fake.getWorkspace = async () => {
      await refreshGate;
      return originalGetWorkspace();
    };

    await userEvent.hover(drawer);
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(document.activeElement).toBe(drawer));
    await userEvent.unhover(drawer);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByLabelText('Wick 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
    release();
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());
  });

  test('Home 消息走 sendHomeMessage 并持久化 Home 详情', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.type(screen.getByTestId('companion-command-input'), '你好 Wick');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendHomeMessage')[0]?.[0] as { text: string; requestId: string };
    expect(sent.text).toBe('你好 Wick');
    expect(sent.requestId).toMatch(/^[\da-f-]{36}$/);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]);
  });

  test('发送期间只为本次 Home 的确认让出抽屉，重新唤起不重复发送或收起', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const home = fake.seedHome();
    fake.companionState.homeTaskId = home.id;
    const gate = Promise.withResolvers<void>();
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => { await gate.promise; return send(input); };
    await mountCompanion(fake);
    const input = () => screen.getByTestId('companion-command-input');
    const mark = screen.getByTestId('wick-mark');
    await userEvent.type(input(), '请交给 Codex{Enter}');
    expect(await screen.findByText('正在处理…')).toBeInTheDocument();
    expect(mark).toBeVisible();
    expect(mark).toHaveAttribute('data-phase', 'thinking');
    const approval = (taskId: string) => act(async () => {
      const state = structuredClone(fake.companionState);
      state.projection.groupedQueue.approvals = [{
        kind: 'approval', title: '项目', summary: '确认目录', interventionKey: 'project', taskId,
      }];
      fake.emitCompanionEvent({ kind: 'state', state });
    });
    await approval(crypto.randomUUID());
    expect(input()).toBeDisabled();
    await approval(home.id);
    await waitFor(() => expect(screen.queryByTestId('companion-command-input')).toBeNull());
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }); });
    expect(input()).toBeDisabled();
    await approval(home.id);
    expect(input()).toBeDisabled();
    await act(async () => { gate.resolve(); });
    await waitFor(() => expect(input()).toBeEnabled());
    expect(input()).toHaveValue('');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1);
  });

  test.each([true, false])('最近消息隐藏早已结束的旧回执，保留本轮与仍有操作的交办，允许改派=%s', async canReassign => {
    const fake = new FakeWickBridge();
    configure(fake);
    const detail = await fake.sendHomeMessage({ text: '刚才的进度如何', requestId: crypto.randomUUID() });
    const now = detail.messages[0]!.at;
    const old = new Date(Date.parse(now) - 5000).toISOString();
    detail.taskRefs = ['过去的交办', '仍可操作', '本轮交办'].map((title, index) => ({
      dispatchId: crypto.randomUUID(), eventId: index, at: index === 2 ? now : old,
      kind: index === 1 ? 'continued' : 'spawned', canReassign: index === 1 && canReassign,
      tasks: [{ taskId: crypto.randomUUID(), title, archived: false, status: index === 1 && !canReassign ? 'running' : 'succeeded' }],
    }));
    fake.getHome = async () => structuredClone(detail);
    await mountCompanion(fake);
    expect(screen.queryByText('本轮交办')).toBeNull();
    expect(await screen.findByText(/交办未确认/)).toBeVisible();
    expect(screen.getByRole('button', { name: '最近对话' })).toHaveAccessibleDescription('交办未确认');
    await userEvent.click(screen.getByRole('button', { name: '最近对话' }));
    const recent = within(screen.getByLabelText('Home 最近消息'));
    expect(await recent.findByText('本轮交办')).toBeVisible();
    expect(recent.getByText('仍可操作')).toBeVisible();
    expect(recent.queryByText('过去的交办')).toBeNull();
  });

  test('本次抽屉只配对提交的原文和对应回答，切任务和重新唤起不泄露问答', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '其他任务' });
    const previous = await fake.sendHomeMessage({ text: '先前的私聊', requestId: crypto.randomUUID() });
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      const question = detail.messages.at(-1)!;
      question.text = '内部指令 /tmp/附件.md';
      detail.messages.push(
        { ...question, id: crypto.randomUUID(), role: 'assistant', text: '对应的回答' },
        { ...previous.messages[0]!, id: crypto.randomUUID(), role: 'assistant', text: '无关的回答' },
      );
      return detail;
    };
    await mountCompanion(fake);
    const drawer = screen.getByLabelText('Wick 灵动岛抽屉');
    expect(within(drawer).getByTestId('wick-mark').closest('header')).toBeNull();
    await userEvent.type(screen.getByTestId('companion-command-input'), '请帮我整理{Enter}');
    expect(await screen.findByText('对应的回答')).toBeVisible();
    expect(screen.getByText('请帮我整理')).toBeVisible();
    expect(drawer).not.toHaveTextContent(/内部指令|附件.md|先前的私聊|无关的回答/);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));
    expect(screen.getByTestId('island-current-task')).toHaveTextContent('其他任务');
    expect(screen.getByLabelText('Wick 灵动岛抽屉')).not.toHaveTextContent(/请帮我整理|对应的回答/);
    await userEvent.click(screen.getByRole('button', { name: '对话' }));
    expect(screen.getByText('对应的回答')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '收起' }));
    expect(drawer).not.toBeInTheDocument();
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }); });
    expect(screen.getByLabelText('Wick 灵动岛抽屉')).not.toHaveTextContent(/请帮我整理|对应的回答|先前的私聊/);
    await userEvent.click(screen.getByRole('button', { name: '最近对话' }));
    expect(screen.getByText('请帮我整理')).toBeVisible();
    expect(screen.getByText('先前的私聊')).toBeVisible();
  });

  test('本次抽屉连续展示最近三轮问答，展开和收起历史不改变本轮内容', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      detail.messages.push({ ...detail.messages.at(-1)!, id: crypto.randomUUID(), role: 'assistant', text: `答复${input.text}` });
      return detail;
    };
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    for (const question of ['甲', '乙', '丙', '丁']) {
      await userEvent.type(input, question + '{Enter}');
      expect(await screen.findByText('答复' + question)).toBeVisible();
    }
    const preview = screen.getByLabelText('Home 最近消息');
    expect(within(preview).getAllByText(/^(答复)?[甲乙丙丁]$/).map(line => line.textContent))
      .toEqual(['乙', '答复乙', '丙', '答复丙', '丁', '答复丁']);
    expect(preview).not.toHaveTextContent('甲');
    const history = await fake.getHome();
    history.messages[0]!.at = new Date(Date.parse(history.messages[0]!.at) - 5000).toISOString();
    history.taskRefs = [{
      dispatchId: crypto.randomUUID(), eventId: 1, at: history.messages[0]!.at, kind: 'spawned', canReassign: false,
      tasks: [{ taskId: crypto.randomUUID(), title: '甲的旧交办', archived: false, status: 'succeeded' }],
    }];
    fake.getHome = async () => structuredClone(history);
    await act(async () => { await useAppStore.getState().refreshHome(); });
    const recent = screen.getByRole('button', { name: '最近对话' });
    await userEvent.click(recent);
    expect(screen.getByText('甲')).toBeVisible();
    expect(screen.queryByText('甲的旧交办')).toBeNull();
    await userEvent.click(recent);
    expect(screen.queryByText('甲')).toBeNull();
    expect(screen.getByText('答复乙')).toBeVisible();
  });

  test('当轮短答不遮住交办异常，详情只在用户点开后出现', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      const last = detail.messages.at(-1)!;
      detail.messages.push({ ...last, id: crypto.randomUUID(), role: 'assistant', text: '我会继续关注。' });
      detail.taskRefs = [{
        dispatchId: crypto.randomUUID(), eventId: 1, at: last.at, kind: 'spawned', canReassign: false,
        tasks: [{ taskId: crypto.randomUUID(), title: '未能启动的任务', archived: false, status: 'failed', outcome: 'failed' }],
      }];
      fake.getHome = async () => structuredClone(detail);
      return detail;
    };
    await mountCompanion(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '帮我交办{Enter}');
    expect(await screen.findByText('我会继续关注。')).toBeVisible();
    expect(screen.queryByText('未能启动的任务')).toBeNull();
    const recent = screen.getByRole('button', { name: '最近对话' });
    expect(recent).toHaveAccessibleDescription('交办失败');
    await userEvent.click(recent);
    expect(screen.getByText('未能启动的任务')).toBeVisible();
    await userEvent.click(recent);
    expect(screen.queryByText('未能启动的任务')).toBeNull();
    expect(screen.getByText('我会继续关注。')).toBeVisible();
  });

  test('岛内短答展示强调与行内代码，保留换行且不加载外部图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const send = fake.sendHomeMessage.bind(fake);
    const messageId = crypto.randomUUID();
    let taskId: string | undefined;
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      taskId = detail.home.id;
      detail.messages.push({ ...detail.messages.at(-1)!, id: messageId, role: 'assistant',
        text: '十二加十九等于 **31**。\n运行 `npm test`。![外部图](https://example.com/test.png)' });
      return detail;
    };
    await mountCompanion(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '帮我算一下{Enter}');
    const preview = screen.getByLabelText('Home 最近消息');
    expect(await within(preview).findByText('31', { selector: 'strong' })).toBeVisible();
    expect(within(preview).getByText('npm test', { selector: 'code' })).toBeVisible();
    expect(preview.textContent).toContain('31。\n运行');
    expect(preview.querySelector('img')).toBeNull();
    await userEvent.click(within(preview).getByRole('button', { name: '将回答放到桌面' }));
    expect(fake.recordCalls('openMaterial')).toEqual([[{ kind: 'message', taskId, messageId }]]);
  });

  test.each(['停放鼠标', '编辑草稿', '选择附件', '上翻阅读'])('短回应原位可读，只在没有继续操作时收起 · %s', async mode => {
    const fake = new FakeWickBridge();
    configure(fake);
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      detail.messages.push({ ...detail.messages.at(-1)!, id: crypto.randomUUID(), role: 'assistant', text: '当前轮次尚未核实。' });
      fake.getHome = async () => structuredClone(detail);
      return detail;
    };
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '进度如何');
    vi.useFakeTimers();
    await act(async () => { fireEvent.keyDown(input, { key: 'Enter' }); });
    expect(screen.getByText('当前轮次尚未核实。')).toBeVisible();
    expect(input).toBeEnabled();
    fireEvent.pointerEnter(screen.getByLabelText('Wick 灵动岛抽屉'));
    if (mode === '编辑草稿') fireEvent.change(input, { target: { value: '另一个要求' } });
    if (mode === '选择附件') {
      fake.pickedFileContextPaths = ['/tmp/附件.md'];
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: '添加文件' })); });
    }
    if (mode === '上翻阅读') {
      const content = screen.getByLabelText('Home 最近消息').parentElement!;
      Object.defineProperties(content, { scrollHeight: { value: 740 }, clientHeight: { value: 420 } });
      fireEvent.scroll(content, { target: { scrollTop: 30 } });
      await act(async () => { await vi.advanceTimersByTimeAsync(13000); });
      expect(fake.recordCalls('setCompanionSurface')).not.toContainEqual([{ action: 'collapse' }]);
      fireEvent.scroll(content, { target: { scrollTop: 320 } });
      await act(async () => { await vi.advanceTimersByTimeAsync(11000); });
      expect(input).toBeInTheDocument();
    }
    await act(async () => { await vi.advanceTimersByTimeAsync(13000); });
    if (mode === '选择附件') {
      expect(screen.getByRole('button', { name: '移除文件 附件.md' })).toBeVisible();
      expect(fake.recordCalls('setCompanionSurface')).not.toContainEqual([{ action: 'collapse' }]);
    } else if (mode === '编辑草稿') {
      expect(input).toHaveValue('另一个要求');
      expect(fake.recordCalls('setCompanionSurface')).not.toContainEqual([{ action: 'collapse' }]);
    } else {
      expect(fake.recordCalls('setCompanionSurface')).toContainEqual([{ action: 'collapse' }]);
      expect(input).not.toBeInTheDocument();
    }
  });

  test('暂停中的 Home 仍走 sendHomeMessage 而不是介入指定任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const home = fake.seedHome({ status: 'paused', paused: true });
    fake.companionState.homeTaskId = home.id;
    await mountCompanion(fake);

    await userEvent.type(screen.getByTestId('companion-command-input'), '继续 Home{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({ text: '继续 Home' });
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('指定暂停任务默认进入追问并使用 interveneTask', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '暂停任务', status: 'paused', paused: true });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);

    expect(screen.getByLabelText('继续追问：暂停任务')).toBeInTheDocument();
    await userEvent.type(screen.getByTestId('companion-command-input'), '继续执行{Enter}');
    await waitFor(() => expect(fake.recordCalls('interveneTask')).toHaveLength(1));
    expect(fake.recordCalls('interveneTask')[0]?.[0]).toMatchObject({ taskId: task.id, text: '继续执行' });
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('暂停追问在落库前限制 4000 字，并在超过 80% 时显示计数', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '暂停长文', status: 'paused', paused: true });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');

    fireEvent.change(input, { target: { value: 'a'.repeat(3201) } });
    expect(screen.getByText('3201 / 4000')).toBeInTheDocument();

    fireEvent.change(input, { target: { value: 'a'.repeat(4001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('内容不能超过 4000 字。');
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);

    fireEvent.change(input, { target: { value: 'b'.repeat(4000) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('interveneTask')).toHaveLength(1));
    expect(fake.recordCalls('interveneTask')[0]?.[0]).toMatchObject({
      taskId: task.id,
      text: 'b'.repeat(4000),
    });
  });

  test('普通任务仍允许超过 4000 字，发送前只受 20000 字上限约束', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '运行任务', status: 'running' });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');

    fireEvent.change(input, { target: { value: 'c'.repeat(20001) } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('内容不能超过 20000 字。');
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);

    fireEvent.change(input, { target: { value: 'c'.repeat(4001) } });
    expect(screen.queryByText('4001 / 4000')).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      taskId: task.id,
      text: 'c'.repeat(4001),
    });
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
  });

  test('主聊发送目标不提供手动新建，交办请求只发送给 Wick', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '已有工作' });
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    expect(await screen.findByRole('option', { name: '追问：已有工作' })).toBeVisible();
    expect(screen.queryByRole('option', { name: /新建.*任务/ })).toBeNull();
    await userEvent.click(screen.getByRole('option', { name: 'Home 专属对话' }));
    await userEvent.type(screen.getByTestId('companion-command-input'), '请交办整理周报');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({ text: '请交办整理周报' });
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(fake.recordCalls('setAppPreferences')).toHaveLength(0);
  });

  test('任务搜索不提供手动新建，仍可切回 Wick 和对话选项', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.companionState.commandTaskId = fake.seedTask({ title: '已有工作' }).id;
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    expect(await screen.findByRole('option', { name: '追问：已有工作' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /新建.*任务/ })).toBeNull();
    expect(screen.getByRole('button', { name: '对话选项' })).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: '问 Wick' }));
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('Wick');
  });

  test('追问失败后原稿、附件与重试编号只属于原任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const a = fake.seedTask({ title: '整理 A' });
    const b = fake.seedTask({ title: '整理 B' });
    fake.companionState.commandTaskId = a.id;
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '整理 A');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('仅A.png')]) });
    await screen.findByRole('button', { name: '预览图片 仅A.png' });
    await act(async () => { await useAppStore.getState().stageFileContextPaths(`companion:${a.id}`, ['/tmp/A.txt']); });
    const send = vi.spyOn(fake, 'sendTaskMessage').mockRejectedValueOnce(new Error('图片暂不可用'));
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    const failed = await screen.findByLabelText('继续追问：整理 A');
    expect(failed).toHaveValue('整理 A');
    expect(screen.getByRole('button', { name: '预览图片 仅A.png' })).toBeInTheDocument();
    expect(screen.getByText('A.txt')).toBeInTheDocument();
    await userEvent.click(screen.getByTestId('island-side-task'));
    const fresh = screen.getByTestId('companion-command-input');
    expect(fresh).toHaveValue('');
    expect(screen.queryByText('A.txt')).toBeNull();
    expect(screen.queryByRole('button', { name: '预览图片 仅A.png' })).toBeNull();
    await userEvent.type(fresh, '整理 B');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    const [first, second] = send.mock.calls.map(([payload]) => payload);
    expect(first).toMatchObject({ taskId: a.id, stagedImageIds: [expect.any(String)], stagedFileContextIds: [expect.any(String)] });
    expect(second).toMatchObject({ taskId: b.id, text: '整理 B' });
    expect(second?.requestId).not.toBe(first?.requestId);
    expect(second?.stagedImageIds).toBeUndefined();
    expect(second?.stagedFileContextIds).toBeUndefined();
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: a.id }); });
    expect(await screen.findByLabelText('继续追问：整理 A')).toHaveValue('整理 A');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(send.mock.calls[2]?.[0]).toEqual(first));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
  });

  test.each(['原样重试', '已有手动图', '原图过期'])('语音自动看屏失败后从灵动岛重试：%s', async kind => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '看图核对', status: 'idle' });
    await mountCompanion(fake);
    const scope = `companion:${task.id}` as const;
    if (kind === '已有手动图') {
      await act(async () => useAppStore.getState().stageImageFiles(scope, [imageFile('手动图.png')], 'paste'));
    }
    const manual = useAppStore.getState().screenContexts[scope]?.stagedImages[0];
    const frame = await fake.captureScreen({ mode: 'cursor-display' });
    if (kind === '原图过期') fake.stagedImages.delete(frame.id);
    await act(async () => fake.emitVoiceDraft({
      draftId: crypto.randomUUID(), text: '看看这张图', target: { kind: 'task', taskId: task.id },
      reason: 'send_failed', error: '发送失败', requestId: 'retry-frame', stagedImageIds: [frame.id],
    }));
    const input = screen.getByTestId('companion-command-input');
    await waitFor(() => expect(input).toHaveValue('看看这张图'));
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    if (kind === '原样重试') {
      expect(screen.getByRole('button', { name: '预览图片 ' + frame.label })).toBeVisible();
    } else {
      expect(screen.queryByRole('button', { name: '预览图片 ' + frame.label })).toBeNull();
      if (manual) expect(screen.getByRole('button', { name: '预览图片 手动图.png' })).toBeVisible();
      else expect(await screen.findByText(/暂存图片不存在或已被发送/)).toBeVisible();
    }
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendTaskMessage')[0]![0] as { requestId: string; taskId: string; stagedImageIds?: string[] };
    expect(sent.taskId).toBe(task.id);
    expect(sent.stagedImageIds).toEqual(kind === '原样重试' ? [frame.id] : manual ? [manual.id] : undefined);
    expect(sent.requestId === 'retry-frame').toBe(kind === '原样重试');
    expect(fake.recordCalls('captureScreen')).toHaveLength(1);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
  });

  test('语音追问失败只重发本任务的图片并沿用原投递编号', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '听写的任务', status: 'idle' });
    await mountCompanion(fake);
    const scope = `companion:${task.id}` as const;
    await act(async () => {
      await useAppStore.getState().stageImageFiles(scope, [imageFile('本轮.png')], 'paste');
      await useAppStore.getState().stageImageFiles('companion', [imageFile('稍后.png')], 'paste');
    });
    const [one] = useAppStore.getState().screenContexts[scope]!.stagedImages;
    const [other] = useAppStore.getState().screenContexts.companion!.stagedImages;
    await act(async () => { fake.emitVoiceDraft({
      draftId: crypto.randomUUID(), text: '只看本轮的截图', reason: 'send_failed', error: '未确认投递',
      requestId: 'retry-voice', target: { kind: 'task', taskId: task.id }, stagedImageIds: [one!.id],
    }); });
    expect(await screen.findByLabelText('继续追问：听写的任务')).toHaveValue('只看本轮的截图');
    expect(screen.getByRole('button', { name: '预览图片 本轮.png' })).toBeInTheDocument();
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([other]);
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      taskId: task.id, requestId: 'retry-voice', stagedImageIds: [one!.id],
    }));
  });

  test('主聊草稿交接给工作台的 Home，收到确认后清空', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    await userEvent.type(screen.getByTestId('companion-command-input'), '交给 Wick');
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));

    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    const input = fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput;
    expect(input.taskId).toBeUndefined();
    expect(input.handoff).toEqual({ text: '交给 Wick', taskId: null, handoffId: expect.any(String) });
    expect(input.handoff?.handoffId).toEqual(expect.any(String));

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: handoffId(fake), ok: true }); });
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue(''));
  });

  test('已有任务空草稿展开到工作台时只打开该任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '已有工作' });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow')).toEqual([[{ view: 'workbench', taskId: task.id }]]);
  });

  test.each(['home', 'task'] as const)('迟到的 new_task 语音不改写 %s 草稿，也不阻塞有效转写', async kind => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '已有工作' });
    if (kind === 'task') fake.companionState.commandTaskId = task.id;
    const target = kind === 'task' ? { kind, taskId: task.id } : { kind };
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target, triggerMode: 'hands_free' }]);
    await act(async () => {
      await fake.cancelVoiceCapture();
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: kind === 'task' ? task.id : null });
    });
    await userEvent.type(screen.getByTestId('companion-command-input'), '原稿');
    const stale = { draftId: crypto.randomUUID(), text: '旧转写', target: { kind: 'new_task' }, reason: 'review' };
    await act(async () => { fake.emitVoiceDraft(stale as Parameters<typeof fake.emitVoiceDraft>[0]); });
    expect(screen.getByTestId('companion-command-input')).toHaveValue('原稿');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent(kind === 'task' ? task.title : 'Wick');
    await act(async () => {
      fake.emitVoiceDraft({ draftId: crypto.randomUUID(), text: '有效转写', target, reason: 'review' });
    });
    expect(screen.getByTestId('companion-command-input')).toHaveValue('原稿 有效转写');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
  });

  test('语音自动发送失败后原样重试复用 requestId，且不重复创建任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ id: 'voice-created', title: '语音新任务', status: 'idle' });
    await mountCompanion(fake);

    await act(async () => {
      fake.emitVoiceDraft({
        draftId: crypto.randomUUID(),
        text: '整理今天的会议',
        target: { kind: 'task', taskId: task.id },
        reason: 'send_failed',
        error: '发送失败，请重试。',
        requestId: 'voice-request-1',
      });
    });
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue('整理今天的会议'));
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('语音新任务');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      taskId: task.id,
      text: '整理今天的会议',
      requestId: 'voice-request-1',
    });
  });

  test('宿主命令切换目标后，失败重试的身份不跟随到新任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const paused = fake.seedTask({ id: 'voice-paused', title: '暂停任务', status: 'paused', paused: true });
    const idle = fake.seedTask({ id: 'voice-idle', title: '空闲任务', status: 'idle' });
    await mountCompanion(fake);

    await act(async () => {
      fake.emitVoiceDraft({
        draftId: crypto.randomUUID(),
        text: '原样重试',
        target: { kind: 'task', taskId: paused.id },
        reason: 'send_failed',
        error: '发送失败，请重试。',
        requestId: 'voice-request-paused',
      });
    });
    await waitFor(() => expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('暂停任务'));

    // 宿主命令改派到另一个任务：原任务的 requestId 与暂停状态都不该跟过去。
    await act(async () => {
      await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: idle.id });
    });
    await waitFor(() => expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('空闲任务'));

    expect(screen.getByTestId('companion-command-input')).toHaveValue('');
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    fireEvent.keyDown(screen.getByTestId('companion-command-input'), { key: 'Enter' });
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    await userEvent.type(screen.getByTestId('companion-command-input'), '空闲任务的新消息');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
    const sent = fake.recordCalls('sendTaskMessage')[0]?.[0] as { taskId: string; requestId: string };
    expect(sent.taskId).toBe(idle.id);
    expect(sent).toMatchObject({ text: '空闲任务的新消息' });
    expect(sent.requestId).not.toBe('voice-request-paused');
  });

  test('仅图片发送会通过 Home 携带暂存图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      detail.messages.push({ ...detail.messages.at(-1)!, id: crypto.randomUUID(), role: 'assistant', text: '收到图片了。' });
      return detail;
    };
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('仅图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 仅图片.png' });

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      text: '',
      stagedImageIds: [expect.any(String)],
    });
    const messages = await screen.findByLabelText('Home 最近消息');
    expect(messages).toHaveTextContent('你1 张图片Wick收到图片了。');
    expect(messages).not.toHaveTextContent('仅图片.png');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
  });

  test.each([
    [false, '1 个文件夹'],
    [true, '1 个文件 · 1 个文件夹'],
  ] as const)('纯附件按类型计数，不显示名称或路径（含文件 %s）', async (includeFile, expected) => {
    const fake = new FakeWickBridge();
    configure(fake);
    const items = [{ id: crypto.randomUUID(), label: '资料.pdf', kind: 'directory' as const },
      ...(includeFile ? [{ id: crypto.randomUUID(), label: '摘要.md', kind: 'file' as const }] : [])];
    vi.spyOn(fake, 'stageFileContext').mockResolvedValue({ items, rejected: [] });
    const send = fake.sendHomeMessage.bind(fake);
    fake.sendHomeMessage = async input => {
      const detail = await send(input);
      detail.messages.push({ ...detail.messages.at(-1)!, id: crypto.randomUUID(), role: 'assistant', text: '收到了。' });
      return detail;
    };
    await mountCompanion(fake);
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('companion', items.map(item => '/tmp/' + item.label));
    });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      text: '', stagedFileContextIds: items.map(item => item.id),
    });
    const messages = await screen.findByLabelText('Home 最近消息');
    expect(messages).toHaveTextContent(`你${expected}Wick收到了。`);
    expect(messages).not.toHaveTextContent(/资料\.pdf|摘要\.md|\/tmp/);
  });

  test('目录内模型统一支持看图：不再出现非视觉阻断或切换模型入口', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('视觉输入.png')]) });
    await screen.findByRole('button', { name: '预览图片 视觉输入.png' });
    expect(screen.queryByText('当前模型不支持图片输入。')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '切换支持视觉的模型' })).not.toBeInTheDocument();
    await userEvent.type(input, '请分析');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      text: '请分析',
      stagedImageIds: [expect.any(String)],
    });
  });

  test('语音槽位启动捕获并保留草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留草稿');

    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);
    expect(fake.companionState.surface).toBe('voice_listening');

    await act(async () => { await fake.cancelVoiceCapture(); });
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue('保留草稿'));
  });

  test('非图片投喂成为只读本地文件 Context 并在抽屉中提示', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.companionState.surface = 'drop_zone';
    await mountCompanion(fake);

    fireEvent.drop(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([Object.assign(new File(['说明'], '说明.txt', { type: 'text/plain' }), { path: '/tmp/说明.txt' })]),
    });
    expect(await screen.findByText(/已附带只读本地文件：说明\.txt/)).toBeInTheDocument();
    expect(fake.recordCalls('stageImageAttachment')).toHaveLength(0);
    expect(fake.recordCalls('stageFileContext')).toHaveLength(1);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'chat', focus: true },
    ]);

    await userEvent.click(screen.getByRole('button', { name: '关闭投喂提示' }));
    expect(screen.queryByText(/已附带只读本地文件/)).not.toBeInTheDocument();
  });

  test('顶部投喂区把图片和文件绑定到原任务，不把附件留在 Home', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '投喂任务' });
    fake.companionState.surface = 'drop_zone';
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    fireEvent.drop(screen.getByTestId('island-drop-zone'), { dataTransfer: fileTransfer([
      imageFile('附图.png'), Object.assign(new File(['资料'], '附件.txt', { type: 'text/plain' }), { path: '/tmp/附件.txt' }),
    ]) });
    await screen.findByLabelText('继续追问：投喂任务');
    expect(screen.getByRole('button', { name: '预览图片 附图.png' })).toBeInTheDocument();
    expect(screen.getByText('附件.txt')).toBeInTheDocument();
    expect(useAppStore.getState().screenContexts.companion?.stagedImages.length ?? 0).toBe(0);
    expect(useAppStore.getState().fileContexts.companion?.items.length ?? 0).toBe(0);
  });

  test('换行、六张图、浏览器列表、模型选择器与图片预览全程不改变 OS 窗口', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    connectTab(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '第一行{Shift>}{Enter}{/Shift}第二行');
    expect(input).toHaveValue('第一行\n第二行');

    fireEvent.paste(input, {
      clipboardData: fileTransfer(Array.from({ length: 6 }, (_, index) => imageFile(`固定 ${index + 1}.png`))),
    });
    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(6));

    await toggleOptions();
    expect(screen.queryByRole('button', { name: '选择特定窗口' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await screen.findByRole('option', { name: '不附带标签页' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('option', { name: '不附带标签页' })).not.toBeInTheDocument());
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: '选择模型' }));
    const models = await screen.findByRole('listbox', { name: '测试供应商 的模型' });
    await userEvent.click(within(models).getByRole('option', { name: /视觉模型/ }));
    await waitFor(() => expect(fake.recordCalls('selectTaskModel')).toHaveLength(1));
    expect(fake.recordCalls('selectTaskModel')[0]?.[0]).toMatchObject({ taskId: fake.workspace.home!.id });

    await userEvent.click(screen.getByRole('button', { name: '预览图片 固定 1.png' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('固定 1.png');
    await userEvent.click(screen.getByRole('button', { name: '关闭图片预览' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '预览图片 固定 1.png' })).toBeInTheDocument();
  });

  test('岛屿仅选择浏览器标签也随工作台交接保留 target', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    connectTab(fake);
    await mountCompanion(fake);
    await toggleOptions();
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 示例页/ }));
    await toggleOptions();
    expect(screen.getByRole('button', { name: '选择浏览器标签页' })).toHaveTextContent('Chrome · 示例页');
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    expect((fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput).handoff).toMatchObject({
      text: '', target: { browserId: 'chrome-1', tabId: 8 },
    });
  });

  test('ACK 清理旧交接后，保留新选标签时 dirty 仍为 true', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.browserTree.browsers = [{
      browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
      tabs: [
        { tabId: 8, windowId: 1, title: '当前页', url: 'https://example.com/current', active: true, pinned: false, debuggerAttached: false },
        { tabId: 9, windowId: 1, title: '另一页', url: 'https://example.com/other', active: false, pinned: false, debuggerAttached: false },
      ],
    }];
    await mountCompanion(fake);
    await toggleOptions();
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 当前页/ }));
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const pending = handoffId(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 另一页/ }));
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: pending, ok: true }); });
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)?.[0]).toEqual({ dirty: true });
    expect(screen.getByRole('button', { name: '选择浏览器标签页' })).toHaveTextContent('Chrome · 另一页');
  });

  test('交接失败保留全部 Context，匹配的成功 ACK 才精确清理', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.browserTree.browsers = [{
      browserId: 'browser',
      browserName: 'Chrome',
      connectedAt: 1,
      tabs: [{
        tabId: 7, windowId: 1, title: '现有网页', url: 'https://example.org',
        active: true, pinned: false, debuggerAttached: false,
      }],
    }];
    const task = fake.seedTask({ title: '交接目标' });
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '追问：交接目标' }));
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '交接草稿');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('交接图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 交接图片.png' });
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    expect((fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput).handoff).toMatchObject({
      text: '交接草稿',
      taskId: task.id,
      stagedImageIds: [expect.any(String)],
    });
    const first = handoffId(fake);
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: first, ok: false }); });
    expect(await screen.findByRole('alert')).toHaveTextContent('交接未完成，草稿已保留，请重试。');
    expect(input).toHaveValue('交接草稿');
    expect(screen.getByRole('button', { name: '预览图片 交接图片.png' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(2));
    const second = handoffId(fake);
    expect(second).not.toBe(first);
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: second, ok: true }); });
    await waitFor(() => expect(input).toHaveValue(''));
    expect(screen.queryByRole('button', { name: '预览图片 交接图片.png' })).not.toBeInTheDocument();
    expect(useAppStore.getState().screenContexts[`companion:${task.id}`]?.stagedImages).toEqual([]);
    expect(useAppStore.getState().screenContexts.companion).toBeUndefined();
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveAttribute('title', 'Home 专属对话');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('Wick');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]);
  });

  test('文件 Context 随在工作台展开交接并只在 ACK 后清空岛内芯片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('companion', ['/tmp/handoff-notes.md']);
    });
    expect(await screen.findByText('handoff-notes.md')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));

    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    const input = fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput;
    expect(input.handoff?.stagedFileContextIds).toEqual([expect.any(String)]);
    expect(screen.getByText('handoff-notes.md')).toBeInTheDocument();

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: handoffId(fake), ok: true }); });
    await waitFor(() => expect(screen.queryByText('handoff-notes.md')).not.toBeInTheDocument());
    expect(useAppStore.getState().fileContexts.companion?.items).toEqual([]);
  });

  test('交接 10 秒超时保留草稿，迟到 ACK 不得清理新交接', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '不会丢的草稿');
    vi.useFakeTimers({ shouldAdvanceTime: true });

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const first = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(screen.getByRole('alert')).toHaveTextContent('交接未完成，草稿已保留，请重试。');
    expect(input).toHaveValue('不会丢的草稿');

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const second = handoffId(fake);
    expect(second).not.toBe(first);
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: first, ok: true }); });
    expect(input).toHaveValue('不会丢的草稿');
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: second, ok: true }); });
    await waitFor(() => expect(input).toHaveValue(''));
  });

  test('交接超时后草稿已改动，迟到成功 ACK 仍清理已交接图片但保留新草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '迟到的图片');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('交接图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 交接图片.png' });
    vi.useFakeTimers({ shouldAdvanceTime: true });

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const id = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await userEvent.type(input, '，又补了一句');

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: id, ok: true }); });
    expect(input).toHaveValue('迟到的图片，又补了一句');
    expect(screen.queryByRole('button', { name: '预览图片 交接图片.png' })).not.toBeInTheDocument();
  });

  test('交接超时后只补图片未改文字，迟到成功 ACK 保留文字和新图', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '迟到的图片');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('交接图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 交接图片.png' });
    vi.useFakeTimers({ shouldAdvanceTime: true });

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const id = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('后补图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 后补图片.png' });

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: id, ok: true }); });
    expect(input).toHaveValue('迟到的图片');
    expect(screen.queryByRole('button', { name: '预览图片 交接图片.png' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '预览图片 后补图片.png' })).toBeInTheDocument();
  });

  test('交接后补图再切到 B，A 的迟到回执只收走它接管的图，保留文字和后补图', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const a = fake.seedTask({ title: '图稿 A' });
    const b = fake.seedTask({ title: '图稿 B' });
    fake.companionState.commandTaskId = a.id;
    await mountCompanion(fake);
    const input = screen.getByLabelText('继续追问：图稿 A');
    await userEvent.type(input, '为图片做说明');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('旧.png')]) });
    await screen.findByRole('button', { name: '预览图片 旧.png' });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const id = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('新.png')]) });
    await screen.findByRole('button', { name: '预览图片 新.png' });
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: b.id }); });
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: id, ok: true }); });
    expect(screen.getByLabelText('继续追问：图稿 B')).toHaveValue('');
    await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: a.id }); });
    expect(screen.getByLabelText('继续追问：图稿 A')).toHaveValue('为图片做说明');
    expect(screen.getByRole('button', { name: '预览图片 新.png' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '预览图片 旧.png' })).toBeNull();
  });

  test('交接超时未重试时，内容一致的迟到成功 ACK 清理草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '迟到的成功');
    vi.useFakeTimers({ shouldAdvanceTime: true });

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const id = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    expect(input).toHaveValue('迟到的成功');

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: id, ok: true }); });
    await waitFor(() => expect(input).toHaveValue(''));
  });

  test('交接超时后草稿已改动，迟到成功 ACK 不清除新内容', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '迟到的成功');
    vi.useFakeTimers({ shouldAdvanceTime: true });

    fireEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const id = handoffId(fake);
    await act(async () => { await vi.advanceTimersByTimeAsync(10_000); });
    await userEvent.type(input, '，又补了一句');

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: id, ok: true }); });
    expect(input).toHaveValue('迟到的成功，又补了一句');
  });

  test('切换发送目标后，旧交接的成功 ACK 不重置新目标或新草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const first = fake.seedTask({ title: '任务 A' });
    fake.seedTask({ title: '任务 B' });
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '追问：任务 A' }));
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '旧草稿');
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    const pending = handoffId(fake);
    expect((fake.recordCalls('openMainWindow').at(-1)?.[0] as OpenMainWindowInput).handoff).toMatchObject({
      taskId: first.id,
    });

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '追问：任务 B' }));
    await userEvent.clear(screen.getByTestId('companion-command-input'));
    await userEvent.type(screen.getByTestId('companion-command-input'), '发往 B 的新草稿');
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: pending, ok: true }); });

    expect(screen.getByLabelText('继续追问：任务 B')).toHaveValue('发往 B 的新草稿');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('任务 B');
  });

  test('IME 组合态忽略 Enter/Esc，脏草稿按 Esc 立即收起并保留内容', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '组合输入');

    fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    expect(screen.queryByText('再按一次 Esc 收起（草稿已保留）')).not.toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    const dirtyCalls = fake.recordCalls('setCompanionDraftDirty').map(call => call[0]);
    expect(dirtyCalls).toContainEqual({ dirty: true });
    // S07-2：抽屉随收起卸载，必须把宿主的草稿保护归还，否则写穿透会被永久拒绝。
    expect(dirtyCalls.at(-1)).toEqual({ dirty: false });
  });

  test('Esc 逐层收起浏览器弹层、选项与抽屉', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    connectTab(fake);
    await mountCompanion(fake);

    await toggleOptions();
    expect(screen.queryByRole('button', { name: '选择特定窗口' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await screen.findByRole('option', { name: '不附带标签页' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('option', { name: '不附带标签页' })).not.toBeInTheDocument());
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);

    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('button', { name: '选择模型' })).toBeNull();
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('空草稿失焦收起抽屉，但内部异步回焦不会误关', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    vi.useFakeTimers();
    const input = screen.getByTestId('companion-command-input');
    // 模拟弹层关闭或 rAF 回焦：短时间内焦点回到抽屉内部时，不得提前误收起。
    act(() => { input.focus(); input.blur(); });
    act(() => { vi.advanceTimersByTime(40); });
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    act(() => { input.focus(); vi.advanceTimersByTime(120); });
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);

    // 真正失焦且未回焦时，120ms 缓冲后正常收起。
    act(() => { input.blur(); vi.advanceTimersByTime(120); });
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
  });

  test('脏草稿失焦保留抽屉', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '失焦也保留');
    fireEvent.pointerOut(input, { relatedTarget: document.body });
    act(() => { input.blur(); });
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(input).toHaveValue('失焦也保留');
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
  });

  test('语音回填草稿允许失焦收起，但保留可继续编辑的内容', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    await act(async () => {
      fake.emitVoiceDraft({
        draftId: crypto.randomUUID(),
        text: '语音回填内容',
        target: { kind: 'home' },
        reason: 'review',
      });
    });
    const input = await screen.findByTestId('companion-command-input');
    await waitFor(() => expect(input).toHaveValue('语音回填内容'));
    act(() => { input.blur(); });
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    expect(input).toHaveValue('语音回填内容');
  });

  test('+N 角标打开任务 Tab 的置顶三分组队列，任意条目可直达工作台', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const sessionId = crypto.randomUUID();
    const approvalTask = fake.seedTask({
      title: '审批事项',
      updatedAt: '2026-01-01T00:00:00.000Z',
      pending: [{
        sessionId,
        agentName: 'Wick',
        request: null,
        plan: {
          planId: crypto.randomUUID(), revision: 1, change: 'minor', summary: '审批说明',
          details: '详情', reason: '原因', basis: '依据', phase: 'proposed',
        },
      }],
    });
    const deliveryTask = fake.seedTask({
      title: '交付事项',
      status: 'succeeded',
      action: '已完成',
      updatedAt: '2026-01-01T00:01:00.000Z',
    });
    fake.companionState.unreadTaskIds = [deliveryTask.id];
    fake.seedOffer({
      taskId: deliveryTask.id,
      title: '合并请缨',
      reason: '同一任务的余波',
      actions: [{ id: 'inspect', label: '查看', kind: 'open_workbench', taskId: deliveryTask.id }],
    });
    const standalone = fake.seedOffer({
      taskId: null,
      title: '独立请缨',
      reason: '别处的潜在收益',
    });
    fake.refreshIslandSurface();
    await mountCompanion(fake);

    const badge = screen.getByTestId('island-overflow-badge');
    expect(badge).toHaveTextContent('+2 项');
    await userEvent.click(badge);
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'tasks', focus: true },
    ]));

    expect(await screen.findByRole('button', { name: '待处理 3' })).toHaveAttribute('aria-expanded', 'true');
    const queue = screen.getByTestId('island-grouped-queue');
    expect(within(queue).getByRole('group', { name: '审批' })).toHaveTextContent('审批事项');
    expect(within(queue).getByRole('group', { name: '交付' })).toHaveTextContent('交付事项');
    const offersGroup = within(queue).getByRole('group', { name: '请缨' });
    expect(offersGroup).toHaveTextContent('独立请缨');
    expect(offersGroup).not.toHaveTextContent('合并请缨');
    expect(screen.queryByTestId('island-current-task')).toBeNull();
    expect(screen.getAllByText('交付事项')).toHaveLength(1);
    expect(screen.queryByTestId('companion-command-input')).toBeNull();

    await userEvent.click(within(queue).getByRole('button', { name: '交付事项：在工作台打开' }));
    await waitFor(() => expect(fake.recordCalls('ackCompanionDelivery').at(-1)).toEqual([{ taskId: deliveryTask.id }]));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: deliveryTask.id }]);

    await userEvent.click(within(queue).getByRole('button', { name: '审批事项：在工作台打开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: approvalTask.id }]);

    await userEvent.click(within(queue).getByRole('button', { name: '独立请缨：在工作台打开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench' }]);
    expect(standalone.taskId).toBeNull();

    const toggle = within(queue).getByRole('button', { name: /待看队列/ });
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: '审批' })).not.toBeInTheDocument();
  });

  test('微调后再做切到对话 Tab、预填可取消的引用条且绝不自动发送', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '材料对比', status: 'succeeded', action: '发现分歧' });
    const offer = fake.seedOffer({
      taskId: task.id,
      title: '起草澄清',
      reason: '两份材料仍有分歧',
      preview: '给出一句话澄清',
      actions: [{
        id: 'draft', label: '起草澄清', kind: 'dispatch_task', taskId: task.id, prompt: '给出一句话澄清',
      }],
    });
    await mountCompanion(fake);
    expect(screen.getByTestId('island-offer-card')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '微调后再做' }));

    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      { offerId: offer.id, action: { kind: 'refine' } },
    ]));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'chat', focus: true },
    ]));

    const bar = await screen.findByTestId('island-offer-refine-bar');
    expect(bar).toHaveTextContent('引用提醒');
    expect(bar).toHaveTextContent('起草澄清');
    expect(fake.proactivitySnapshot.activeOffers.some(item => item.id === offer.id)).toBe(true);
    expect(screen.getByRole('button', { name: '对话' })).toHaveAttribute('title', '返回 Wick 对话');
    const input = screen.getByTestId('companion-command-input');
    expect(input).toHaveValue('给出一句话澄清');
    expect(screen.getByLabelText('继续追问：材料对比')).toBe(input);

    // 预填不是执行：直到用户发送前没有任何消息、任务或静音被写入。
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('proactivityCreateMute')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      taskId: task.id,
      text: '给出一句话澄清',
    });
    await waitFor(() => expect(fake.recordCalls('proactivityConsumeOffer').at(-1)).toEqual([
      { offerId: offer.id },
    ]));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
    expect(screen.queryByTestId('island-offer-refine-bar')).not.toBeInTheDocument();
  });

  test('独立 Offer 的微调发送后服务端收敛，不会立即重弹同一张卡', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const offer = fake.seedOffer({
      taskId: null,
      title: '独立提醒',
      reason: '外部信号仍未处理',
      preview: '给我一句话澄清',
      actions: [{ id: 'ask', label: '问一句', kind: 'dispatch_home', prompt: '给我一句话澄清' }],
    });
    await mountCompanion(fake);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '微调后再做' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'chat', focus: true },
    ]));
    expect(await screen.findByTestId('island-offer-refine-bar')).toHaveTextContent('独立提醒');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    await waitFor(() => expect(fake.recordCalls('proactivityConsumeOffer').at(-1)).toEqual([
      { offerId: offer.id },
    ]));
    expect(screen.queryByTestId('island-offer-refine-bar')).not.toBeInTheDocument();
    expect(fake.proactivitySnapshot.activeOffers).toHaveLength(0);
  });

  test('Offer 被撤回时微调引用自动清空', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const offer = fake.seedOffer({
      taskId: null,
      title: '失效提醒',
      reason: '证据已变化',
      preview: '拟一句话',
      actions: [{ id: 'ask', label: '问一句', kind: 'dispatch_home', prompt: '拟一句话' }],
    });
    await mountCompanion(fake);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '微调后再做' }));
    expect(await screen.findByTestId('island-offer-refine-bar')).toBeInTheDocument();

    fake.invalidateOffer(offer.id);
    await waitFor(() => expect(screen.queryByTestId('island-offer-refine-bar')).not.toBeInTheDocument());
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
  });

  test('收起抽屉会清空微调引用，且不会发送任何消息', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const offer = fake.seedOffer({
      taskId: null,
      title: '收起提醒',
      reason: '仍需决定',
      preview: '拟一句话',
      actions: [{ id: 'ask', label: '问一句', kind: 'dispatch_home', prompt: '拟一句话' }],
    });
    await mountCompanion(fake);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '微调后再做' }));
    expect(await screen.findByTestId('island-offer-refine-bar')).toBeInTheDocument();

    await fake.setCompanionSurface({ action: 'collapse' });
    await waitFor(() => expect(screen.queryByTestId('island-offer-refine-bar')).not.toBeInTheDocument());
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(fake.proactivitySnapshot.activeOffers.some(item => item.id === offer.id)).toBe(true);
  });
});

test('外部审批打开主会话，不传内部任务 ID，抽屉保留交办限制', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  const state = structuredClone(useAppStore.getState().companionState!);
  state.projection.groupedQueue.approvals = [{ kind: 'approval', title: 'Codex · 检查', taskId: 'session',
    external: 'approval', interventionKey: 'key', summary: 'ls' }];
  state.projection.externalReceipts = [{ executor: 'Codex', projectPath: '/shop', userRawText: '别改 API',
    externalSessionId: 'session', dispatchId: 'dispatch', receiptState: 'running', deliveryMode: 'started' }];
  act(() => useAppStore.setState({ companionState: state }));
  expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
  expect(screen.queryByRole('button', { name: /语音输入|添加文件|语音播报|停止播报/ })).toBeNull();
  expect(screen.getByRole('button', { name: '在工作台展开' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '待确认 1' }));
  expect(screen.getByRole('button', { name: '在工作台展开' })).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: 'Codex · 检查：在工作台打开' }));
  expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', resetTask: true }]);
  await userEvent.click(screen.getByRole('button', { name: '待确认 1' }));
  expect(screen.queryByText(/Codex.*shop/)).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '查看详情' }));
  expect(screen.getByText(/Codex.*shop/)).toBeVisible();
  expect(screen.getByText('别改 API')).toBeVisible();
  act(() => useAppStore.setState({ companionState: { ...state, projection: {
    ...state.projection, externalReceipts: [{ ...state.projection.externalReceipts![0]!, sessionNumber: 1 }],
  } } }));
  expect(screen.getByText('Codex · /shop')).toBeVisible();
});

test('同一会话的初始、追加和排队回执共用一项，失联与未确认不冒充执行成功', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  const state = structuredClone(useAppStore.getState().companionState!);
  const item = { executor: 'Codex' as const, projectPath: '/projects/shop', externalSessionId: 's',
    dispatchId: '1', receiptState: 'running' as const, deliveryMode: 'started' as const, userRawText: '修复登录' };
  state.projection.externalReceipts = [item, { ...item, dispatchId: '2', deliveryMode: 'appended_current_turn', userRawText: '保留接口' },
    { ...item, dispatchId: '3', deliveryMode: 'queued_next_turn', receiptState: 'queued', userRawText: '下轮再调整' }];
  act(() => useAppStore.setState({ companionState: state }));
  expect(screen.getAllByTestId('island-current-task')).toHaveLength(1);
  expect(screen.queryByTestId('island-side-task')).toBeNull();
  expect(screen.queryByText(/projects/)).toBeNull();
  expect(screen.getByText(/已排入下一轮/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '查看详情' }));
  expect(screen.getAllByText(/Codex.*projects/)).toHaveLength(1);
  const group = screen.getByText('修复登录').closest('section')!;
  expect(within(group).queryByText('保留接口')).toBeNull();
  expect(within(group).getByText('本轮已收到')).toBeVisible();
  expect(within(group).getByText('下轮再调整')).toBeVisible();
  expect(within(group).getByText(/已排入下一轮/)).toBeVisible();
  await userEvent.click(within(group).getByRole('button', { name: /1 条补充/ }));
  expect(group).toHaveTextContent(/保留接口.*本轮已收到.*下轮再调整.*已排入下一轮/);
  act(() => useAppStore.setState({ companionState: { ...state, projection: { ...state.projection, externalReceipts: [
    item, { ...item, externalSessionId: 'other', dispatchId: '5', userRawText: '检查菜单' },
  ] } } }));
  await userEvent.click(screen.getByRole('button', { name: '返回摘要' }));
  expect(screen.getByTestId('island-current-task')).toHaveTextContent('修复登录');
  expect(screen.getByTestId('island-side-task')).toHaveTextContent('检查菜单');
  expect(screen.queryByText(/Codex [12]|projects/)).toBeNull();
  act(() => useAppStore.setState({ companionState: { ...state, projection: { ...state.projection, externalReceipts: [
    { ...item, receiptState: 'failed', executionFailure: 'interrupted' },
  ] } } }));
  expect(screen.getByText('执行已中断')).toBeVisible();
  expect(screen.queryByRole('button', { name: '重新投递' })).toBeNull();
  act(() => useAppStore.setState({ companionState: { ...state, projection: { ...state.projection, externalReceipts: [
    { ...item, unreachable: true }, { ...item, dispatchId: '4', receiptState: 'unknown', userRawText: '不要重试' },
  ] } } }));
  expect(screen.getByText(/连接已断开.*进度未确认/)).toBeVisible();
  expect(screen.queryByText('已开工')).toBeNull();
  expect(screen.getByText(/不会自动重发/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '查看详情' }));
  expect(screen.getAllByRole('button', { name: '重新投递' })).toHaveLength(1);
});

test('多条本轮补充合并时，异常回执与重投对象始终可辨认', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  const state = structuredClone(useAppStore.getState().companionState!);
  const base = { executor: 'Codex' as const, projectPath: '/shop', externalSessionId: 's',
    receiptState: 'running' as const, deliveryMode: 'appended_current_turn' as const };
  state.projection.externalReceipts = [
    { ...base, dispatchId: '1', deliveryMode: 'started', userRawText: '检查页面' },
    { ...base, dispatchId: '2', userRawText: '保留配色' },
    { ...base, dispatchId: '3', userRawText: '本地验证' },
    { ...base, dispatchId: '4', userRawText: '断开时的要求', unreachable: true },
    { ...base, dispatchId: '5', userRawText: '不要改后端', receiptState: 'unknown' },
  ];
  act(() => useAppStore.setState({ companionState: state }));
  expect(screen.getByText(/不会自动重发/)).toBeVisible();
  expect(screen.getByText(/连接已断开/)).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '查看详情' }));
  const toggle = screen.getByRole('button', { name: /2 条补充/ });
  expect(screen.queryByText('本地验证')).toBeNull();
  expect(screen.getByText('断开时的要求')).toBeVisible();
  expect(screen.getByText(/连接已断开/)).toBeVisible();
  expect(screen.getByText('不要改后端')).toBeVisible();
  await userEvent.click(screen.getByRole('button', { name: '重新投递' }));
  await userEvent.click(toggle);
  expect(screen.getByText('本地验证')).toBeVisible();
  expect(screen.getByText('保留配色')).toBeVisible();
  expect(screen.getByText(/可能重复执行/)).toBeVisible();
  await userEvent.click(toggle);
  expect(screen.queryByText('本地验证')).toBeNull();
  expect(screen.getByText(/可能重复执行/)).toBeVisible();
  expect(fake.recordCalls('externalSessionsRetry')).toHaveLength(0);
});

test('从任务抽屉重看最近已读简报，可直接打开原会话，不重复标已读或跳到工作台', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  const state = structuredClone(useAppStore.getState().companionState!);
  const card = { kind: 'delivery' as const, taskId: 'd1', title: 'Codex · 登录', status: 'succeeded' as const,
    summary: '仍有未核实项', reviewRequired: false, external: { externalSessionId: 's1', turnId: 't1', canOpenNative: true,
      verification: { reportedItems: ['已经修复'], verifiedItems: ['通过测试'], unverifiedGaps: ['移动端验证记录'],
        pendingNextTurnSupplements: [], needsUserDecision: [], requirements: ['修复'], read: true,
        wickTokens: 0 as const, externalTokens: null, followupId: null } } };
  state.projection.recentExternalDelivery = card;
  act(() => useAppStore.setState({ companionState: state }));
  expect(screen.getByTestId('island-current-task')).toHaveTextContent(/手机端.*待验证/);
  expect(screen.queryByRole('button', { name: '打开原会话' })).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: '查看详情' }));
  expect(screen.getByText(/未核实.*移动端/)).toBeVisible();
  expect(screen.queryByRole('button', { name: '已读' })).toBeNull();
  const open = vi.spyOn(fake, 'externalSessionsOpenNative').mockResolvedValue({ target: 'terminal' });
  await userEvent.click(screen.getByRole('button', { name: '打开原会话' }));
  expect(open).toHaveBeenCalledWith({ externalSessionId: 's1' });
  expect(fake.recordCalls('externalSessionsAck')).toHaveLength(0);
  expect(fake.recordCalls('openMainWindow')).toHaveLength(0);
});

test('A 草稿切入简报，查看 B 并继续追问时不能夹带 A 的文字、图片或文件，切回仍可继续', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  const a = fake.seedTask({ title: '私有项目' });
  const b = fake.seedTask({ title: '公开周报', status: 'succeeded' });
  await mountCompanion(fake);
  const input = () => screen.getByTestId('companion-command-input');
  const select = async (name: string) => {
    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name }));
  };
  await select('追问：私有项目');
  await userEvent.type(input(), '仅给项目 A');
  fireEvent.paste(input(), { clipboardData: fileTransfer([imageFile('私有图片.png')]) });
  await screen.findByRole('button', { name: '预览图片 私有图片.png' });
  fireEvent.drop(input(), { dataTransfer: fileTransfer([
    Object.assign(new File(['仅给项目 A'], '保密.txt', { type: 'text/plain' }), { path: '/tmp/保密.txt' }),
  ]) });
  await screen.findByRole('button', { name: '移除文件 保密.txt' });
  await act(async () => {
    fake.companionState.unreadTaskIds = [b.id];
    await fake.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true });
  });
  await userEvent.click(await screen.findByRole('button', { name: '待看 1' }));
  await userEvent.click(await screen.findByRole('button', { name: '查看结果 · 公开周报' }));
  await userEvent.click(await screen.findByRole('button', { name: '继续追问' }));
  expect(await screen.findByLabelText('继续追问：公开周报')).toHaveValue('');
  expect(screen.queryByRole('button', { name: /私有图片|保密.txt/ })).toBeNull();
  await userEvent.type(input(), '仅给周报');
  await select('追问：私有项目');
  expect(input()).toHaveValue('仅给项目 A');
  expect(screen.getByRole('button', { name: '预览图片 私有图片.png' })).toBeVisible();
  expect(screen.getByRole('button', { name: '移除文件 保密.txt' })).toBeVisible();
  await select('追问：公开周报');
  expect(input()).toHaveValue('仅给周报');
  await userEvent.click(screen.getByRole('button', { name: '发送' }));
  await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
  const sent = fake.recordCalls('sendTaskMessage')[0]![0] as { taskId: string; text: string; stagedImageIds?: string[]; stagedFileContextIds?: string[] };
  expect(sent).toMatchObject({ taskId: b.id, text: '仅给周报' });
  expect(sent.stagedImageIds ?? []).toHaveLength(0);
  expect(sent.stagedFileContextIds ?? []).toHaveLength(0);
  await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'chat', taskId: a.id }); });
  expect(await screen.findByLabelText('继续追问：私有项目')).toHaveValue('仅给项目 A');
});

test('双侧卡片只显示当前任务和相邻任务，能直接搜索跳转，输入时方向键不切卡', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  for (let n = 1; n <= 12; n++) fake.seedTask({
    title: '周报 ' + n, status: 'succeeded', action: '本周变化已经整理。\n- `npm test`\n- /Users/private/project',
  });
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 12' }));
  const front = () => screen.getByTestId('island-current-task');
  const sides = () => screen.getAllByTestId('island-side-task');
  const title = () => screen.getByRole('combobox', { name: '发送目标' });
  const input = () => screen.getByTestId('companion-command-input');
  expect(sides()).toHaveLength(2);
  expect(front()).toHaveTextContent('本周变化已经整理。');
  expect(front()).not.toHaveTextContent(/npm test|private|\x60/);
  expect(screen.queryByText(/展开历史/)).toBeNull();
  const first = title().textContent;
  const next = sides()[1]!;
  expect(next).toHaveAttribute('data-island-hit', 'true');
  await userEvent.type(input(), '草稿甲{ArrowRight}');
  expect(title()).toHaveTextContent(first!);
  await userEvent.click(next);
  expect(title()).not.toHaveTextContent(new RegExp('^' + first + '$'));
  expect(input()).toHaveValue('');
  await userEvent.type(input(), '草稿乙');
  fireEvent.wheel(sides()[0]!, { deltaY: -80 });
  expect(input()).toHaveValue('草稿甲');
  await userEvent.click(title());
  const finder = screen.getByRole('searchbox', { name: '搜索任务' });
  expect(finder).toHaveFocus();
  expect(screen.queryByTestId('island-side-task')).toBeNull();
  await userEvent.type(finder, '周报 11');
  expect(screen.getAllByRole('option')).toHaveLength(1);
  fireEvent.keyDown(finder, { key: 'Enter', isComposing: true });
  expect(finder).toBeVisible();
  await userEvent.keyboard('{Enter}');
  expect(title()).toHaveTextContent('周报 11');
  expect(screen.getByLabelText('继续追问：周报 11')).toBeVisible();
  await userEvent.click(title());
  await userEvent.keyboard('{Escape}');
  expect(title()).toHaveFocus();
  expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
});

test('一张卡没有侧卡，两张卡不复制邻居，后台状态刷新不改当前追问对象', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  const a = fake.seedTask({ title: '面试提纲', status: 'running' });
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 1' }));
  expect(screen.queryByTestId('island-side-task')).toBeNull();
  await userEvent.type(screen.getByLabelText('继续追问：面试提纲'), '问系统设计');
  const b = fake.seedTask({ title: '订单并发', status: 'running' });
  await act(async () => { await useAppStore.getState().refreshWorkspace(); });
  expect(screen.getByTestId('island-side-task')).toHaveTextContent(b.title);
  expect(screen.getByLabelText('继续追问：面试提纲')).toHaveValue('问系统设计');
  await userEvent.click(screen.getByTestId('island-side-task'));
  expect(screen.getByTestId('island-side-task')).toHaveTextContent(a.title);
  expect(screen.getByLabelText('继续追问：订单并发')).toHaveValue('');
  await userEvent.keyboard('{ArrowLeft}');
  expect(screen.getByLabelText('继续追问：面试提纲')).toHaveValue('问系统设计');
});

test('移动端建议只投给当前 Codex，既不消耗草稿也不把回执当成验证结果', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  const send = vi.fn().mockResolvedValue({ receiptState: 'queued', deliveryMode: 'queued_next_turn' });
  Object.assign(fake, { externalSessionsContinue: send });
  await mountCompanion(fake);
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  const state = structuredClone(useAppStore.getState().companionState!);
  state.projection.recentExternalDelivery = {
    kind: 'delivery', taskId: 'dispatch', title: 'Codex · 修复登录按钮', status: 'succeeded',
    summary: '还有未核实项', reviewRequired: false, external: { externalSessionId: 'login', turnId: 't1', canVerifyMobile: true,
      verification: { reportedItems: ['**已经修复。**\n- 移动端通过\n- `npm test`'], verifiedItems: [
        '命令记录（协议）· /bin/zsh -lc echo · 退出码 0', '测试通过（协议）· npm test · 退出码 0',
      ], unverifiedGaps: ['移动端验证记录'], needsUserDecision: ['是否需要进一步验证'], pendingNextTurnSupplements: [],
      requirements: ['登录'], read: true, wickTokens: 0, externalTokens: null, followupId: null } },
  };
  const old = structuredClone(state.projection.recentExternalDelivery);
  old.taskId = 'older';
  old.external!.turnId = 'earlier';
  old.external!.canVerifyMobile = false;
  old.external!.verification.read = false;
  old.external!.verification.reportedItems = ['旧轮次报告'];
  state.projection.groupedQueue.deliveries = [old];
  act(() => useAppStore.setState({ companionState: state }));
  const front = screen.getByTestId('island-current-task');
  expect(front).not.toHaveTextContent('旧轮次报告');
  expect(screen.getByRole('button', { name: '待看 1' })).toBeVisible();
  expect(front).not.toHaveTextContent(/命令记录|zsh|npm test|移动端通过|\*\*/);
  expect(front).toHaveTextContent(/手机端.*待验证/);
  const input = screen.getByTestId('companion-command-input');
  await userEvent.type(input, '保留我的草稿');
  await userEvent.dblClick(within(front).getByRole('button', { name: '也测下手机端' }));
  expect(send).toHaveBeenCalledExactlyOnceWith({ externalSessionId: 'login', sourceDispatchId: 'dispatch', action: 'verify_mobile' });
  expect(input).toHaveValue('保留我的草稿');
  expect(screen.getByText(/已排入下一轮/)).toBeVisible();
  expect(front).not.toHaveTextContent(/手机端已通过/);
  expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
});

test('从折叠态点开任务，首张卡与输入框同时绑定当前任务，返回 Home 恢复原稿', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  const task = fake.seedTask({ title: '核对页面', status: 'running' });
  await mountCompanion(fake);
  await userEvent.type(screen.getByTestId('companion-command-input'), '只给 Wick 的草稿');
  await userEvent.keyboard('{Escape}');
  await act(async () => { await fake.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true }); });
  expect(screen.getByTestId('island-current-task')).toHaveTextContent(task.title);
  expect(screen.getByLabelText('继续追问：核对页面')).toHaveValue('');
  await userEvent.click(screen.getByRole('button', { name: '对话' }));
  expect(screen.getByLabelText('告诉 Wick 你想做什么')).toHaveValue('只给 Wick 的草稿');
});

test('同名 Codex 卡片按项目区分，换卡后补充只送给所选会话，不显示路径和原始命令', async () => {
  const fake = new FakeWickBridge();
  configure(fake);
  const send = vi.fn().mockResolvedValue({ receiptState: 'running', deliveryMode: 'appended_current_turn' });
  Object.assign(fake, { externalSessionsContinue: send });
  await mountCompanion(fake);
  const state = structuredClone(useAppStore.getState().companionState!);
  state.projection.externalReceipts = ['shop', 'docs'].map(key => ({
    executor: 'Codex', title: '核对部署', externalSessionId: key, projectPath: '/private/' + key,
    dispatchId: key + '-current', userRawText: 'npm test', receiptState: 'running', deliveryMode: 'started',
  }));
  await userEvent.click(screen.getByRole('button', { name: '任务 0' }));
  act(() => useAppStore.setState({ companionState: { ...state, drawerOpen: true, drawerTab: 'tasks', surface: 'input' } }));
  expect(screen.getByTestId('island-current-task')).toHaveTextContent(/核对部署.*shop/);
  await userEvent.click(screen.getByRole('button', { name: /核对部署.*docs/ }));
  expect(screen.getByTestId('island-current-task')).toHaveTextContent(/核对部署.*docs/);
  expect(document.body).not.toHaveTextContent(/private|npm test/);
  await userEvent.type(screen.getByTestId('companion-command-input'), '只读核对{Enter}');
  expect(send).toHaveBeenCalledWith({ externalSessionId: 'docs', sourceDispatchId: 'docs-current', action: 'message', text: '只读核对' });
});
