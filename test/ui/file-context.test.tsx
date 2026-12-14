import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { CompanionRoot } from '../../src/renderer/companion/CompanionRoot.tsx';
import { WorkbenchView } from '../../src/renderer/workbench/WorkbenchView.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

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

function configure(fake: FakeGoalLeadBridge) {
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

async function mountWorkbench(fake: FakeGoalLeadBridge, taskId: string | null) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<WorkbenchView selectedTaskId={taskId} onSelectTask={() => {}} onOpenSettings={vi.fn()} />);
}

async function mountCompanion(fake: FakeGoalLeadBridge) {
  fake.companionState.surface = 'input';
  fake.companionState.drawerOpen = true;
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { unsubscribe = await useAppStore.getState().bootstrap(); });
  render(<CompanionRoot />);
}

describe('WALLA read-only local file Context', () => {
  test('任务 Composer 混合拖入图片与本地文件：图片走 ScreenCapability，普通文件成为只读芯片', async () => {
    const fake = new FakeGoalLeadBridge();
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

  test('文件芯片可独立移除，硬禁路径以 rejected 原因明示', async () => {
    const fake = new FakeGoalLeadBridge();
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
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const textarea = await screen.findByLabelText('WALLA 消息');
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

  test('单条消息累计上限 20 项：第二次追加 6 项被拒绝且不产生超限芯片', async () => {
    const fake = new FakeGoalLeadBridge();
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

  test('清空草稿后迟到的暂存/选择/采纳响应不写回并交还宿主', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    const store = useAppStore.getState();

    let resolveStage!: (value: { items: Array<{ id: string; label: string; kind: 'file' }>; rejected: never[] }) => void;
    const stageSpy = vi.spyOn(fake, 'stageFileContext').mockImplementation(() =>
      new Promise(resolve => { resolveStage = resolve; }));
    const staged = store.stageFileContextPaths('draft', ['/tmp/late.md']);
    act(() => useAppStore.getState().clearFileContextsForScope('draft'));
    await act(async () => {
      resolveStage({ items: [{ id: 'late-stage', label: 'late.md', kind: 'file' }], rejected: [] });
      await staged;
    });
    expect(useAppStore.getState().fileContexts.draft?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-stage' }]);
    stageSpy.mockRestore();

    let resolvePick!: (value: { items: Array<{ id: string; label: string; kind: 'file' }>; rejected: never[] }) => void;
    const pickSpy = vi.spyOn(fake, 'pickLocalFiles').mockImplementation(() =>
      new Promise(resolve => { resolvePick = resolve; }));
    const picked = store.pickLocalFiles('draft', 'file');
    act(() => useAppStore.getState().clearFileContextsForScope('draft'));
    await act(async () => {
      resolvePick({ items: [{ id: 'late-pick', label: 'picked.md', kind: 'file' }], rejected: [] });
      await picked;
    });
    expect(useAppStore.getState().fileContexts.draft?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-pick' }]);
    pickSpy.mockRestore();

    let resolveAdopt!: (value: Array<{ id: string; label: string; kind: 'file' }>) => void;
    const adoptSpy = vi.spyOn(fake, 'adoptFileContext').mockImplementation(() =>
      new Promise(resolve => { resolveAdopt = resolve; }));
    const adopted = store.adoptFileContext('draft', ['handoff-id']);
    act(() => useAppStore.getState().clearFileContextsForScope('draft'));
    await act(async () => {
      resolveAdopt([{ id: 'late-adopt', label: 'handoff.md', kind: 'file' }]);
      await adopted;
    });
    expect(await adopted).toBe(false);
    expect(useAppStore.getState().fileContexts.draft?.items).toEqual([]);
    expect(fake.recordCalls('discardFileContext')).toContainEqual([{ id: 'late-adopt' }]);
    adoptSpy.mockRestore();
  });

  test('新建任务草稿可暂存文件 Context 并随首次发送透传', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountWorkbench(fake, null);
    await userEvent.click(screen.getByTestId('create-task'));
    await act(async () => {
      await useAppStore.getState().stageFileContextPaths('draft', ['/tmp/draft-notes.md']);
    });
    expect(await screen.findByText('draft-notes.md')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('任务消息'), '按草稿整理');
    await userEvent.click(screen.getByRole('button', { name: '发送' }));

    await waitFor(() => expect(fake.recordCalls('sendTaskMessage')).toHaveLength(1));
    const sent = fake.recordCalls('sendTaskMessage')[0]![0] as { stagedFileContextIds?: string[] };
    expect(sent.stagedFileContextIds).toHaveLength(1);
    expect(fake.stagedFileContexts.has(sent.stagedFileContextIds![0]!)).toBe(true);
  });

  test('灵动岛抽屉可拖入本地文件并随发送透传', async () => {
    const fake = new FakeGoalLeadBridge();
    configure(fake);
    await mountCompanion(fake);
    const drawer = await screen.findByLabelText('WALLA 灵动岛抽屉');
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
