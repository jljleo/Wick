import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  unsubscribe?.();
  uninstall?.();
  unsubscribe = undefined;
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

function configure(fake: FakeWickBridge) {
  fake.setAgentState({
    available: true,
    settings: {
      version: 3,
      agent: { provider: 'fixture', model: 'vision-model', thinkingLevel: 'medium' },
      timeoutMinutes: 5,
      maxTurns: 16,
    },
    catalog: [{
      id: 'fixture', name: '测试供应商', configured: true, authTypes: ['api_key'],
      models: [{ id: 'vision-model', name: '视觉模型', thinkingLevels: ['medium'], supportsImage: true }],
    }],
  });
}

function pathFile(name: string, path: string, type = ''): File {
  return Object.assign(new File([name], name, { type }), { path });
}

function imageFile(name: string): File {
  return pathFile(name, `/tmp/${name}`, 'image/png');
}

function fileTransfer(files: File[]): DataTransfer {
  return {
    files,
    items: files.map(file => ({ kind: 'file', getAsFile: () => file })),
    types: ['Files'],
  } as unknown as DataTransfer;
}

async function mountWorkbench(fake: FakeWickBridge, taskId: string | null) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<WorkbenchView selectedTaskId={taskId} onSelectTask={() => {}} onOpenSettings={vi.fn()} />);
}

async function mountCompanion(fake: FakeWickBridge) {
  fake.companionState.surface = 'input';
  fake.companionState.drawerOpen = true;
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<CompanionRoot />);
}

