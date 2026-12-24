import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test } from 'vitest';
import { CognitionPanel } from '../../src/renderer/workbench/CognitionPanel.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { await useAppStore.getState().refreshCognition(); });
  useAppStore.setState({ cognitionOpen: true, workspace: fake.workspace, agentState: fake.agentState });
  render(<CognitionPanel />);
  await waitFor(() => expect(useAppStore.getState().cognitionSettings).not.toBeNull());
}

function seedPreferences(fake: FakeWickBridge) {
  fake.cognitionSnapshot = {
    preferences: [
      { id: '11111111-1111-4111-8111-111111111111', scope: 'global', scopeKey: '', condition: '汇报进展',
        content: '汇报先给结论', origin: 'explicit', evidenceRefs: ['session:demo#turn:1'],
        expiresAt: null, version: 1, status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z' },
    ],
  };
}

test('个人偏好空态没有关注、主动提醒和整理入口，关闭后返回原页面', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  expect(screen.getByRole('heading', { name: '个人偏好' })).toBeInTheDocument();
  expect(screen.getByText('还没有个人偏好。')).toBeInTheDocument();
  expect(screen.queryByText(/推测|整理|关注|主动提醒|守约/)).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: '关闭个人偏好' }));
  expect(useAppStore.getState().cognitionOpen).toBe(false);
});

test('关闭开关保留已有偏好与出处，禁用新增、编辑和忘记', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  await mount(fake);
  await userEvent.click(screen.getByRole('checkbox', { name: '启用个人偏好' }));
  expect(fake.recordCalls('cognitionUpdateSettings').at(-1)?.[0]).toEqual({ enabled: false });
  expect(screen.getByRole('checkbox', { name: '启用个人偏好' })).not.toBeChecked();
  expect(screen.getByText('汇报先给结论')).toBeInTheDocument();
  expect(screen.getByText('[汇报进展]')).toBeInTheDocument();
  await userEvent.click(screen.getByText('出处'));
  expect(screen.getByText('session:demo#turn:1')).toBeInTheDocument();
  for (const button of screen.getAllByRole('button', { name: /^(新增偏好|编辑 |忘记 )/ })) {
    expect(button).toBeDisabled();
  }
  await userEvent.click(screen.getByRole('checkbox', { name: '启用个人偏好' }));
  expect(screen.getByRole('button', { name: '新增偏好' })).toBeEnabled();
});

test('新增、编辑和忘记全局偏好', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  await userEvent.click(screen.getByRole('button', { name: '新增偏好' }));
  await userEvent.type(screen.getByLabelText('偏好内容'), '汇报先给结论');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getByText('汇报先给结论')).toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction')[0]?.[0]).toMatchObject({
    action: 'remember', scope: 'global', content: '汇报先给结论',
  });

  await userEvent.click(screen.getByRole('button', { name: /编辑 汇报先给结论/ }));
  const editInput = screen.getByLabelText('偏好内容');
  await userEvent.clear(editInput);
  await userEvent.type(editInput, '汇报先给结论再给三条细节');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getByText('汇报先给结论再给三条细节')).toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction')[1]?.[0]).toMatchObject({
    action: 'correct', expectedVersion: 1, content: '汇报先给结论再给三条细节',
  });

  await userEvent.click(screen.getByRole('button', { name: /忘记 汇报先给结论再给三条细节/ }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('原始对话记录仍会保留');
  await userEvent.click(screen.getByRole('button', { name: '确认忘记' }));
  await waitFor(() => expect(screen.queryByText('汇报先给结论再给三条细节')).not.toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction')[2]?.[0]).toMatchObject({ action: 'retract', expectedVersion: 2 });
});

test('A05-2 版本冲突时刷新最新快照并给出非破坏性提示', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  await mount(fake);
  await userEvent.click(screen.getByRole('button', { name: /编辑 汇报先给结论/ }));
  const editInput = screen.getByLabelText('偏好内容');
  await userEvent.clear(editInput);
  await userEvent.type(editInput, '旧窗口的改写');
  // 对话已先写入新版本：面板持有的 expectedVersion 过期。
  fake.cognitionSnapshot.preferences[0] = {
    ...fake.cognitionSnapshot.preferences[0]!, content: '对话中已更新', version: 2,
    updatedAt: '2026-12-13T00:00:00.000Z',
  };
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getByRole('status'))
    .toHaveTextContent('偏好已在对话中更新，已为你刷新最新内容。'));
  expect(screen.getByText('对话中已更新')).toBeInTheDocument();
  expect(screen.queryByText('旧窗口的改写')).not.toBeInTheDocument();
});

