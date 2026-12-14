import { act, render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import type { TaskDetail } from '../../src/storage/workspace-contract.ts';
import { ArtifactGallery } from '../../src/renderer/workbench/ArtifactGallery.tsx';
import { FakeGoalLeadBridge } from './helpers/fake-bridge.ts';

const at = '2026-01-01T00:00:00.000Z';
let uninstall: (() => void) | undefined;

afterEach(() => {
  uninstall?.(); uninstall = undefined;
});

async function seedGallery(fake: FakeGoalLeadBridge): Promise<TaskDetail> {
  const id = crypto.randomUUID();
  const sessionId = crypto.randomUUID();
  const runId = crypto.randomUUID();
  fake.seedTask({ id, primarySessionId: sessionId, title: '产物面板', status: 'succeeded' }, {
    runs: [{
      id: runId, agentId: sessionId, senderAgentId: null, status: 'succeeded',
      text: '请求', result: '回复', error: null, startedAt: at, finishedAt: at,
    }],
    events: [
      {
        id: 1, agentId: sessionId, runId, at, kind: 'status', text: '采集截图', exitCode: 0,
        browserAction: {
          name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed',
          summary: '已观察任务页面', screenshot: 'gallery.png',
        },
      },
      {
        id: 2, agentId: sessionId, runId, at, kind: 'status', text: '写入受管产物', exitCode: 0,
        localFileAction: {
          action: 'write', outcome: 'completed', scope: 'artifact', path: 'artifact.md', sizeBytes: 12,
          summary: '写入 artifact.md',
        },
      },
      {
        id: 3, agentId: sessionId, runId, at, kind: 'status', text: '修改授权文件', exitCode: 0,
        localFileAction: {
          action: 'edit', outcome: 'completed', scope: 'grant',
          absolutePath: '/Users/test/Projects/demo/notes.md', backupId: 'abcdef0123456789',
          sizeBytes: 24, summary: '编辑 notes.md',
        },
      },
      {
        id: 4, agentId: sessionId, runId, at, kind: 'status', text: '移入废纸篓', exitCode: 0,
        localFileAction: {
          action: 'trash', outcome: 'completed', scope: 'grant',
          absolutePath: '/Users/test/Projects/demo/old.md', summary: '删除 old.md',
        },
      },
    ],
  });
  fake.screenshots.set('gallery.png', 'data:image/png;base64,iVBORw0KGgo=');
  return fake.getTask({ taskId: id });
}

test('ArtifactGallery 同时展示截图、受管新文件与已修改授权文件，排除已删除项', async () => {
  const fake = new FakeGoalLeadBridge();
  const detail = await seedGallery(fake);
  uninstall = fake.installAsWindowGlobal();
  render(<ArtifactGallery detail={detail} />);

  expect(await screen.findByRole('img', { name: '任务截图' })).toBeInTheDocument();
  expect(screen.getAllByText('artifact.md').length).toBeGreaterThan(0);
  expect(screen.getByText('/Users/test/Projects/demo/notes.md')).toBeInTheDocument();
  expect(screen.queryByText('old.md')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '恢复 notes.md 的改前版本' })).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: /恢复 artifact\.md/ })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '在访达中显示 artifact.md' }));
  expect(fake.recordCalls('revealLocalPath')).toEqual([[
    { taskId: detail.task.id, path: 'artifact.md', mode: 'reveal' },
  ]]);

  await userEvent.click(screen.getByRole('button', { name: '快速预览 notes.md' }));
  expect(fake.recordCalls('revealLocalPath').at(-1)).toEqual([
    { taskId: detail.task.id, path: '/Users/test/Projects/demo/notes.md', mode: 'open' },
  ]);
});

test('一键恢复改前版本调用备份 IPC 并给出清晰反馈', async () => {
  const fake = new FakeGoalLeadBridge();
  const detail = await seedGallery(fake);
  uninstall = fake.installAsWindowGlobal();
  render(<ArtifactGallery detail={detail} />);

  await userEvent.click(await screen.findByRole('button', { name: '恢复 notes.md 的改前版本' }));
  expect(fake.restoredBackups).toEqual([{ taskId: detail.task.id, backupId: 'abcdef0123456789' }]);
  expect(await screen.findByText('已恢复 notes.md 的改前版本。')).toBeInTheDocument();
});

test('切换任务后迟到的恢复反馈不落到新任务，忙碌态也随任务重置', async () => {
  const fake = new FakeGoalLeadBridge();
  const detail = await seedGallery(fake);
  let resolveRestore!: (value: { path: string; sizeBytes: number; restoredAt: string }) => void;
  const restore = vi.spyOn(fake, 'restoreFileBackup').mockImplementation(() =>
    new Promise(resolve => { resolveRestore = resolve; }));
  uninstall = fake.installAsWindowGlobal();
  const view = render(<ArtifactGallery detail={detail} />);

  await userEvent.click(await screen.findByRole('button', { name: '恢复 notes.md 的改前版本' }));
  expect(screen.getByRole('button', { name: '恢复 notes.md 的改前版本' })).toBeDisabled();

  const second = fake.seedTask({ title: '第二个任务' }, {
    events: [{
      id: 9, agentId: detail.task.primarySessionId, runId: 'run-2', at, kind: 'status', text: '修改 second.md', exitCode: 0,
      localFileAction: {
        action: 'edit', outcome: 'completed', scope: 'grant',
        absolutePath: '/Users/test/Projects/demo/second.md', backupId: '1234567890abcdef',
        sizeBytes: 8, summary: '编辑 second.md',
      },
    }],
  });
  const secondDetail = await fake.getTask({ taskId: second.id });
  view.rerender(<ArtifactGallery detail={secondDetail} />);
  expect(screen.getByRole('button', { name: '恢复 second.md 的改前版本' })).toBeEnabled();

  await act(async () => {
    resolveRestore({ path: '/Users/test/Projects/demo/notes.md', sizeBytes: 12, restoredAt: new Date().toISOString() });
  });
  expect(screen.queryByText('已恢复 notes.md 的改前版本。')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '恢复 second.md 的改前版本' })).toBeEnabled();
  restore.mockRestore();
});

test('恢复失败时显示可操作的错误而不是静默失败', async () => {
  const fake = new FakeGoalLeadBridge();
  const detail = await seedGallery(fake);
  fake.setNextCallError('restoreFileBackup', {
    code: 'GOALLEAD_403', message: '备份目标已不在有效文件夹授权范围内。',
  });
  uninstall = fake.installAsWindowGlobal();
  render(<ArtifactGallery detail={detail} />);

  await userEvent.click(await screen.findByRole('button', { name: '恢复 notes.md 的改前版本' }));
  expect(await screen.findByText('备份目标已不在有效文件夹授权范围内。')).toBeInTheDocument();
});