describe('Wick read-only local file Context', () => {
  test.each(['主聊', '已有任务', '灵动岛'])('%s 图片还在处理时保留文字，按回车不能提前发出', async kind => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = kind === '已有任务' ? fake.seedTask({ title: '核对图片' }) : null;
    let release!: () => void;
    const pending = new Promise<void>(resolve => { release = resolve; });
    const pick = fake.pickLocalFiles.bind(fake);
    fake.pickedImageLabels = ['慢图.png'];
    vi.spyOn(fake, 'pickLocalFiles').mockImplementation(async input => { await pending; return pick(input); });
    if (kind === '灵动岛') await mountCompanion(fake);
    else await mountWorkbench(fake, task?.id ?? null);
    const input = await screen.findByLabelText(kind === '灵动岛' ? '告诉 Wick 你想做什么' : task ? '任务消息' : 'Wick 消息');
    await userEvent.type(input, '看看这个');
    await userEvent.click(screen.getByRole('button', { name: '添加文件' }));
    await userEvent.keyboard('{Enter}');
    const send = task ? 'sendTaskMessage' : 'sendHomeMessage';
    expect(fake.recordCalls(send)).toHaveLength(0);
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(input).toHaveValue('看看这个');
    fireEvent.drop(input, { dataTransfer: fileTransfer([pathFile('说明.md', '/tmp/说明.md')]) });
    expect(await screen.findByRole('button', { name: '移除文件 说明.md' })).toBeVisible();
    expect(screen.getByText('MD')).toBeVisible();
    await userEvent.keyboard('{Enter}');
    expect(fake.recordCalls(send)).toHaveLength(0);
    expect(screen.getByRole('button', { name: '发送' })).toBeDisabled();
    expect(input).toHaveValue('看看这个');
    await act(async () => { release(); });
    expect(await screen.findByRole('button', { name: '预览图片 慢图.png' })).toBeVisible();
    expect(fake.recordCalls(send)).toHaveLength(0);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(fake.recordCalls(send)).toHaveLength(1));
    expect(fake.recordCalls(send)[0]?.[0]).toMatchObject({
      text: '看看这个', stagedImageIds: [expect.any(String)], stagedFileContextIds: [expect.any(String)],
    });
  });

  test('提取粘贴图片期间不能发送，下一批先完成也要等，清空后不把迟到的图片带回草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const input = await screen.findByLabelText('Wick 消息');
    await userEvent.type(input, '比较图片');
    const delayed = pathFile('慢图.png', '', 'image/png');
    let release!: (buffer: ArrayBuffer) => void;
    const wait = new Promise<ArrayBuffer>(resolve => { release = resolve; });
    Object.defineProperty(delayed, 'arrayBuffer', { value: () => wait });
    fireEvent.paste(input, { clipboardData: fileTransfer([delayed]) });
    const send = screen.getByRole('button', { name: '发送' });
    expect(send).toBeDisabled();
    fireEvent.drop(input, { dataTransfer: fileTransfer([imageFile('快图.png')]) });
    expect(await screen.findByRole('button', { name: '预览图片 快图.png' })).toBeVisible();
    await userEvent.keyboard('{Enter}');
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(send).toBeDisabled();
    act(() => {
      useAppStore.getState().clearStagedImagesForScope('permanent');
      useAppStore.getState().clearFileContextsForScope('permanent');
    });
    await act(async () => { release(new ArrayBuffer(4)); });
    expect(send).toBeEnabled();
    expect(fake.recordCalls('stageImageAttachment')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: '预览图片 慢图.png' })).toBeNull();
  });

  test.each([[50, '图片'], [80, '图片'], [80, '文件']] as const)('有简报时首次溢出 %i 像素仍贴底，主动上翻后再次添加%s保持位置', async (overflow, kind) => {
    const fake = new FakeWickBridge();
    configure(fake);
    const result = fake.seedTask({ title: '待看结果', status: 'succeeded' });
    fake.companionState.unreadTaskIds = [result.id];
    fake.refreshIslandSurface();
    await mountWorkbench(fake, null);
    const panel = (await screen.findByRole('region', { name: '工作简报' })).closest<HTMLElement>('.permanent-stream')!;
    const scrollTo = vi.fn();
    panel.scrollTo = scrollTo;
    const button = kind === '图片' ? '预览图片 测试.png' : '移除文件 测试.pdf';
    Object.defineProperties(panel, {
      scrollHeight: { value: 500 },
      clientHeight: { get: () => panel.parentElement?.querySelector(`[aria-label="${button}"]`) ? 500 - overflow : 500 },
    });
    expect(panel.scrollHeight).toBe(panel.clientHeight);
    const attach = () => act(async () => {
      if (kind === '图片') await useAppStore.getState().stageImageFiles('permanent', [imageFile('测试.png')], 'paste');
      else await useAppStore.getState().stageFileContextPaths('permanent', ['/tmp/测试.pdf']);
    });
    await attach();
    expect(await screen.findByRole('button', { name: button })).toBeVisible();
    expect(panel.clientHeight).toBe(500 - overflow);
    expect(scrollTo).toHaveBeenCalledWith({ top: 500 });
    scrollTo.mockClear();
    panel.scrollTop = 0;
    fireEvent.scroll(panel);
    await act(async () => {
      if (kind === '图片') useAppStore.getState().clearStagedImagesForScope('permanent');
      else useAppStore.getState().clearFileContextsForScope('permanent');
    });
    await attach();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test('任务页只加文件时跟随到底部，主动上翻后保持位置', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '核对资料' });
    await mountWorkbench(fake, task.id);
    const add = await screen.findByRole('button', { name: '添加文件' });
    const panel = document.querySelector<HTMLElement>('.task-content')!;
    Object.defineProperties(panel, { scrollHeight: { value: 800 }, clientHeight: { value: 500 } });
    const scrollTo = vi.fn();
    panel.scrollTo = scrollTo;
    fake.pickedFileContextPaths = ['/tmp/资料.md'];
    await userEvent.click(add);
    expect(scrollTo).toHaveBeenCalledWith({ top: 800 });
    await userEvent.click(screen.getByRole('button', { name: '移除文件 资料.md' }));
    panel.scrollTop = 250;
    fireEvent.scroll(panel);
    scrollTo.mockClear();
    await userEvent.click(add);
    expect(await screen.findByRole('button', { name: '移除文件 资料.md' })).toBeVisible();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test('任务页上翻 50 像素再加图不会跳到最新回复', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '核对数据' });
    await mountWorkbench(fake, task.id);
    const panel = document.querySelector<HTMLElement>('.task-content')!;
    Object.defineProperties(panel, { scrollHeight: { value: 800 }, clientHeight: { value: 500 } });
    panel.scrollTop = 250;
    fireEvent.scroll(panel);
    const scrollTo = vi.fn();
    panel.scrollTo = scrollTo;
    fireEvent.drop(await screen.findByLabelText('任务消息'), { dataTransfer: fileTransfer([imageFile('指标.png')]) });
    expect(await screen.findByRole('button', { name: '预览图片 指标.png' })).toBeVisible();
    expect(scrollTo).not.toHaveBeenCalled();
  });

  test.each(['主聊', '已有任务', '灵动岛'])('%s 文件与图片共用正文上方的附件栏，聚焦显示全名，移除后回到原草稿', async kind => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = kind === '已有任务' ? fake.seedTask({ title: '核对附件' }) : null;
    const name = '年度计划'.repeat(30) + '.pdf';
    fake.pickedFileContextPaths = ['/tmp/保留.md', `/tmp/${name}`];
    fake.pickedImageLabels = ['截图.png'];
    if (kind === '灵动岛') await mountCompanion(fake);
    else await mountWorkbench(fake, task?.id ?? null);
    const input = await screen.findByLabelText(kind === '灵动岛' ? '告诉 Wick 你想做什么' : task ? '任务消息' : 'Wick 消息');
    await userEvent.type(input, '草稿');
    await userEvent.click(screen.getByRole('button', { name: '添加文件' }));
    const row = screen.getByRole('group', { name: '待发送附件' });
    expect(input.closest('form, .island-composer-row')).toContainElement(row);
    expect(row).toAppearBefore(input);
    const preview = within(row).getByRole('button', { name: '预览图片 截图.png' });
    const remove = within(row).getByRole('button', { name: `移除文件 ${name}` });
    expect(within(row).getByText('PDF')).toBeVisible();
    expect(within(row).getByText(name)).toHaveClass('sr-only');
    expect(screen.getByText('将发送 1 张图片')).toHaveRole('status');
    await userEvent.keyboard('{Shift>}{Tab}{Tab}{/Shift}');
    expect(remove).toHaveFocus();
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent(name);
    expect(tip).toHaveTextContent('只读');
    expect(row).not.toContainElement(tip);
    fireEvent.scroll(row);
    expect(screen.getByRole('tooltip')).toHaveTextContent(name);
    await userEvent.keyboard('{Enter}');
    expect(remove).not.toBeInTheDocument();
    expect(input).toHaveFocus();
    const send = task ? 'sendTaskMessage' : 'sendHomeMessage';
    await act(async () => {
      expect(fireEvent.keyDown(input, { key: 'Enter', repeat: true })).toBe(false);
    });
    expect(fake.recordCalls(send)).toHaveLength(0);
    expect(input).toHaveValue('草稿');
    const remaining = within(row).getByRole('button', { name: '移除文件 保留.md' });
    await userEvent.hover(remaining.parentElement!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('保留.md');
    await userEvent.click(remaining);
    expect(input).toHaveFocus();
    expect(preview).toBeVisible();
    expect(fake.recordCalls('discardFileContext')).toHaveLength(2);
    await userEvent.keyboard('{Enter}');
    await waitFor(() => expect(fake.recordCalls(send)).toHaveLength(1));
  });

  test('附件溢出时计入文件与图片，全部可见时收起总数', async () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal('IntersectionObserver', class {
      observe = observe;
      disconnect = disconnect;
    });
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const store = useAppStore.getState();
    await act(async () => { await store.stageFileContextPaths('permanent', ['/tmp/笔记.md']); });
    const row = screen.getByRole('group', { name: '待发送附件' });
    Object.defineProperty(row, 'scrollWidth', { get: () => row.childElementCount * 64 });
    Object.defineProperty(row.parentElement, 'clientWidth', { value: 100 });
    await act(async () => { await store.stageFileContextPaths('permanent', ['/tmp/说明.pdf']); });
    expect(screen.getByText('共 2 项')).toBeVisible();
    await act(async () => { await store.stageImageFiles('permanent', [imageFile('图.png')], 'paste'); });
    expect(screen.getByText('共 3 项')).toBeVisible();
    expect(screen.getByText('将发送 1 张图片')).toHaveRole('status');
    const second = screen.getByRole('button', { name: '移除文件 说明.pdf' });
    const reveal = vi.fn();
    second.parentElement!.scrollIntoView = reveal;
    await act(async () => {
      screen.getByLabelText('Wick 消息').focus();
      second.focus();
    });
    expect(second).toHaveFocus();
    expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ inline: 'nearest', container: 'nearest' }));
    await userEvent.click(second);
    expect(observe).toHaveBeenCalledWith(second.parentElement);
    expect(disconnect).toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '移除文件 笔记.md' }));
    expect(screen.queryByText(/^共 \d+ (张|项)$/)).toBeNull();
  });

  test('仅文件时标出压缩包、长后缀、无后缀与文件夹', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const items = ['归档.tar.gz', '数据.abcdefgh', 'README', '.config', '目录.pdf'].map(label => ({
      id: crypto.randomUUID(), label, kind: label === '目录.pdf' ? 'directory' as const : 'file' as const,
    }));
    vi.spyOn(fake, 'stageFileContext').mockResolvedValue({ items, rejected: [] });
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('permanent', items.map(item => '/tmp/' + item.label));
    });
    const row = screen.getByRole('group', { name: '待发送附件' });
    expect(within(row).getByText('GZ')).toBeVisible();
    expect(within(row).getAllByText('FILE')).toHaveLength(3);
    expect(within(row).queryByText('PDF')).toBeNull();
    expect(within(row).getByText('文件夹')).toBeInTheDocument();
    expect(within(row).getAllByRole('button', { name: /^移除文件 / })).toHaveLength(5);
  });

  test.each(['主聊', '已有任务', '灵动岛'])('%s 加号混选后只在发送时提交图片和只读文件各自的 ID', async kind => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = kind === '已有任务' ? fake.seedTask({ title: '查看图片' }) : null;
    fake.pickedImageLabels = ['截图.png'];
    fake.pickedFileContextPaths = ['/tmp/notes.md', '/tmp/.env'];
    if (kind === '灵动岛') await mountCompanion(fake);
    else await mountWorkbench(fake, task?.id ?? null);
    await userEvent.click(await screen.findByRole('button', { name: '添加文件' }));
    expect(await screen.findByRole('button', { name: '移除文件 notes.md' })).toBeVisible();
    expect(screen.getByText('MD')).toBeVisible();
    expect(screen.getByText('notes.md')).toHaveClass('sr-only');
    expect(screen.getAllByText('只读')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('/tmp/.env');
    expect(screen.getByRole('button', { name: '预览图片 截图.png' })).toBeVisible();
    expect(screen.getByLabelText(kind === '灵动岛' ? '告诉 Wick 你想做什么' : task ? '任务消息' : 'Wick 消息')).toHaveFocus();
    const [image] = fake.stagedImages.keys();
    const [file] = fake.stagedFileContexts.keys();
    expect(fake.recordCalls('sendHomeMessage')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    const send = task ? 'sendTaskMessage' : 'sendHomeMessage';
    await waitFor(() => expect(fake.recordCalls(send)).toHaveLength(1));
    expect(fake.recordCalls(send)[0]?.[0]).toMatchObject({ stagedImageIds: [image], stagedFileContextIds: [file] });
  });

  test.each(['文件已清空', '图片已清空', '超限'])('混选返回时%s，整批交还且不占用新草稿', async reason => {
    const fake = new FakeWickBridge();
    uninstall = fake.installAsWindowGlobal();
    const store = useAppStore.getState();
    if (reason === '超限') {
      await store.stageFileContextPaths('permanent', Array.from({ length: 20 }, (_, i) => `/tmp/${i}.md`));
    }
    fake.pickedImageLabels = ['late.png'];
    fake.pickedFileContextPaths = ['/tmp/late.md'];
    const picked = store.pickLocalFiles('permanent', 'file');
    if (reason === '文件已清空') store.clearFileContextsForScope('permanent');
    if (reason === '图片已清空') store.clearStagedImagesForScope('permanent');
    await picked;
    expect(fake.recordCalls('discardStagedImage')).toHaveLength(1);
    expect(fake.recordCalls('discardFileContext')).toHaveLength(1);
    expect(fake.stagedImages.size).toBe(0);
    expect(fake.stagedFileContexts.size).toBe(reason === '超限' ? 20 : 0);
    const { fileContexts, screenContexts } = useAppStore.getState();
    expect(fileContexts.permanent?.busy).toBe(false);
    expect(screenContexts.permanent?.stagedImages ?? []).toEqual([]);
    if (reason === '超限') expect(fileContexts.permanent?.error).toMatch(/20 项/);
  });

  test('图片追加到原任务，取消选择不清空已有附件', async () => {
    const fake = new FakeWickBridge();
    uninstall = fake.installAsWindowGlobal();
    const store = useAppStore.getState();
    fake.pickedImageLabels = ['first.png'];
    await store.pickLocalFiles('task:first', 'file');
    fake.pickedImageLabels = ['second.png'];
    await store.pickLocalFiles('task:first', 'file');
    fake.pickedImageLabels = [];
    await store.pickLocalFiles('task:first', 'file');
    const { fileContexts, screenContexts } = useAppStore.getState();
    expect(screenContexts['task:first']?.stagedImages.map(item => item.label)).toEqual(['first.png', 'second.png']);
    expect(screenContexts.permanent).toBeUndefined();
    expect(fileContexts['task:first']).toMatchObject({ busy: false, items: [] });
  });

  test('任务 Composer 混合拖入图片与本地文件：图片走 ScreenCapability，普通文件以只读图块显示', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '混合投喂' });
    await mountWorkbench(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');

    fireEvent.drop(textarea, {
      dataTransfer: fileTransfer([
        imageFile('页面截图.png'),
        pathFile('report.pdf', '/tmp/report.pdf', 'application/pdf'),
        pathFile('dataset', '/tmp/dataset'),
      ]),
    });

    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(1));
    await waitFor(() => expect(fake.recordCalls('stageFileContext')).toHaveLength(1));
    const staged = fake.recordCalls('stageFileContext')[0]![0] as { scope: string; paths: string[] };
    expect(staged.scope).toBe('task');
    expect(staged.paths).toEqual(['/tmp/report.pdf', '/tmp/dataset']);
    expect(await screen.findByText('report.pdf')).toBeInTheDocument();
    expect(await screen.findByText('dataset')).toBeInTheDocument();
    expect(screen.getAllByText('只读')).toHaveLength(2);
    expect(screen.getByRole('button', { name: '预览图片 页面截图.png' })).toBeInTheDocument();
  });

  test('文件图块可独立移除，硬禁路径以 rejected 原因明示', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.blockedFileContextPaths.add('/tmp/.env');
    const task = fake.seedTask({ title: '移除文件' });
    await mountWorkbench(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');

    fireEvent.drop(textarea, {
      dataTransfer: fileTransfer([
        pathFile('report.pdf', '/tmp/report.pdf', 'application/pdf'),
        pathFile('credentials', '/tmp/.env'),
      ]),
    });

    expect(await screen.findByText('report.pdf')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('未附带：/tmp/.env');
    expect(alert).toHaveTextContent('安全边界');

    await userEvent.click(screen.getByRole('button', { name: '移除文件 report.pdf' }));
    await waitFor(() => expect(fake.recordCalls('discardFileContext')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByText('report.pdf')).not.toBeInTheDocument());
    expect(fake.stagedFileContexts.size).toBe(0);
  });

  test('Home 发送文件 Context 时把 stagedFileContextIds 原样交给宿主', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const textarea = await screen.findByLabelText('Wick 消息');
    fireEvent.drop(textarea, {
      dataTransfer: fileTransfer([pathFile('notes.md', '/tmp/notes.md', 'text/markdown')]),
    });
    expect(await screen.findByText('notes.md')).toBeInTheDocument();

    await userEvent.type(textarea, '总结附带的笔记');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendHomeMessage')[0]![0] as { stagedFileContextIds?: string[] };
    expect(sent.stagedFileContextIds).toHaveLength(1);
    expect(fake.stagedFileContexts.has(sent.stagedFileContextIds![0]!)).toBe(true);
  });

  test('单条消息累计上限 20 项：第二次追加 6 项被拒绝且不添加超限附件', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const first = Array.from({ length: 15 }, (_, index) => `/tmp/batch-${index}.md`);
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('permanent', first);
    });
    expect(await screen.findByText('batch-0.md')).toBeInTheDocument();
    expect(useAppStore.getState().fileContexts.permanent?.items).toHaveLength(15);

    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('permanent',
        Array.from({ length: 6 }, (_, index) => `/tmp/overflow-${index}.md`));
    });
    expect(await screen.findByText(/最多附带 20 项/)).toBeInTheDocument();
    expect(useAppStore.getState().fileContexts.permanent?.items).toHaveLength(15);
    expect(fake.recordCalls('stageFileContext')).toHaveLength(1);
  });

  test('清空主聊草稿后迟到的暂存/选择/采纳响应不写回并交还宿主', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const store = useAppStore.getState();

    let resolveStage!: (value: { items: Array<{ id: string; label: string; kind: 'file' }>; rejected: never[] }) => void;
    const stageSpy = vi.spyOn(fake, 'stageFileContext').mockImplementation(() =>
      new Promise(resolve => { resolveStage = resolve; }));
    const staged = store.stageFileContextPaths('permanent', ['/tmp/late.md']);
    act(() => useAppStore.getState().clearFileContextsForScope('permanent'));
    await act(async () => {
      resolveStage({ items: [{ id: 'late-stage', label: 'late.md', kind: 'file' }], rejected: [] });
      await staged;
    });
    expect(useAppStore.getState().fileContexts.permanent?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-stage' }]);
    stageSpy.mockRestore();

    let resolvePick!: (value: { items: Array<{ id: string; label: string; kind: 'file' }>; rejected: never[] }) => void;
    const pickSpy = vi.spyOn(fake, 'pickLocalFiles').mockImplementation(() =>
      new Promise(resolve => { resolvePick = resolve; }));
    const picked = store.pickLocalFiles('permanent', 'file');
    act(() => useAppStore.getState().clearFileContextsForScope('permanent'));
    await act(async () => {
      resolvePick({ items: [{ id: 'late-pick', label: 'picked.md', kind: 'file' }], rejected: [] });
      await picked;
    });
    expect(useAppStore.getState().fileContexts.permanent?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-pick' }]);
    pickSpy.mockRestore();

    let resolveAdopt!: (value: Array<{ id: string; label: string; kind: 'file' }>) => void;
    const adoptSpy = vi.spyOn(fake, 'adoptFileContext').mockImplementation(() =>
      new Promise(resolve => { resolveAdopt = resolve; }));
    const adopted = store.adoptFileContext('permanent', ['handoff-id']);
    act(() => useAppStore.getState().clearFileContextsForScope('permanent'));
    await act(async () => {
      resolveAdopt([{ id: 'late-adopt', label: 'handoff.md', kind: 'file' }]);
      await adopted;
    });
    expect(await adopted).toBe(false);
    expect(useAppStore.getState().fileContexts.permanent?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-adopt' }]);
    adoptSpy.mockRestore();
  });

  test('已有任务草稿可暂存文件 Context 并随首次发送透传', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '整理笔记' });
    await mountWorkbench(fake, task.id);
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths(`task:${task.id}`, ['/tmp/draft-notes.md'], task.id);
    });
    expect(await screen.findByText('draft-notes.md')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('任务消息'), '按草稿整理');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendTaskMessage')[0]![0] as { stagedFileContextIds?: string[] };
    expect(sent).toMatchObject({ taskId: task.id, text: '按草稿整理' });
    expect(sent.stagedFileContextIds).toHaveLength(1);
    expect(fake.stagedFileContexts.has(sent.stagedFileContextIds![0]!)).toBe(true);
  });

  test('灵动岛抽屉可拖入本地文件并随发送透传', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const drawer = await screen.findByLabelText('Wick 灵动岛抽屉');
    fireEvent.drop(drawer, {
      dataTransfer: fileTransfer([pathFile('summary.csv', '/tmp/summary.csv', 'text/csv')]),
    });
    expect(await screen.findByText('summary.csv')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendHomeMessage')[0]![0] as { stagedFileContextIds?: string[] };
    expect(sent.stagedFileContextIds).toHaveLength(1);
  });
});