test('写入出错保留草稿，取消后可以重新新增', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  fake.setNextCallError('cognitionApplyAction', { code: 'WICK_500', message: '保存失败，请重试。' });
  await userEvent.click(screen.getByRole('button', { name: '新增偏好' }));
  const input = screen.getByLabelText('偏好内容');
  expect(input).toHaveFocus();
  await userEvent.type(input, '汇报简短');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('保存失败，请重试。');
  expect(input).toHaveValue('汇报简短');
  await userEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByLabelText('偏好内容')).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '新增偏好' })).toBeEnabled();
});

test('A05-1 侧栏可切入/切出「个人偏好」且保留 Home 未发送草稿', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  act(() => {
    useAppStore.setState({ workspace: { ...fake.workspace, tasks: [] }, cognitionOpen: false });
  });
  const { WorkbenchView } = await import('../../src/renderer/workbench/WorkbenchView.tsx');
  render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  const draft = screen.getByPlaceholderText('告诉 Wick 你想做什么…');
  await userEvent.type(draft, '还没发送的草稿');
  await userEvent.click(screen.getByRole('button', { name: '个人偏好' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '个人偏好' })).toBeInTheDocument());
  expect(fake.recordCalls('cognitionInspect').length).toBeGreaterThan(0);
  await userEvent.click(screen.getByRole('button', { name: 'Wick · 专属对话' }));
  await waitFor(() => expect(screen.getByPlaceholderText('告诉 Wick 你想做什么…'))
    .toHaveValue('还没发送的草稿'));
});

test('A05-2 五十条以上偏好与长内容仍完整渲染', async () => {
  const fake = new FakeWickBridge();
  fake.cognitionSnapshot = {
    preferences: Array.from({ length: 56 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      scope: 'global' as const,
      scopeKey: '', condition: `场景 ${index}`,
      content: `第 ${index} 条长期偏好：${'很长的偏好细节'.repeat(30)}`.slice(0, 300),
      origin: 'explicit' as const,
      evidenceRefs: [`message:${index}`], expiresAt: null, version: 1,
      status: 'active' as const, createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    })),
  };
  await mount(fake);
  expect(screen.getByText(/第 55 条长期偏好/)).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^(编辑|忘记) / })).toHaveLength(112);
});

test('A05-1 已有任务草稿在切入/切出认知面板后仍保留', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '保留草稿' });
  uninstall = fake.installAsWindowGlobal();
  act(() => {
    useAppStore.setState({ workspace: fake.workspace, cognitionOpen: false });
  });
  const { WorkbenchView } = await import('../../src/renderer/workbench/WorkbenchView.tsx');
  render(<WorkbenchView selectedTaskId={task.id} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  const composer = await screen.findByLabelText('任务消息');
  await userEvent.type(composer, '已有任务但还没发送');
  await userEvent.click(screen.getByRole('button', { name: '个人偏好' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: '个人偏好' })).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: /保留草稿/ }));
  await waitFor(() => expect(screen.getByLabelText('任务消息')).toHaveValue('已有任务但还没发送'));
});

test('A05-1 面板打开时 workspace 同步会刷新认知投影，宿主导航会关闭面板', async () => {
  const fake = new FakeWickBridge();
  await mount(fake);
  const before = fake.recordCalls('cognitionInspect').length;
  await act(async () => { await useAppStore.getState().refreshWorkspace(); });
  await waitFor(() => expect(fake.recordCalls('cognitionInspect').length).toBeGreaterThan(before));
  act(() => { useAppStore.getState().clearNavigation(); });
  expect(useAppStore.getState().cognitionOpen).toBe(false);
});
