import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { ImageContextBar, imageFilesFromDataTransfer } from '../../src/renderer/components/ImageContextBar.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';
import type { OpenMainWindowInput } from '../../src/electron/contract.ts';

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  cleanup();
  unsubscribe?.();
  uninstall?.();
  unsubscribe = undefined;
  uninstall = undefined;
  useAppStore.getState().resetForTest();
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

async function mount(fake: FakeWickBridge, taskId: string | null, bootstrap = true) {
  uninstall = fake.installAsWindowGlobal();
  if (bootstrap) {
    await act(async () => {
      unsubscribe = await useAppStore.getState().bootstrap();
    });
  }
  function Workbench() {
    const [selected, setSelected] = useState(taskId);
    return <WorkbenchView selectedTaskId={selected} onSelectTask={setSelected} onOpenSettings={vi.fn()} />;
  }
  render(<Workbench />);
}

async function mountImageBar(fake: FakeWickBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<ImageContextBar scope="permanent" />);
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

function seedBrowser(fake: FakeWickBridge) {
  fake.browserTree.browsers = [{
    browserId: 'browser',
    browserName: 'Chrome',
    connectedAt: 1,
    tabs: [{
      tabId: 7,
      windowId: 1,
      title: '现有网页',
      url: 'https://example.org',
      active: true,
      pinned: false,
      debuggerAttached: false,
    }],
  }];
}

