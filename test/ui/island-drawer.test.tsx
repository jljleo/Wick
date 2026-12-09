import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import type { OpenMainWindowInput } from '../../src/electron/contract.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

const HOME_TITLE = 'WALLA · 专属对话';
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

function configure(fake: FakeGoalLeadBridge, supportsImage = true) {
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

async function mountCompanion(fake: FakeGoalLeadBridge) {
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

function handoffId(fake: FakeGoalLeadBridge, index = -1): string {
  const input = fake.recordCalls('openMainWindow').at(index)?.[0] as OpenMainWindowInput | undefined;
  const id = input?.handoff?.handoffId;
  if (!id) throw new Error('未找到 handoffId');
  return id;
}

describe('WALLA island drawer', () => {
  test('顶部计数排除 Home 与归档任务，切换同步权威状态并保留刘海安全距', async () => {
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('WALLA 灵动岛抽屉');
    await userEvent.hover(drawer);
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());

    fireEvent.focusOut(drawer);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByLabelText('WALLA 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
  });

  test('任务控件卸载后移出鼠标，抽屉不会误收起', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('WALLA 灵动岛抽屉');
    await userEvent.hover(drawer);
    await userEvent.click(within(taskCard('暂停对象')).getByRole('button', { name: '暂停' }));
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());
    expect(drawer).toContainElement(document.activeElement as HTMLElement);

    await userEvent.unhover(drawer);
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(screen.getByLabelText('WALLA 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
  });

  test('慢刷新期间暂停控件卸载也不会收起抽屉', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    fake.seedTask({ title: '暂停对象', status: 'running', action: '读取页面' });
    await mountCompanion(fake);
    await userEvent.click(screen.getByRole('button', { name: '任务 1' }));

    const drawer = screen.getByLabelText('WALLA 灵动岛抽屉');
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
    expect(screen.getByLabelText('WALLA 灵动岛抽屉')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface').at(-1)).not.toEqual([{ action: 'collapse' }]);
    release();
    await waitFor(() => expect(within(taskCard('暂停对象')).getByText('已暂停')).toBeInTheDocument());
  });

  test('Home 首条消息懒创建专属对话并持久化 homeTaskId', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);

    await userEvent.type(screen.getByTestId('companion-command-input'), '你好 WALLA');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
    const created = fake.recordCalls('createTask')[0]?.[0] as { title: string; operationId: string };
    const home = fake.workspace.tasks.find(task => task.title === HOME_TITLE);
    expect(created.title).toBe(HOME_TITLE);
    expect(created.operationId).toMatch(/^[\da-f-]{36}$/);
    if (!home) throw new Error('Home 任务未创建');
    await waitFor(() => expect(fake.recordCalls('setAppPreferences').at(-1)).toEqual([{ homeTaskId: home.id }]));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({
      taskId: home.id,
      text: '你好 WALLA',
    }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]);
  });

  test('暂停中的 Home 仍走消息发送而不是介入指定任务', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    const home = fake.seedTask({ title: 'Home', status: 'paused', paused: true });
    fake.companionState.homeTaskId = home.id;
    await mountCompanion(fake);

    await userEvent.type(screen.getByTestId('companion-command-input'), '继续 Home{Enter}');
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({ taskId: home.id, text: '继续 Home' });
    expect(fake.recordCalls('interveneTask')).toHaveLength(0);
  });

  test('指定暂停任务默认进入追问并使用 interveneTask', async () => {
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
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

  test('仅图片发送会懒创建 Home 并携带暂存图片', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('仅图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 仅图片.png' });

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('createTask')).toHaveLength(1));
    expect(fake.recordCalls('createTask')[0]?.[0]).toMatchObject({ title: HOME_TITLE });
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({
      text: '',
      stagedImageIds: [expect.any(String)],
    }));
    expect(fake.recordCalls('setAppPreferences')).toHaveLength(1);
  });

  test('非视觉模型发送前阻断并保留暂存图，可跳转模型设置', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake, false);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    fireEvent.paste(input, { clipboardData: fileTransfer([imageFile('视觉输入.png')]) });
    await screen.findByRole('button', { name: '预览图片 视觉输入.png' });
    expect(screen.getByText('当前模型不支持图片输入。')).toBeInTheDocument();
    await userEvent.type(input, '请分析');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('当前模型不支持图片输入');
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    expect(screen.getByRole('button', { name: '预览图片 视觉输入.png' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '切换支持视觉的模型' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([
      { view: 'settings', settingsSection: 'model-usage' },
    ]);
  });

  test('语音槽位启动捕获并保留草稿', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '保留草稿');

    await userEvent.click(screen.getByRole('button', { name: '语音输入' }));
    expect(fake.recordCalls('startVoiceCapture').at(-1)).toEqual([{ target: { kind: 'home' }, triggerMode: 'hands_free' }]);
    expect(fake.companionState.surface).toBe('voice_listening');

    await act(async () => { await fake.cancelVoiceCapture(); });
    await waitFor(() => expect(screen.getByTestId('companion-command-input')).toHaveValue('保留草稿'));
  });

  test('非图片投喂提示显示在抽屉中且可关闭', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    fake.companionState.surface = 'drop_zone';
    await mountCompanion(fake);

    fireEvent.drop(screen.getByTestId('island-drop-zone'), {
      dataTransfer: fileTransfer([new File(['说明'], '说明.txt', { type: 'text/plain' })]),
    });
    expect(await screen.findByText(/未投喂非图片文件：说明\.txt/)).toBeInTheDocument();
    expect(fake.recordCalls('stageImageAttachment')).toHaveLength(0);
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      { action: 'open_drawer', tab: 'chat', focus: true },
    ]);

    await userEvent.click(screen.getByRole('button', { name: '关闭投喂提示' }));
    expect(screen.queryByText(/未投喂非图片文件/)).not.toBeInTheDocument();
  });

  test('换行、六张图、窗口列表、模型选择器与图片预览全程不改变 OS 窗口', async () => {
    const fake = new FakeGoalLeadBridge();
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
    await waitFor(() => expect(fake.recordCalls('selectModel')).toHaveLength(1));

    await userEvent.click(screen.getByRole('button', { name: '预览图片 固定 1.png' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('固定 1.png');
    await userEvent.click(screen.getByRole('button', { name: '关闭图片预览' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: '预览图片 固定 1.png' })).toBeInTheDocument();
  });

  test('交接失败保留全部 Context，匹配的成功 ACK 才精确清理', async () => {
    const fake = new FakeGoalLeadBridge();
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
    await userEvent.click(screen.getByRole('button', { name: '添加上下文' }));
    await userEvent.click(screen.getByRole('combobox', { name: '网页标签' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Chrome · 现有网页' }));

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    expect((fake.recordCalls('openMainWindow')[0]?.[0] as OpenMainWindowInput).handoff).toMatchObject({
      text: '交接草稿',
      taskId: task.id,
      target: { browserId: 'browser', tabId: 7 },
      stagedImageIds: [expect.any(String)],
    });
    const first = handoffId(fake);
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: first, ok: false }); });
    expect(await screen.findByRole('alert')).toHaveTextContent('交接未完成，草稿已保留，请重试。');
    expect(input).toHaveValue('交接草稿');
    expect(screen.getByRole('button', { name: '预览图片 交接图片.png' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: '网页标签' })).toHaveTextContent('Chrome · 现有网页');

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(2));
    const second = handoffId(fake);
    expect(second).not.toBe(first);
    await act(async () => { await fake.acknowledgeCompanionHandoff({ handoffId: second, ok: true }); });
    await waitFor(() => expect(input).toHaveValue(''));
    expect(screen.queryByRole('button', { name: '预览图片 交接图片.png' })).not.toBeInTheDocument();
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]);
    expect(screen.getByRole('combobox', { name: '网页标签' })).toHaveTextContent('不附加网页');
    expect(screen.getByRole('combobox', { name: '发送目标' })).toHaveTextContent('Home 专属对话');
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]);
  });

  test('交接 10 秒超时保留草稿，迟到 ACK 不得清理新交接', async () => {
    const fake = new FakeGoalLeadBridge();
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

  test('切换发送目标后，旧交接的成功 ACK 不重置新目标或新草稿', async () => {
    const fake = new FakeGoalLeadBridge();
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

  test('IME 组合态忽略 Enter/Esc，脏草稿首次 Esc 提示、再次 Esc 收起', async () => {
    const fake = new FakeGoalLeadBridge();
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
    expect(screen.getByText('再按一次 Esc 收起（草稿已保留）')).toBeInTheDocument();
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    expect(input).toHaveValue('组合输入');
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]);
    const dirtyCalls = fake.recordCalls('setCompanionDraftDirty').map(call => call[0]);
    expect(dirtyCalls).toContainEqual({ dirty: true });
    // S07-2：抽屉随收起卸载，必须把宿主的草稿保护归还，否则写穿透会被永久拒绝。
    expect(dirtyCalls.at(-1)).toEqual({ dirty: false });
  });

  test('内层弹层优先消费 Esc，空草稿下一次 Esc 收拢抽屉', async () => {
    const fake = new FakeGoalLeadBridge();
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

  test('空草稿失焦收起抽屉', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    act(() => { input.focus(); input.blur(); });
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('脏草稿失焦保留抽屉', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);
    const input = screen.getByTestId('companion-command-input');
    await userEvent.type(input, '失焦也保留');
    act(() => { input.blur(); });
    await new Promise(resolve => setTimeout(resolve, 180));
    expect(input).toHaveValue('失焦也保留');
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
  });
});
