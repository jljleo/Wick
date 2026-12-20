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
  test('顶部计数排除 Home 与归档任务，切换同步权威状态并保留刘海安全距', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const home = fake.seedTask({ title: '常驻对话' });
    fake.seedTask({ title: '执行任务', status: 'running', action: '读取页面' });
    fake.seedTask({ title: '第二个任务', status: 'paused' });
    fake.seedTask({ title: '归档任务', archivedAt: new Date().toISOString() });
    fake.companionState.homeTaskId = home.id;
    await mountCompanion(fake);

    const tasksTab = screen.getByRole('button', { name: '任务 2' });
    expect(tasksTab).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('island-shell').getAttribute('style')).toContain('var(--island-safe-top)');

    await userEvent.click(tasksTab);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'tasks', focus: true }]);
    expect(tasksTab).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('常驻对话')).not.toBeInTheDocument();
    expect(screen.queryByText('归档任务')).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '对话' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'open_drawer', tab: 'chat', focus: true }]);
    expect(screen.getAllByText('Home 专属对话')).toHaveLength(1);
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

    expect(within(taskCard('暂停对象')).getByText('读取页面')).toBeInTheDocument();
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(fake.recordCalls('pauseTask').at(-1)).toEqual([{ taskId: first.id }]));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());

    await userEvent.click(within(taskCard('取消对象')).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(fake.recordCalls('cancelTask').at(-1)).toEqual([{ taskId: second.id }]));
    await waitFor(() => expect(within(taskCard('取消对象')).getByText('已停止')).toBeInTheDocument());

    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: first.id }]));

    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '追问' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'chat', taskId: first.id, focus: true },
    ]));
    expect(screen.getByLabelText('继续追问：暂停对象')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '任务 2' }));
    await userEvent.click(within(taskCard('取消对象')).getByRole('button', { name: '预览' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_preview', taskId: second.id, focus: true },
    ]));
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

  test('新建独立任务经 createTask 后发送且不进入 Home', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '新建独立任务' }));
    await userEvent.type(screen.getByTestId('companion-command-input'), '独立工作');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
    expect(fake.recordCalls('createTask')[0]?.[0]).toMatchObject({ title: '独立工作' });
    const task = fake.workspace.tasks.find(item => item.title === '独立工作');
    if (!task) throw new Error('独立任务未创建');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({
      taskId: task.id,
      text: '独立工作',
    }));
    expect(fake.recordCalls('setAppPreferences')).toHaveLength(0);
  });

  test('新建独立任务展开到工作台时交接意图仍是新任务，不落入 Home', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '新建独立任务' }));
    await userEvent.type(screen.getByTestId('companion-command-input'), '岛上的新任务');
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));

    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    const input = fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput;
    expect(input.taskId).toBeUndefined();
    expect(input.handoff).toMatchObject({ text: '岛上的新任务', taskId: null, newTask: true });
    expect(input.handoff?.handoffId).toEqual(expect.any(String));

    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: handoffId(fake), ok: true }); });
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue(''));
  });

  test('新建独立任务空草稿展开到工作台时明确要求新任务输入框', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '新建独立任务' }));
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));

    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    const input = fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput;
    expect(input.handoff).toEqual({ text: '', taskId: null, newTask: true });
  });

  test('新建独立任务下语音输入以 new_task 为目标回填草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('combobox', { name: '发送目标' }));
    await userEvent.click(await screen.findByRole('option', { name: '新建独立任务' }));
    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([
      { target: { kind: 'new_task' }, triggerMode: 'hands_free' },
    ]);

    // 采集结束后临时语音表面收回，转写草稿到达后重新打开抽屉。
    await act(async () => { await fake.cancelVoiceCapture(); });
    await userEvent.click(screen.getByRole('button', { name: 'Wick 灵动岛' }));
    await act(async () => {
      fake.emitVoiceDraft({ draftId: crypto.randomUUID(), text: '语音新任务', target: { kind: 'new_task' }, reason: 'review' });
    });
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue('语音新任务'));
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('新建独立任务');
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

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
    const sent = fake.recordCalls('sendTaskMessage')[0]?.[0] as { taskId: string; requestId: string };
    expect(sent.taskId).toBe(idle.id);
    expect(sent.requestId).not.toBe('voice-request-paused');
  });

  test('仅图片发送会通过 Home 携带暂存图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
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
    expect(fake.recordCalls('createTask')).toHaveLength(0);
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

  test('换行、六张图、窗口列表、模型选择器与图片预览全程不改变 OS 窗口', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.screenWindows = [{ id: 'window-1', name: '窗口一', thumbnailDataUrl: 'data:image/png;base64,AA==' }];
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '第一行{Shift>}{Enter}{/Shift}第二行');
    expect(input).toHaveValue('第一行\n第二行');

    fireEvent.paste(input, {
      clipboardData: fileTransfer(Array.from({ length: 6 }, (_, index) => imageFile(`固定 ${index + 1}.png`))),
    });
    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(6));

    await userEvent.click(screen.getByRole('button', { name: '选择特定窗口' }));
    await screen.findByRole('listbox', { name: '选择窗口' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '选择窗口' })).not.toBeInTheDocument());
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
    fake.browserTree.browsers = [{
      browserId: 'chrome-1', browserName: 'Chrome', connectedAt: 1,
      tabs: [{ tabId: 8, windowId: 1, title: '示例页', url: 'https://example.com/', active: true, pinned: false, debuggerAttached: false }],
    }];
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '选择浏览器标签页' }));
    await userEvent.click(screen.getByRole('option', { name: /Chrome · 示例页/ }));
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
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]);
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('Home 专属对话');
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
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('追问：任务 B');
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

  test('内层弹层优先消费 Esc，空草稿下一次 Esc 收拢抽屉', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.screenWindows = [{ id: 'window-1', name: '窗口一', thumbnailDataUrl: 'data:image/png;base64,AA==' }];
    await mountCompanion(fake);

    await userEvent.click(screen.getByRole('button', { name: '选择特定窗口' }));
    await screen.findByRole('listbox', { name: '选择窗口' });
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '选择窗口' })).not.toBeInTheDocument());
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

    const tasksTab = await screen.findByRole('button', { name: '任务 2' });
    expect(tasksTab).toHaveAttribute('aria-pressed', 'true');
    const queue = screen.getByTestId('island-grouped-queue');
    expect(within(queue).getByRole('group', { name: '审批' })).toHaveTextContent('审批事项');
    expect(within(queue).getByRole('group', { name: '交付' })).toHaveTextContent('交付事项');
    const offersGroup = within(queue).getByRole('group', { name: '请缨' });
    expect(offersGroup).toHaveTextContent('独立请缨');
    expect(offersGroup).not.toHaveTextContent('合并请缨');
    const taskList = screen.getByLabelText('工作任务');
    expect(queue.compareDocumentPosition(taskList) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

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
    expect(screen.getByRole('button', { name: '对话' })).toHaveAttribute('aria-pressed', 'true');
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
  await userEvent.click(screen.getByRole('button', { name: 'Codex · 检查：在工作台打开' }));
  expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', resetTask: true }]);
  expect(screen.getByText(/Codex.*shop/)).toBeVisible();
  expect(screen.getByText('别改 API')).toBeVisible();
});