describe('Wick multimodal context', () => {
  test('任务 Composer 展示已捕获的屏幕并可预览，不提供常驻看屏入口', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '看屏任务' });
    await mount(fake, task.id);

    expect(screen.queryByRole('button', { name: '看屏幕' })).toBeNull();
    await act(async () => useAppStore.getState().captureScreen(`task:${task.id}`, { mode: 'cursor-display' }));

    await waitFor(() => expect(fake.recordCalls('captureScreen')).toEqual([[{ mode: 'cursor-display' }]]));
    expect(await screen.findByText('光标所在屏幕')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '预览图片 光标所在屏幕' })).toBeInTheDocument();
    expect(fake.stagedImages.size).toBe(1);
  });

  test('主聊和灵动岛只展示已暂存画面，加号选文件且不读屏', async () => {
    const permanentFake = new FakeWickBridge();
    configure(permanentFake);
    await mount(permanentFake, null);
    expect(screen.queryByRole('button', { name: '看屏幕' })).toBeNull();
    await act(async () => useAppStore.getState().captureScreen('permanent', { mode: 'cursor-display' }));
    await waitFor(() => expect(permanentFake.recordCalls('captureScreen')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: '选择特定窗口' })).toBeNull();
    expect(await screen.findByRole('button', { name: '预览图片 光标所在屏幕' })).toBeVisible();

    unsubscribe?.();
    uninstall?.();
    cleanup();
    useAppStore.getState().resetForTest();
    unsubscribe = undefined;
    uninstall = undefined;

    const companionFake = new FakeWickBridge();
    configure(companionFake);
    await mountCompanion(companionFake);
    companionFake.pickedFileContextPaths = ['/tmp/附件.md'];
    await userEvent.click(await screen.findByRole('button', { name: '添加文件' }));
    expect(await screen.findByRole('button', { name: '移除文件 附件.md' })).toBeVisible();
    expect(companionFake.recordCalls('captureScreen')).toHaveLength(0);
    expect(companionFake.recordCalls('listScreenWindows')).toHaveLength(0);
    await act(async () => useAppStore.getState().captureScreen('companion', { mode: 'cursor-display' }));
    expect(await screen.findByRole('button', { name: '预览图片 光标所在屏幕' })).toBeVisible();
    expect(screen.queryByRole('button', { name: '看屏幕' })).toBeNull();
    expect(screen.queryByRole('button', { name: '选择特定窗口' })).toBeNull();
  });

  test('窗口下拉展示缩略图并按 sourceId 捕获指定窗口', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.screenWindows = [{
      id: 'window-42',
      name: '邮件窗口',
      thumbnailDataUrl: 'data:image/png;base64,AA==',
    }];
    await mountImageBar(fake);

    await userEvent.click(await screen.findByRole('button', { name: '选择特定窗口' }));
    await waitFor(() => expect(fake.recordCalls('listScreenWindows')).toHaveLength(1));
    const windowOption = screen.getByRole('option', { name: '邮件窗口' });
    expect(windowOption.querySelector('img')).toHaveAttribute('src', fake.screenWindows[0]!.thumbnailDataUrl);
    await userEvent.click(windowOption);

    await waitFor(() => expect(fake.recordCalls('captureScreen').at(-1)).toEqual([
      { mode: 'window', sourceId: 'window-42' },
    ]));
    expect(await screen.findByText('邮件窗口')).toBeInTheDocument();
  });

  test('任务 Composer 粘贴与一次拖入多张图片时不设数量上限', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '多图任务' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    const pasted = [imageFile('粘贴 1.png'), imageFile('粘贴 2.jpg', 'image/jpeg')];
    const dropped = Array.from({ length: 5 }, (_, index) => imageFile(`拖入 ${index + 1}.webp`, 'image/webp'));

    fireEvent.paste(textarea, { clipboardData: fileTransfer(pasted) });
    fireEvent.dragOver(textarea, { dataTransfer: fileTransfer(dropped) });
    fireEvent.drop(textarea, { dataTransfer: fileTransfer(dropped) });

    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(7));
    expect(fake.recordCalls('stageImageAttachment').map(call => (call[0] as { source: string }).source))
      .toEqual(['paste', 'paste', 'drop', 'drop', 'drop', 'drop', 'drop']);
    expect(fake.stagedImages.size).toBe(7);
    for (const file of [...pasted, ...dropped]) {
      expect(await screen.findByRole('button', { name: `预览图片 ${file.name}` })).toBeInTheDocument();
    }
  });

  test('主聊只显示并发送本次草稿的图片，不重复带上仍在执行的附件', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '已交办的图' });
    await mount(fake, null);
    const input = screen.getByLabelText('Wick 消息');
    fireEvent.paste(input, { clipboardData: fileTransfer(['甲', '乙', '丙'].map(name => imageFile(name + '.png'))) });
    await screen.findByRole('button', { name: '预览图片 丙.png' });
    const store = useAppStore.getState();
    const images = store.screenContexts.permanent!.stagedImages;
    await act(async () => {
      for (const image of images.slice(0, 2)) {
        store.trackImageSubmission('permanent', { taskId: task.id, runId: crypto.randomUUID(), imageIds: [image.id] });
      }
    });
    expect(screen.getAllByRole('button', { name: /^预览图片 / })).toHaveLength(1);
    expect(screen.getByRole('button', { name: '预览图片 丙.png' })).toBeVisible();
    expect(screen.getByText('将发送 1 张图片')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      stagedImageIds: [images[2]!.id],
    }));
  });

  test('缩略图可放大预览，移除后回到当前草稿', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    seedBrowser(fake);
    const task = fake.seedTask({ title: '混合上下文' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');

    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('页面截图.png')]) });

    const preview = await screen.findByRole('button', { name: '预览图片 页面截图.png' });
    expect(preview).toHaveAttribute('title', '页面截图.png');
    expect(within(preview).getByText('页面截图.png')).toHaveClass('sr-only');
    const staged = useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages[0];
    expect(preview.querySelector('img')).toHaveAttribute('src', staged?.previewDataUrl);
    expect(screen.getByRole('button', { name: '移除图片 页面截图.png' })).toHaveAttribute('title', '移除图片 页面截图.png');
    await userEvent.click(preview);
    expect(await screen.findByRole('dialog')).toHaveTextContent('页面截图.png');
    expect(screen.getByRole('img', { name: '页面截图.png' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '关闭图片预览' }));

    await userEvent.click(screen.getByRole('button', { name: '移除图片 页面截图.png' }));
    await waitFor(() => expect(fake.recordCalls('discardStagedImage')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: '预览图片 页面截图.png' })).not.toBeInTheDocument();
    expect(textarea).toHaveFocus();
  });

  test('目录内模型统一支持看图：粘贴图片直接随消息发送且无设置跳转提示', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '视觉模型任务' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('视觉输入.png')]) });
    await screen.findByRole('button', { name: '预览图片 视觉输入.png' });
    await userEvent.type(textarea, '请分析这张图');

    expect(screen.queryByText('当前模型不支持图片输入。')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '切换支持视觉的模型' })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      text: '请分析这张图',
      stagedImageIds: [expect.any(String)],
    });
  });

  test('屏幕权限未授权时显示系统设置引导且不阻断文字、浏览器或粘贴图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    seedBrowser(fake);
    fake.screenPermission = 'denied';
    const task = fake.seedTask({ title: '权限降级任务' });
    await mount(fake, task.id);

    await act(async () => useAppStore.getState().captureScreen(`task:${task.id}`, { mode: 'cursor-display' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('需要屏幕录制权限');
    expect(fake.recordCalls('captureScreen')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: '前往系统设置' }));
    expect(fake.recordCalls('openScreenPermissionSettings')).toHaveLength(1);
    const textarea = screen.getByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('仍可粘贴.png')]) });
    await screen.findByRole('button', { name: '预览图片 仍可粘贴.png' });
    await userEvent.type(textarea, '权限外功能仍可用');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
  });

  for (const status of ['not-determined', 'unknown'] as const) {
    test(`${status} 状态允许用户主动触发首次捕获和窗口选择`, async () => {
      const fake = new FakeWickBridge();
      configure(fake);
      fake.screenPermission = status;
      fake.screenWindows = [{ id: 'window-first', name: '首次授权窗口', thumbnailDataUrl: 'data:image/png;base64,AA==' }];
      await mountImageBar(fake);

      await userEvent.click(await screen.findByRole('button', { name: '看屏幕' }));
      await waitFor(() => expect(fake.recordCalls('captureScreen')).toEqual([[{ mode: 'cursor-display' }]]));
      await userEvent.click(screen.getByRole('button', { name: '选择特定窗口' }));
      await userEvent.click(await screen.findByRole('option', { name: '首次授权窗口' }));
      await waitFor(() => expect(fake.recordCalls('captureScreen').at(-1)).toEqual([
        { mode: 'window', sourceId: 'window-first' },
      ]));
      expect(fake.recordCalls('listScreenWindows')).toHaveLength(1);
    });
  }

  test('系统限制与普通捕获失败使用不同反馈，失败后可以重试', async () => {
    const restrictedFake = new FakeWickBridge();
    configure(restrictedFake);
    restrictedFake.screenPermission = 'restricted';
    await mountImageBar(restrictedFake);
    await userEvent.click(await screen.findByRole('button', { name: '看屏幕' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('系统策略限制');
    expect(restrictedFake.recordCalls('captureScreen')).toHaveLength(0);
    cleanup();
    uninstall?.(); unsubscribe?.();
    uninstall = undefined; unsubscribe = undefined;
    useAppStore.getState().resetForTest();

    const fake = new FakeWickBridge();
    configure(fake);
    await mountImageBar(fake);
    fake.setNextCallError('captureScreen', { message: '捕获服务暂时不可用' });
    await userEvent.click(await screen.findByRole('button', { name: '看屏幕' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('捕获服务暂时不可用');
    expect(screen.queryByRole('button', { name: '前往系统设置' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '看屏幕' }));
    await screen.findByRole('button', { name: '预览图片 光标所在屏幕' });
  });

  test('权限拒绝时选择特定窗口会自动收起空列表并显示系统设置引导', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.screenPermission = 'denied';
    await mountImageBar(fake);

    await userEvent.click(await screen.findByRole('button', { name: '选择特定窗口' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('需要屏幕录制权限');
    expect(fake.recordCalls('listScreenWindows')).toHaveLength(1);
    expect(screen.getByRole('button', { name: '前往系统设置' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('listbox', { name: '选择窗口' })).not.toBeInTheDocument());
  });

  test('常驻对话支持仅图片发送并在成功后清空暂存芯片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mount(fake, null);
    const textarea = await screen.findByLabelText('Wick 消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('常驻图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 常驻图片.png' });

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(fake.recordCalls('sendHomeMessage')[0]?.[0]).toMatchObject({
      text: '',
      stagedImageIds: [expect.any(String)],
    });
    expect(useAppStore.getState().screenContexts.permanent?.stagedImages).toEqual([]);
  });

  test('工作台图片响应丢失时按相同图片对账并清理本次芯片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.submission = 'applied';
    const task = fake.seedTask({ title: '图片响应丢失' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('对账图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 对账图片.png' });
    fake.setNextCallError('sendTaskMessage', { code: 'INTERNAL_ERROR', message: '响应丢失' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('getTaskSubmission')).toHaveLength(1));
    const sent = fake.recordCalls('sendTaskMessage')[0]?.[0] as { requestId: string; stagedImageIds: string[] };
    expect(fake.recordCalls('getTaskSubmission')[0]?.[0]).toMatchObject({
      requestId: sent.requestId,
      stagedImageIds: sent.stagedImageIds,
    });
    await waitFor(() => expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toEqual([]));
  });

  test('常驻对话仅图片发送可独立归因', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.submission = 'applied';
    await mount(fake, null);
    const textarea = await screen.findByLabelText('Wick 消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('仅图片对账.png')]) });
    await screen.findByRole('button', { name: '预览图片 仅图片对账.png' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(1));
    expect(useAppStore.getState().screenContexts.permanent?.stagedImages).toEqual([]);
  });

  test('空 MIME 按扩展名处理图片，DataTransfer files/items 不重复暂存', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '空 MIME 图片' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    const emptyMime = new File(['AAAA'], '大小写图片.PNG', { type: '', lastModified: 1 });
    const duplicate = new File(['AAAA'], '大小写图片.PNG', { type: '', lastModified: 1 });
    const distinct = new File(['BBBB'], '大小写图片.PNG', { type: '', lastModified: 1 });
    const otherName = new File(['AAAA'], '另一个名字.PNG', { type: '', lastModified: 1 });
    for (const file of [emptyMime, duplicate, distinct, otherName]) Object.defineProperty(file, 'path', { value: '' });
    const transfer = fileTransfer([emptyMime, distinct, otherName]);
    Object.defineProperty(transfer, 'items', { value: [{ kind: 'file', getAsFile: () => duplicate }] });
    expect(await imageFilesFromDataTransfer(transfer)).toHaveLength(3);
    fireEvent.drop(textarea, { dataTransfer: transfer });

    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(3));
    expect(fake.recordCalls('stageImageAttachment')[0]?.[0]).toMatchObject({
      label: '大小写图片.PNG',
      mimeType: 'image/png',
    });
    expect(await screen.findAllByRole('button', { name: '预览图片 大小写图片.PNG' })).toHaveLength(2);
    expect(await screen.findByRole('button', { name: '预览图片 另一个名字.PNG' })).toBeInTheDocument();
  });

  test('正常 MIME、错误扩展名与混合文件反馈均走现有图片处理流程', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '混合格式' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    const plainText = {
      files: [], items: [{ kind: 'string', getAsFile: () => null }], types: ['text/plain'],
    } as unknown as DataTransfer;
    const plainPaste = new Event('paste', { cancelable: true, bubbles: true });
    Object.defineProperty(plainPaste, 'clipboardData', { value: plainText });
    expect(textarea.dispatchEvent(plainPaste)).toBe(true);
    fireEvent.drop(textarea, {
      dataTransfer: fileTransfer([
        imageFile('正常图片', 'image/webp'),
        imageFile('错误扩展名.txt', ''),
      ]),
    });
    expect(await screen.findByRole('button', { name: '预览图片 正常图片' })).toBeInTheDocument();
    // 非图片扩展名现在是只读本地文件 Context，而不是看屏错误。
    expect(screen.queryByText('仅支持 PNG、JPEG、GIF 或 WebP 图片。')).not.toBeInTheDocument();
    expect(fake.recordCalls('stageImageAttachment')).toHaveLength(1);
    expect(fake.recordCalls('stageFileContext')).toHaveLength(1);
  });

  test('响应丢失后修改正文会发送新正文并复用已创建任务', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mount(fake, null);
    const textarea = await screen.findByLabelText('Wick 消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('正文图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 正文图片.png' });
    await userEvent.type(textarea, '第一版正文');
    fake.setNextCallError('sendHomeMessage', { code: 'INTERNAL_ERROR', message: '响应丢失' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('响应丢失');
    fireEvent.change(textarea, { target: { value: '修改后的正文' } });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage').at(-1)?.[0]).toMatchObject({
      text: '修改后的正文',
    }));
  });

  test('供应商失败时图片芯片保留，恢复后可重试且成功才清理', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.completeImagesImmediately = false;
    const task = fake.seedTask({ title: '供应商失败保图' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('失败保图.png')]) });
    await screen.findByRole('button', { name: '预览图片 失败保图.png' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toHaveLength(1);
    await waitFor(() => expect(screen.queryByRole('button', { name: '预览图片 失败保图.png' })).toBeNull());
    expect(screen.queryByRole('button', { name: '发送' })).toBeNull();
    act(() => { fake.failLatestRun(task.id); });
    await waitFor(() => expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.submitted).toBeUndefined());
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toHaveLength(1);
    expect(await screen.findByRole('button', { name: '预览图片 失败保图.png' })).toBeVisible();

    fake.completeImagesImmediately = true;
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    await waitFor(() => expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toEqual([]));
  });

  test('图片提交后末尾清理失败时，对账识别 screenAttachments 事件并清除对应芯片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.completeImagesImmediately = false;
    const task = fake.seedTask({ title: '提交后清理失败' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('已提交截图.png')]) });
    await screen.findByRole('button', { name: '预览图片 已提交截图.png' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));

    act(() => {
      fake.commitLatestRunImages(task.id);
      fake.failLatestRun(task.id);
    });
    await waitFor(() => expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.submitted).toBeUndefined());
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages).toEqual([]);
  });

  test('指定任务跨窗交接保留 Browser Tab 与多图顺序，并替换旧 Context', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    seedBrowser(fake);
    const task = fake.seedTask({ title: '指定交接任务' });
    const old = await fake.stageImageAttachment({
      source: 'paste', label: '旧任务图片.png', mimeType: 'image/png', dataBase64: 'AA==',
    });
    useAppStore.setState({
      screenContexts: { [`task:${task.id}`]: {
        stagedImages: [old], windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0,
      } },
    });
    fake.companionState.commandTaskId = task.id;
    await mountCompanion(fake);
    const textarea = screen.getByTestId('companion-command-input');
    await userEvent.type(textarea, '带网页和两张图片');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('交接一.png'), imageFile('交接二.png')]) });
    await screen.findByRole('button', { name: '预览图片 交接二.png' });
    const staged = fake.stagedImages.size;
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(1));
    expect(textarea).toHaveValue('带网页和两张图片');
    const handoff = (fake.recordCalls('openMainWindow').at(-1)?.[0] as OpenMainWindowInput | undefined)?.handoff;
    expect(handoff).toMatchObject({
      text: '带网页和两张图片', taskId: task.id,
    });
    const handoffIds = handoff?.stagedImageIds ?? [];
    expect(handoffIds).toHaveLength(2);
    expect(useAppStore.getState().screenContexts[`companion:${task.id}`]?.stagedImages).toHaveLength(2);
    expect(useAppStore.getState().screenContexts.companion).toBeUndefined();

    await mount(fake, task.id, false);
    const banner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    expect(within(banner).getByText('带网页和两张图片 · 含 2 个附件')).toBeInTheDocument();
    await userEvent.click(within(banner).getByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(fake.recordCalls('adoptStagedImages').at(-1)).toEqual([{ ids: handoffIds, discardIds: [old.id] }]));
    const workbench = document.querySelector<HTMLElement>('.workbench');
    if (!workbench) throw new Error('workbench missing');
    await within(workbench).findByRole('button', { name: '预览图片 交接二.png' });
    await waitFor(() => expect(useAppStore.getState().screenContexts[`companion:${task.id}`]?.stagedImages).toEqual([]));
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages.map(image => image.id)).toEqual(handoffIds);
    expect(useAppStore.getState().screenContexts[`task:${task.id}`]?.stagedImages.some(image => image.id === old.id)).toBe(false);
    expect(fake.recordCalls('adoptStagedImages').at(-1)?.[0]).toMatchObject({ discardIds: [old.id] });
    await userEvent.click(within(workbench).getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage').at(-1)?.[0]).toMatchObject({
      taskId: task.id,
      text: '带网页和两张图片',
      stagedImageIds: handoffIds,
    }));
    expect(staged).toBeGreaterThanOrEqual(2);
  });

  test('仅图片交接失败保留原草稿，成功后可作为新独立任务发送且不重复交接', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const old = await fake.stageImageAttachment({
      source: 'paste', label: '目标原图片.png', mimeType: 'image/png', dataBase64: 'AA==',
    });
    useAppStore.setState({ screenContexts: { permanent: {
      stagedImages: [old], windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0,
    } } });
    fake.setNextCallError('openMainWindow', { message: '主窗打开失败' });
    await mountCompanion(fake);
    const textarea = screen.getByTestId('companion-command-input');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('仅图片交接.png')]) });
    await screen.findByRole('button', { name: '预览图片 仅图片交接.png' });
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('主窗打开失败');
    expect(screen.getByRole('button', { name: '预览图片 仅图片交接.png' })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(2));
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toHaveLength(1);
    fake.setNextCallError('adoptStagedImages', { message: '读取交接图片失败' });

    await mount(fake, null, false);
    const banner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    await userEvent.click(within(banner).getByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(within(screen.getByTestId('companion-root')).getByRole('alert'))
      .toHaveTextContent('交接未完成，草稿已保留，请重试。'));
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toHaveLength(1);
    expect(useAppStore.getState().screenContexts.permanent?.stagedImages.map(image => image.id)).toEqual([old.id]);
    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    await waitFor(() => expect(fake.recordCalls('openMainWindow')).toHaveLength(3));
    const handoff = (fake.recordCalls('openMainWindow').at(-1)?.[0] as OpenMainWindowInput | undefined)?.handoff;
    expect(handoff).toMatchObject({ text: '', taskId: null });
    expect(handoff?.stagedImageIds).toHaveLength(1);

    const retryBanner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    await userEvent.click(within(retryBanner).getByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(useAppStore.getState().screenContexts.permanent?.stagedImages).toHaveLength(1));
    expect(useAppStore.getState().screenContexts.permanent?.stagedImages.some(image => image.id === old.id)).toBe(false);
    await waitFor(() => expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]));

    await mount(fake, null, false);
    const workbench = document.querySelector<HTMLElement>('.workbench');
    if (!workbench) throw new Error('workbench missing');
    await userEvent.click(within(workbench).getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage').at(-1)?.[0]).toMatchObject({
      text: '',
      stagedImageIds: handoff?.stagedImageIds,
    }));
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]);
  });

  test('草稿清空后才落地的暂存图不会进入新草稿', async () => {
    class SlowStageBridge extends FakeWickBridge {
      release!: () => void;
      readonly gate = new Promise<void>(resolve => { this.release = resolve; });
      override async stageImageAttachment(input: Parameters<FakeWickBridge['stageImageAttachment']>[0]) {
        await this.gate;
        return super.stageImageAttachment(input);
      }
    }
    const fake = new SlowStageBridge();
    uninstall = fake.installAsWindowGlobal();
    act(() => { void useAppStore.getState().stageImageFiles('permanent', [imageFile('迟到的图.png')], 'paste'); });
    expect(useAppStore.getState().screenContexts.permanent?.busy).toBe(true);

    useAppStore.getState().clearStagedImagesForScope('permanent');
    await act(async () => { fake.release(); });
    await waitFor(() => expect(fake.recordCalls('discardStagedImage')).toHaveLength(1));
    expect(useAppStore.getState().screenContexts.permanent?.stagedImages).toEqual([]);
    expect(useAppStore.getState().screenContexts.permanent?.busy).toBe(false);
  });

  test('切换输入框后待确认交接作废并拒绝岛内核销', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '切换目标' });
    await mount(fake, null);
    await userEvent.type(screen.getByLabelText('Wick 消息'), '已有草稿');

    act(() => {
      useAppStore.setState({ companionHandoff: { text: '岛上的草稿', taskId: null, handoffId: 'handoff-expire' } });
    });
    await screen.findByRole('region', { name: '伴侣草稿待确认' });
    await userEvent.click(screen.getByRole('button', { name: /切换目标/ }));
    expect(await screen.findByLabelText('任务标题')).toHaveValue('切换目标');

    await waitFor(() => expect(screen.queryByRole('region', { name: '伴侣草稿待确认' })).not.toBeInTheDocument());
    expect(fake.recordCalls('acknowledgeCompanionHandoff')).toEqual([[{ handoffId: 'handoff-expire', ok: false }]]);
  });

  test('附件装载期间的新交接不被旧交接覆盖，旧交接回报失败', async () => {
    class SlowAdoptBridge extends FakeWickBridge {
      started = 0;
      releaseAdopt!: () => void;
      private gate = new Promise<void>(resolve => { this.releaseAdopt = resolve; });
      override async adoptStagedImages(input: Parameters<FakeWickBridge['adoptStagedImages']>[0]) {
        this.started += 1;
        await this.gate;
        return super.adoptStagedImages(input);
      }
    }
    const fake = new SlowAdoptBridge();
    configure(fake);
    const image = await fake.stageImageAttachment({
      source: 'paste', label: '旧交接图.png', mimeType: 'image/png', dataBase64: 'AA==',
    });
    await mount(fake, null);

    act(() => {
      useAppStore.setState({ companionHandoff: {
        text: '旧交接', taskId: null, handoffId: 'h-old', stagedImageIds: [image.id],
      } });
    });
    await waitFor(() => expect(fake.started).toBe(1));

    act(() => {
      useAppStore.setState({ companionHandoff: { text: '新交接', taskId: null, handoffId: 'h-new' } });
    });
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff'))
      .toContainEqual([{ handoffId: 'h-new', ok: true }]));
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('新交接');

    await act(async () => { fake.releaseAdopt(); });
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff'))
      .toContainEqual([{ handoffId: 'h-old', ok: false }]));
    expect(screen.getByLabelText('Wick 消息')).toHaveValue('新交接');
  });

  test('已有任务发送失败后拒收旧新建交接，重试保留原草稿和请求身份', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '继续原任务' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    await userEvent.type(textarea, '第一次发送');
    fake.setNextCallError('sendTaskMessage', { code: 'WICK_409', message: '当前有任务正在执行。' });

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('当前有任务正在执行。'));
    const first = fake.recordCalls('sendTaskMessage')[0]?.[0];
    expect(first).toMatchObject({ taskId: task.id, text: '第一次发送', requestId: expect.any(String) });

    act(() => {
      useAppStore.setState({ companionHandoff: {
        text: '岛上的新任务', taskId: null, newTask: true, handoffId: 'h-new-task',
      } });
    });
    await waitFor(() => expect(fake.recordCalls('acknowledgeCompanionHandoff')).toEqual([[{ handoffId: 'h-new-task', ok: false }]]));
    expect(screen.queryByRole('region', { name: '伴侣草稿待确认' })).toBeNull();
    expect(textarea).toHaveValue('第一次发送');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendTaskMessage')[1]?.[0]).toEqual(first);
    expect(fake.recordCalls('createTask')).toHaveLength(0);
  });

  test('发送成功返回时不会清掉期间接手的交接草稿', async () => {
    class SlowSendBridge extends FakeWickBridge {
      sendStarted = 0;
      releaseSend!: () => void;
      private gate = new Promise<void>(resolve => { this.releaseSend = resolve; });
      override async sendTaskMessage(input: Parameters<FakeWickBridge['sendTaskMessage']>[0]) {
        this.sendStarted += 1;
        await this.gate;
        return super.sendTaskMessage(input);
      }
    }
    const fake = new SlowSendBridge();
    configure(fake);
    const task = fake.seedTask({ title: '交接任务' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    await userEvent.type(textarea, '发送中的旧草稿');

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.sendStarted).toBe(1));
    act(() => {
      useAppStore.setState({ companionHandoff: {
        text: '新交接草稿', taskId: task.id, handoffId: 'h-during-send',
      } });
    });
    const banner = await screen.findByRole('region', { name: '伴侣草稿待确认' });
    await userEvent.click(within(banner).getByRole('button', { name: '替换当前草稿' }));
    await waitFor(() => expect(textarea).toHaveValue('新交接草稿'));

    await act(async () => { fake.releaseSend(); });
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(screen.getByLabelText('任务消息')).toHaveValue('新交接草稿');
    expect(screen.getByRole('button', { name: '停止' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: '暂停' }));
    expect(await screen.findByRole('button', { name: '发送介入指令' })).toBeEnabled();
    expect(screen.getByLabelText('任务消息')).toHaveValue('新交接草稿');
  });

  test('伴侣图片参与草稿脏标记，仅图片发送失败保图且重试成功清空', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const textarea = screen.getByLabelText('告诉 Wick 你想做什么');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('伴侣图片.png')]) });
    await screen.findByRole('button', { name: '预览图片 伴侣图片.png' });
    await waitFor(() => expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: true }]));

    fake.setNextCallError('sendHomeMessage', { message: '发送失败，请重试。' });
    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('发送失败，请重试。');
    expect(screen.getByRole('button', { name: '预览图片 伴侣图片.png' })).toBeInTheDocument();
    const firstRequest = fake.recordCalls('sendHomeMessage')[0]?.[0] as { requestId: string };
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('重试新增.png')]) });
    await screen.findByRole('button', { name: '预览图片 重试新增.png' });

    await userEvent.click(screen.getByRole('button', { name: '发送' }));
    await waitFor(() => expect(fake.recordCalls('sendHomeMessage')).toHaveLength(2));
    expect(fake.recordCalls('sendHomeMessage').at(-1)?.[0]).toMatchObject({
      text: '',
      stagedImageIds: [expect.any(String), expect.any(String)],
    });
    const retryRequest = fake.recordCalls('sendHomeMessage').at(-1)?.[0] as { requestId: string };
    expect(retryRequest.requestId).not.toBe(firstRequest.requestId);
    expect(useAppStore.getState().screenContexts.companion?.stagedImages).toEqual([]);
    expect(fake.recordCalls('setCompanionDraftDirty').at(-1)).toEqual([{ dirty: false }]);
  });
});

describe('Wick companion fixed canvas', () => {
  test('独立挂载紧凑窗口选择器时弹层仍受画布高度限制', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.screenWindows = [{ id: 'window-1', name: '窗口一', thumbnailDataUrl: 'data:image/png;base64,AA==' }];
    uninstall = fake.installAsWindowGlobal();
    await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
    render(<ImageContextBar scope="companion" compact />);
    await userEvent.click(await screen.findByRole('button', { name: '选择特定窗口' }));
    const listbox = await screen.findByRole('listbox', { name: '选择窗口' });
    const content = listbox.parentElement;
    expect(content).toHaveAttribute('data-side', 'bottom');
    expect(content?.className).toContain('--radix-popover-content-available-height');
    await userEvent.click(screen.getByRole('option', { name: '窗口一' }));
    await screen.findByRole('button', { name: '预览图片 窗口一' });
  });

  test('伴侣图片预览在固定画布内打开，关闭后保留图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    const textarea = screen.getByLabelText('告诉 Wick 你想做什么');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('预览大图.png')]) });
    await userEvent.click(await screen.findByRole('button', { name: '预览图片 预览大图.png' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('预览大图.png');
    await userEvent.click(screen.getByRole('button', { name: '关闭图片预览' }));
    expect(screen.getByRole('button', { name: '预览图片 预览大图.png' })).toBeInTheDocument();
  });

  test('内层下拉打开时 Escape 只关闭下拉，不收起伴侣小窗', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    await mountCompanion(fake);
    await userEvent.click(await screen.findByRole('combobox', { name: '发送目标' }));
    await screen.findByRole('listbox');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('listbox')).not.toBeInTheDocument());
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    expect(fake.companionState.drawerOpen).toBe(true);

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('伴侣多图与任务目标条不改变固定画布尺寸', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '最近任务' });
    await mountCompanion(fake);
    const textarea = await screen.findByTestId('companion-command-input');
    fireEvent.paste(textarea, { clipboardData: fileTransfer(Array.from({ length: 4 }, (_, index) => imageFile(`伴侣 ${index + 1}.png`))) });
    await waitFor(() => expect(fake.recordCalls('stageImageAttachment')).toHaveLength(4));
    expect(screen.getByRole('combobox', { name: '发送目标' })).toBeInTheDocument();
    const previews = screen.getAllByRole('button', { name: /预览图片 伴侣/ });
    expect(previews).toHaveLength(4);
    for (const preview of previews) {
      expect(textarea.closest('.island-composer-row')).toContainElement(preview);
      expect(preview).toAppearBefore(textarea);
    }
    const count = screen.getByText('将发送 4 张图片');
    expect(count).toHaveRole('status');
    expect(count).toHaveClass('sr-only');
    await userEvent.click(screen.getByRole('button', { name: '移除图片 伴侣 4.png' }));
    expect(await screen.findByText('将发送 3 张图片')).toBe(count);
    expect(textarea).toHaveFocus();
    expect(fake.companionState.bounds).toEqual({ x: 0, y: 0, width: 720, height: 560 });
  });

  test('看屏报错行可独立关闭且不混入动作按钮行', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.setNextCallError('captureScreen', { message: '屏幕捕获失败，请重试。' });
    const task = fake.seedTask({ title: '看屏报错' });
    await mount(fake, task.id);
    await act(async () => useAppStore.getState().captureScreen(`task:${task.id}`, { mode: 'cursor-display' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('屏幕捕获失败，请重试。');
    expect(alert.parentElement?.className).toContain('w-full');
    await userEvent.click(screen.getByRole('button', { name: '关闭看屏提示' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});


describe('Wick image context scope isolation', () => {
  test('常驻对话与已有任务草稿的暂存图片相互隔离', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    fake.seedTask({ title: '处理插图' });
    await mount(fake, null);
    fireEvent.paste(screen.getByLabelText('Wick 消息'), { clipboardData: fileTransfer([imageFile('常驻图.png')]) });
    await screen.findByRole('button', { name: '预览图片 常驻图.png' });

    await userEvent.click(screen.getByRole('button', { name: /处理插图/ }));
    const draftInput = await screen.findByLabelText('任务消息');
    expect(screen.queryByRole('button', { name: '预览图片 常驻图.png' })).not.toBeInTheDocument();
    fireEvent.paste(draftInput, { clipboardData: fileTransfer([imageFile('草稿图.png')]) });
    await screen.findByRole('button', { name: '预览图片 草稿图.png' });

    await userEvent.click(within(screen.getByLabelText('任务列表')).getByRole('button', { name: 'Wick · 专属对话' }));
    await userEvent.click(await screen.findByRole('button', { name: '预览图片 常驻图.png' }));
    expect(screen.queryByRole('button', { name: '预览图片 草稿图.png' })).not.toBeInTheDocument();
  });
});

describe('Wick task multimodal input', () => {
  test('已有任务 Composer 支持仅图片发送并携带暂存图片', async () => {
    const fake = new FakeWickBridge();
    configure(fake);
    const task = fake.seedTask({ title: '仅图片发送' });
    await mount(fake, task.id);
    const textarea = await screen.findByLabelText('任务消息');
    fireEvent.paste(textarea, { clipboardData: fileTransfer([imageFile('任务图.png')]) });
    await screen.findByRole('button', { name: '预览图片 任务图.png' });
    const send = screen.getByRole('button', { name: '发送' });
    expect(send).toBeEnabled();
    await userEvent.click(send);
    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    expect(fake.recordCalls('createTask')).toHaveLength(0);
    expect(fake.recordCalls('sendTaskMessage')[0]?.[0]).toMatchObject({
      taskId: task.id, text: '', stagedImageIds: [expect.any(String)],
    });
  });
});

test('S09-1：图片条卸载与外部删除都会释放浮层状态，避免锁死岛窗 Esc', async () => {
  const fake = new FakeWickBridge(); configure(fake);
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  const staged = { id: crypto.randomUUID(), source: 'paste' as const, label: '截图.png',
    mimeType: 'image/png' as const, previewDataUrl: 'data:image/png;base64,iVBORw0KGgo=', byteLength: 68 };
  const previewChanges: boolean[] = [];
  const pickerChanges: boolean[] = [];
  const view = render(
    <ImageContextBar
      scope="permanent"
      onPreviewOpenChange={open => previewChanges.push(open)}
      onWindowPickerOpenChange={open => pickerChanges.push(open)}
    />,
  );
  const context = (images: (typeof staged)[]) => ({ stagedImages: images, windows: [], busy: false, error: null, permissionError: false, stagingEpoch: 0 });
  act(() => { useAppStore.setState({ screenContexts: { permanent: context([staged]) } }); });
  await userEvent.click(await screen.findByRole('button', { name: '预览图片 截图.png' }));
  await waitFor(() => expect(previewChanges.at(-1)).toBe(true));
  // 图片在别处被删掉：弹层已经不可见，状态必须跟着复位。
  act(() => { useAppStore.setState({ screenContexts: { permanent: context([]) } }); });
  await waitFor(() => expect(previewChanges.at(-1)).toBe(false));

  view.unmount();
  await waitFor(() => expect(pickerChanges.at(-1)).toBe(false));
});
