import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { CognitionPanel } from '../../src/renderer/workbench/CognitionPanel.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

let uninstall: (() => void) | undefined;
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge, onSelectTask = vi.fn()) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => { await useAppStore.getState().refreshCognition(); });
  useAppStore.setState({ cognitionOpen: true, workspace: fake.workspace, agentState: fake.agentState });
  const view = render(<CognitionPanel onSelectTask={onSelectTask} />);
  await waitFor(() => expect(useAppStore.getState().cognitionSettings).not.toBeNull());
  return { ...view, onSelectTask };
}

function seedPreferences(fake: FakeWickBridge) {
  fake.cognitionSnapshot = {
    preferences: [
      { id: '11111111-1111-4111-8111-111111111111', scope: 'global', scopeKey: '', condition: '汇报进展',
        content: '汇报先给结论', origin: 'explicit', evidenceRefs: ['session:demo#turn:1'],
        expiresAt: null, version: 1, status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-01T00:00:00.000Z' },
      { id: '22222222-2222-4222-8222-222222222222', scope: 'global', scopeKey: '', condition: '讲技术原理',
        content: '解释原理时给一个具体例子', origin: 'inferred', evidenceRefs: ['message:8'],
        expiresAt: null, version: 2, status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-02T00:00:00.000Z' },
    ],
    attentions: [],
    lastDreamReport: { status: 'committed', ranAt: '2026-12-12T09:00:00.000Z', processedTurns: 4,
      addedInferred: 1, narrowedCount: 0, expiredCount: 0, discardedByTombstone: 0 },
  };
}

test('A05-2 空态克制说明入口，明确与推测偏好及出处分开展示', async () => {
  const fake = new FakeWickBridge();
  const first = await mount(fake);
  expect(screen.getByRole('heading', { name: 'Wick 眼中的我' })).toBeInTheDocument();
  expect(screen.getByText('还没有记住任何偏好。')).toBeInTheDocument();
  expect(screen.getByText(/目前没有需要持续留意的事/)).toBeInTheDocument();
  expect(screen.getByText(/还没有运行过空闲整理/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /现在整理/ })).toBeEnabled();
  first.unmount();

  seedPreferences(fake);
  await mount(fake);
  expect(screen.getByText('你告诉我的')).toBeInTheDocument();
  expect(screen.getByText('我推测的')).toBeInTheDocument();
  expect(screen.getByText('汇报先给结论')).toBeInTheDocument();
  expect(screen.getByText('解释原理时给一个具体例子')).toBeInTheDocument();
  expect(screen.getByText('[汇报进展]')).toBeInTheDocument();
  await userEvent.click(screen.getAllByText('出处')[0]!);
  expect(screen.getByText('session:demo#turn:1')).toBeInTheDocument();
  expect(screen.getByText(/最近一次：已完成/)).toBeInTheDocument();
});

test('A05-2/A05-3 新增、编辑、撤回偏好并跳转关联任务', async () => {
  const fake = new FakeWickBridge();
  const task = fake.seedTask({ title: '阶段 A 验收' });
  fake.cognitionSnapshot.attentions = [{
    id: '33333333-3333-4333-8333-333333333333', summary: '周五前给出阶段 A 验收',
    dueAt: '2026-12-18T00:00:00.000Z', linkedTaskIds: [task.id], evidenceRef: 'session:demo#turn:2',
    version: 1, status: 'active', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z',
  }];
  const { onSelectTask } = await mount(fake);
  expect(screen.getByText(/截止 2026-12-18/)).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: '新增偏好' }));
  await userEvent.type(screen.getByLabelText('新偏好内容'), '汇报先给结论');
  await userEvent.type(screen.getByLabelText('新偏好条件'), '汇报进展');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(screen.getByText('汇报先给结论')).toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction')[0]?.[0]).toMatchObject({
    action: 'remember', scope: 'global', content: '汇报先给结论', condition: '汇报进展',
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

  await userEvent.click(screen.getByRole('button', { name: /移除 汇报先给结论再给三条细节/ }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('原始对话记录仍会保留');
  await userEvent.click(screen.getByRole('button', { name: '停止使用' }));
  await waitFor(() => expect(screen.queryByText('汇报先给结论再给三条细节')).not.toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction')[2]?.[0]).toMatchObject({ action: 'retract' });

  await userEvent.click(screen.getByRole('button', { name: /查看「阶段 A 验收」/ }));
  expect(onSelectTask).toHaveBeenCalledWith(task.id);
  await userEvent.click(screen.getByRole('button', { name: '已解决' }));
  await waitFor(() => expect(screen.queryByText('周五前给出阶段 A 验收')).not.toBeInTheDocument());
  expect(fake.recordCalls('cognitionApplyAction').at(-1)?.[0]).toMatchObject({
    action: 'resolve_attention', status: 'resolved', expectedVersion: 1,
  });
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

test('A05-4 现在整理展示结果与 409 忙碌提示，设置即时持久化', async () => {
  const fake = new FakeWickBridge();
  fake.agentState.catalog = [{
    id: 'fixture', name: '测试供应商', configured: true, authTypes: ['api_key'],
    models: [{ id: 'model', name: '轻量模型', thinkingLevels: ['low', 'medium'], supportsImage: false }],
  }];
  await mount(fake);

  await userEvent.click(screen.getByRole('button', { name: '现在整理' }));
  await waitFor(() => expect(screen.getByRole('status'))
    .toHaveTextContent('整理完成：新增 1 条，收窄 0 条，过期 0 条。'));

  fake.setNextCallError('cognitionTriggerDream', {
    code: 'WICK_409', message: '当前有任务正在执行或整理中，请稍后再试。',
  });
  await userEvent.click(screen.getByRole('button', { name: '现在整理' }));
  await waitFor(() => expect(screen.getByRole('alert'))
    .toHaveTextContent('当前有任务正在执行或整理中，请稍后再试。'));
  expect(screen.getByRole('button', { name: '现在整理' })).toBeEnabled();

  const dreamerSwitch = screen.getByRole('checkbox', { name: '开启空闲整理' });
  expect(dreamerSwitch).toBeChecked();
  await userEvent.click(dreamerSwitch);
  await waitFor(() => expect(fake.recordCalls('cognitionUpdateSettings').at(-1)?.[0])
    .toMatchObject({ dreamerEnabled: false }));
  expect(screen.getByRole('checkbox', { name: '开启空闲整理' })).not.toBeChecked();

  const threshold = screen.getByRole('combobox', { name: '空闲阈值' });
  await userEvent.click(threshold);
  await userEvent.click(await screen.findByRole('option', { name: '15 分钟' }));
  await waitFor(() => expect(fake.recordCalls('cognitionUpdateSettings').at(-1)?.[0])
    .toMatchObject({ idleThresholdMinutes: 15 }));

  await userEvent.click(screen.getByRole('combobox', { name: '整理模型' }));
  await userEvent.click(await screen.findByRole('option', { name: '测试供应商 · 轻量模型' }));
  await waitFor(() => expect(fake.recordCalls('cognitionUpdateSettings').at(-1)?.[0])
    .toMatchObject({ dreamerModel: { provider: 'fixture', model: 'model', thinkingLevel: 'low' } }));
  expect(screen.getByRole('combobox', { name: '整理模型' })).toHaveTextContent('测试供应商 · 轻量模型');
});

test('A05-1 侧栏可切入/切出「Wick 眼中的我」且保留 Home 未发送草稿', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  act(() => {
    useAppStore.setState({ workspace: { ...fake.workspace, tasks: [] }, cognitionOpen: false });
  });
  const { WorkbenchView } = await import('../../src/renderer/workbench/WorkbenchView.tsx');
  render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  const draft = screen.getByPlaceholderText('告诉 Wick 你想做什么…');
  await userEvent.type(draft, '还没发送的草稿');
  await userEvent.click(screen.getByRole('button', { name: 'Wick 眼中的我' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Wick 眼中的我' })).toBeInTheDocument());
  expect(fake.recordCalls('cognitionInspect').length).toBeGreaterThan(0);
  await userEvent.click(screen.getByRole('button', { name: 'Wick · 专属对话' }));
  await waitFor(() => expect(screen.getByPlaceholderText('告诉 Wick 你想做什么…'))
    .toHaveValue('还没发送的草稿'));
});

test('A05-2「清空推测」只移除推测条目，保留明确偏好并逐条走撤回入口', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  fake.cognitionSnapshot.preferences.push({
    id: '44444444-4444-4444-8444-444444444444', scope: 'global', scopeKey: '', condition: '长文阅读',
    content: '先给目录再展开', origin: 'inferred', evidenceRefs: ['message:9'],
    expiresAt: null, version: 1, status: 'active', createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z',
  });
  await mount(fake);
  await userEvent.click(screen.getByRole('button', { name: '清空推测' }));
  expect(screen.getByRole('alertdialog')).toHaveTextContent('「你明确告诉我的」偏好不受影响');
  await userEvent.click(screen.getAllByRole('button', { name: '清空推测' }).at(-1)!);
  await waitFor(() => expect(screen.queryByText('解释原理时给一个具体例子')).not.toBeInTheDocument());
  expect(screen.queryByText('先给目录再展开')).not.toBeInTheDocument();
  expect(screen.getByText('汇报先给结论')).toBeInTheDocument();
  expect(screen.getByRole('status')).toHaveTextContent('已清空 2 条推测偏好，原对话记录仍保留。');
  const retracts = fake.recordCalls('cognitionApplyAction')
    .map(args => args[0] as { action: string });
  expect(retracts.filter(item => item.action === 'retract')).toHaveLength(2);
});

test('A05-2 清空推测部分失败时保留失败条目并给出聚合错误', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  fake.cognitionSnapshot.preferences.push({
    id: '44444444-4444-4444-8444-444444444444', scope: 'global', scopeKey: '', condition: '长文阅读',
    content: '先给目录再展开', origin: 'inferred', evidenceRefs: ['message:9'],
    expiresAt: null, version: 1, status: 'active', createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z',
  });
  await mount(fake);
  const original = fake.cognitionApplyAction.bind(fake);
  let attempts = 0;
  vi.spyOn(fake, 'cognitionApplyAction').mockImplementation(async command => {
    attempts += 1;
    if (attempts === 1) {
      return { ok: false, code: 'not_found', message: '找不到这条偏好。',
        snapshot: structuredClone(fake.cognitionSnapshot) };
    }
    return original(command);
  });
  await userEvent.click(screen.getByRole('button', { name: '清空推测' }));
  await userEvent.click(screen.getAllByRole('button', { name: '清空推测' }).at(-1)!);
  await waitFor(() => expect(screen.getByRole('alert'))
    .toHaveTextContent('已清空 1 条推测偏好，1 条未完成，请重试。'));
  expect(screen.getByText('解释原理时给一个具体例子')).toBeInTheDocument();
  expect(screen.queryByText('先给目录再展开')).not.toBeInTheDocument();
});

test('A05-2 五十条以上偏好与长内容仍完整渲染且提供清空推测入口', async () => {
  const fake = new FakeWickBridge();
  fake.cognitionSnapshot = {
    preferences: Array.from({ length: 56 }, (_, index) => ({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      scope: index % 7 === 0 ? 'temporary' as const : 'global' as const,
      scopeKey: '', condition: `场景 ${index}`,
      content: `第 ${index} 条长期偏好：${'很长的偏好细节'.repeat(30)}`.slice(0, 300),
      origin: index % 3 === 0 ? 'inferred' as const : 'explicit' as const,
      evidenceRefs: [`message:${index}`], expiresAt: null, version: 1,
      status: 'active' as const, createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    })),
    attentions: [],
    lastDreamReport: null,
  };
  await mount(fake);
  expect(screen.getByText(/第 55 条长期偏好/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '清空推测' })).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^(编辑|移除) / })).toHaveLength(112);
});

test('A05-1 新任务草稿在切入/切出认知面板后仍保留', async () => {
  const fake = new FakeWickBridge();
  uninstall = fake.installAsWindowGlobal();
  act(() => {
    useAppStore.setState({ workspace: { ...fake.workspace, tasks: [] }, cognitionOpen: false });
  });
  const { WorkbenchView } = await import('../../src/renderer/workbench/WorkbenchView.tsx');
  render(<WorkbenchView selectedTaskId={null} onSelectTask={() => {}} onOpenSettings={() => {}} />);
  await userEvent.click(screen.getByTestId('create-task'));
  const composer = screen.getByLabelText('任务消息');
  await userEvent.type(composer, '新建任务但还没发送');
  await userEvent.click(screen.getByRole('button', { name: 'Wick 眼中的我' }));
  await waitFor(() => expect(screen.getByRole('heading', { name: 'Wick 眼中的我' })).toBeInTheDocument());
  await userEvent.click(screen.getByRole('button', { name: 'Wick · 专属对话' }));
  await waitFor(() => expect(screen.getByLabelText('任务消息')).toHaveValue('新建任务但还没发送'));
});

test('A05-2 编辑 project 偏好的范围标识会随 correct 提交', async () => {
  const fake = new FakeWickBridge();
  fake.cognitionSnapshot.preferences = [{
    id: '55555555-5555-4555-8555-555555555555', scope: 'project', scopeKey: 'Wick',
    condition: '汇报进展', content: '先给结论', origin: 'explicit', evidenceRefs: [],
    expiresAt: null, version: 1, status: 'active', createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  }];
  await mount(fake);
  await userEvent.click(screen.getByRole('button', { name: /编辑 先给结论/ }));
  const scopeKey = screen.getByLabelText('范围标识');
  await userEvent.clear(scopeKey);
  await userEvent.type(scopeKey, 'Other');
  await userEvent.click(screen.getByRole('button', { name: '保存' }));
  await waitFor(() => expect(fake.recordCalls('cognitionApplyAction').at(-1)?.[0])
    .toMatchObject({ action: 'correct', scope: 'project', scopeKey: 'Other' }));
});

test('A05-2 清空推测失败时显示 store 错误而不是静默吞掉', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  await mount(fake);
  fake.setNextCallError('cognitionApplyAction', { code: 'WICK_500', message: '清空推测失败，请重试。' });
  await userEvent.click(screen.getByRole('button', { name: '清空推测' }));
  await userEvent.click(screen.getAllByRole('button', { name: '清空推测' }).at(-1)!);
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('清空推测失败，请重试。'));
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

test('A05-2 来源筛选可单独查看推测偏好，清空入口随组可见', async () => {
  const fake = new FakeWickBridge();
  seedPreferences(fake);
  await mount(fake);
  await userEvent.click(screen.getByRole('tab', { name: /我推测的/ }));
  expect(screen.queryByText('汇报先给结论')).not.toBeInTheDocument();
  expect(screen.getByText('解释原理时给一个具体例子')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: '清空推测' })).toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: /你告诉我的/ }));
  expect(screen.getByText('汇报先给结论')).toBeInTheDocument();
  expect(screen.queryByText('解释原理时给一个具体例子')).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('tab', { name: /全部/ }));
  expect(screen.getByText('汇报先给结论')).toBeInTheDocument();
  expect(screen.getByText('解释原理时给一个具体例子')).toBeInTheDocument();
});

function mcpServer(over: Partial<import('../../src/mcp/mcp-contract.ts').McpServerView> = {}): import('../../src/mcp/mcp-contract.ts').McpServerView {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    name: 'Fixture MCP',
    slug: 'fixture',
    transport: { transport: 'stdio', command: 'node', args: ['server.mjs'], cwd: null },
    envKeys: [], headerKeys: [], enabled: true, status: 'trusted', connected: false,
    error: null, fingerprint: 'f'.repeat(64), trustedAt: '2026-12-01T00:00:00.000Z',
    tools: [
      { name: 'read_today', description: '读取今天的事项', readOnly: true, destructive: false, enabled: true },
      { name: 'write_note', description: '写入笔记', readOnly: false, destructive: true, enabled: true },
      { name: 'disabled_read', description: '被停用的只读工具', readOnly: true, destructive: false, enabled: false },
    ],
    ...over,
  };
}

function seedProactivity(fake: FakeWickBridge) {
  const now = Date.now();
  fake.proactivitySnapshot = {
    generatedAt: new Date(now).toISOString(),
    settings: {
      enabled: true,
      sources: { internalTasks: true, commitments: true, externalMcp: false },
      maxGateCallsPerDay: 12, gateCallsToday: 3,
      mcpSources: [{
        id: '99999999-9999-4999-8999-999999999999',
        serverId: '11111111-1111-4111-8111-111111111111',
        toolName: 'read_today', arguments: { query: 'today' }, category: 'external_signal',
        label: '今日待办源', enabled: false, pollIntervalMinutes: 30,
      }],
    },
    activeOffers: [],
    activeCommitments: [{
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', summary: '九点半复查登录材料',
      condition: '两份材料的登录方式仍然不一致', entityRefs: [], taskId: null,
      checkAt: new Date(now + 3_600_000).toISOString(), expiresAt: new Date(now + 7_200_000).toISOString(),
      status: 'pending', resultSummary: null, createdAt: new Date(now).toISOString(),
      updatedAt: new Date(now).toISOString(),
    }],
    activeMutes: [
      { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', scopeKind: 'category', scopeKey: 'review',
        label: '审阅提醒', expiresAt: new Date(now + 24 * 3_600_000).toISOString(),
        createdAt: new Date(now).toISOString(), revokedAt: null },
      { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', scopeKind: 'entity', scopeKey: 'task:login',
        label: '登录材料', expiresAt: null, createdAt: new Date(now).toISOString(), revokedAt: null },
    ],
    settledCommitments: [
      { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', summary: '昨晚核对构建', condition: '构建仍然失败',
        entityRefs: [], taskId: null, checkAt: new Date(now - 7_200_000).toISOString(),
        expiresAt: new Date(now - 3_600_000).toISOString(), status: 'resolved_silently',
        resultSummary: '构建已恢复', createdAt: new Date(now - 86_400_000).toISOString(),
        updatedAt: new Date(now - 7_200_000).toISOString() },
      { id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee', summary: '查询发布会结果', condition: '出现最终名单',
        entityRefs: [], taskId: null, checkAt: new Date(now - 7_200_000).toISOString(),
        expiresAt: new Date(now - 3_600_000).toISOString(), status: 'expired_missed',
        resultSummary: '已超过守约有效期，静默失效。', createdAt: new Date(now - 86_400_000).toISOString(),
        updatedAt: new Date(now - 3_600_000).toISOString() },
    ],
  };
  fake.proactivitySettings = {
    version: 1, enabled: true,
    sources: { internalTasks: true, commitments: true, externalMcp: false },
    maxGateCallsPerDay: 12, mcpSources: fake.proactivitySnapshot.settings.mcpSources,
  };
  fake.mcpState = {
    servers: [mcpServer(), mcpServer({
      id: '22222222-2222-4222-8222-222222222222', name: '未验证 MCP', slug: 'pending',
      enabled: false, status: 'unverified', fingerprint: null, tools: [],
    })],
    activeTools: 3, maxActiveTools: 40, limitReached: false, configError: null,
  };
}

test('未配置只读工具时隐藏外部轮询，仍能管理任务与守约', async () => {
  await mount(new FakeWickBridge());
  expect(await screen.findByRole('checkbox', { name: '守约到期提醒' })).toBeChecked();
  expect(screen.queryByTestId('mcp-source-list')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: '外部只读 MCP 信号源' })).not.toBeInTheDocument();
});

test('C07-1 守约与主动提醒分区展示承诺、静音、来源与预算，并连通取消/撤销/设置', async () => {
  const fake = new FakeWickBridge();
  seedProactivity(fake);
  await mount(fake);
  await waitFor(() => expect(screen.getByTestId('proactivity-section')).toBeInTheDocument());

  expect(screen.getByTestId('commitment-list')).toHaveTextContent('九点半复查登录材料');
  expect(screen.getByTestId('commitment-list')).toHaveTextContent('条件：两份材料的登录方式仍然不一致');
  expect(screen.getByTestId('commitment-list')).toHaveTextContent(/检查 .+ · 截止 .+/);
  expect(screen.getByTestId('commitment-list')).toHaveTextContent('等待检查');
  expect(screen.getByTestId('commitment-list')).toHaveTextContent('已静默归档');
  expect(screen.getByTestId('commitment-list')).toHaveTextContent('结果：构建已恢复');
  expect(screen.getByTestId('commitment-list')).toHaveTextContent('已错过');

  expect(screen.getByTestId('mute-rule-list')).toHaveTextContent('审阅提醒');
  expect(screen.getByTestId('mute-rule-list')).toHaveTextContent('剩余约 24 小时');
  expect(screen.getByTestId('mute-rule-list')).toHaveTextContent('登录材料');
  expect(screen.getByTestId('mute-rule-list')).toHaveTextContent('永久');

  expect(screen.queryByTestId('proactivity-tier-toggle')).not.toBeInTheDocument();
  expect(screen.queryByRole('checkbox', { name: 'Dreamer 候选' })).not.toBeInTheDocument();
  expect(screen.getByText('今日已用 3 / 12 次', { exact: false })).toBeInTheDocument();
  expect(screen.getByRole('checkbox', { name: '内部任务提醒' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: '守约到期提醒' })).toBeChecked();
  const external = screen.getByRole('checkbox', { name: '外部只读 MCP 信号源' });
  expect(external).not.toBeChecked();

  expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('今日待办源');
  expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('已暂停');
  expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('每 30 分钟');

  await userEvent.click(external);
  await waitFor(() => expect(fake.recordCalls('proactivityUpdateSettings').at(-1)?.[0])
    .toEqual({ sources: { externalMcp: true } }));
  await waitFor(() => expect(external).toBeChecked());
  await userEvent.click(external);
  await waitFor(() => expect(external).not.toBeChecked());

  await userEvent.click(screen.getByRole('checkbox', { name: '开启主动提醒' }));
  await waitFor(() => expect(fake.recordCalls('proactivityUpdateSettings').at(-1)?.[0]).toMatchObject({ enabled: false }));

  await userEvent.click(screen.getByRole('button', { name: /取消守约 九点半复查登录材料/ }));
  await waitFor(() => expect(fake.recordCalls('proactivityCancelCommitment').at(-1)?.[0])
    .toMatchObject({ commitmentId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }));
  await waitFor(() => expect(screen.getByTestId('commitment-list')).not.toHaveTextContent('九点半复查登录材料'));

  await userEvent.click(screen.getByRole('button', { name: /撤销静音 审阅提醒/ }));
  await waitFor(() => expect(fake.recordCalls('proactivityRevokeMute').at(-1)?.[0])
    .toMatchObject({ muteId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' }));
  await waitFor(() => expect(screen.getByTestId('mute-rule-list')).not.toHaveTextContent('审阅提醒'));
});

test('C07-1 已提醒守约仍可取消，Rug Pull 暂停信号源显示待重新信任', async () => {
  const fake = new FakeWickBridge();
  seedProactivity(fake);
  fake.proactivitySnapshot.activeCommitments = [{
    ...fake.proactivitySnapshot.activeCommitments[0]!,
    id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
    summary: '已提醒的守约',
    status: 'offered',
    resultSummary: '两份材料仍然不一致',
  }];
  const retrustServerId = '33333333-3333-4333-8333-333333333333';
  fake.mcpState = {
    ...fake.mcpState,
    servers: [
      ...fake.mcpState.servers,
      mcpServer({
        id: retrustServerId, name: '漂移 MCP', slug: 'drift', status: 'retrust_required',
      }),
    ],
  };
  fake.proactivitySnapshot.settings.mcpSources = [{
    id: '88888888-8888-4888-8888-888888888888',
    serverId: retrustServerId,
    toolName: 'read_today',
    arguments: {},
    category: 'external_signal',
    label: '漂移信号源',
    enabled: false,
    pollIntervalMinutes: 30,
  }];
  await mount(fake);
  await waitFor(() => expect(screen.getByTestId('proactivity-section')).toBeInTheDocument());
  await waitFor(() => expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('待重新信任'));

  const cancel = screen.getByRole('button', { name: /取消守约 已提醒的守约/ });
  await userEvent.click(cancel);
  await waitFor(() => expect(fake.recordCalls('proactivityCancelCommitment').at(-1)?.[0])
    .toMatchObject({ commitmentId: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }));
  await waitFor(() => expect(screen.getByTestId('commitment-list')).not.toHaveTextContent('已提醒的守约'));
});

test('C07-1 只读 MCP 信号源只列已信任只读工具，静态 JSON 校验并透传 400/403', async () => {
  const fake = new FakeWickBridge();
  seedProactivity(fake);
  fake.proactivitySnapshot.settings.mcpSources = [];
  fake.proactivitySettings.mcpSources = [];
  await mount(fake);
  await waitFor(() => expect(screen.getByTestId('mcp-source-list')).toBeInTheDocument());

  await userEvent.click(screen.getByRole('button', { name: '新增信号源' }));
  await userEvent.click(screen.getByRole('combobox', { name: '信号源 Server' }));
  expect(await screen.findByRole('option', { name: 'Fixture MCP' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: '未验证 MCP' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('option', { name: 'Fixture MCP' }));

  await userEvent.click(screen.getByRole('combobox', { name: '只读工具' }));
  expect(await screen.findByRole('option', { name: 'read_today' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'write_note' })).not.toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'disabled_read' })).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole('option', { name: 'read_today' }));

  await userEvent.type(screen.getByLabelText('信号源名称'), '今日待办源');
  const category = screen.getByLabelText('信号源类别');
  await userEvent.clear(category);
  await userEvent.type(category, 'external_signal');
  const interval = screen.getByLabelText('轮询间隔（分钟）');
  await userEvent.clear(interval);
  await userEvent.type(interval, '30');
  const args = screen.getByLabelText('只读参数 JSON');
  fireEvent.change(args, { target: { value: '{"query":"today"}' } });
  await userEvent.click(screen.getByRole('button', { name: '保存信号源' }));

  await waitFor(() => expect(fake.recordCalls('proactivityUpdateSettings').at(-1)?.[0])
    .toMatchObject({
      mcpSources: [{
        serverId: '11111111-1111-4111-8111-111111111111',
        toolName: 'read_today',
        arguments: { query: 'today' },
        category: 'external_signal',
        label: '今日待办源',
        enabled: true,
        pollIntervalMinutes: 30,
      }],
    }));
  await waitFor(() => expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('今日待办源'));
  expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('已暂停');
  await userEvent.click(screen.getByRole('checkbox', { name: '外部只读 MCP 信号源' }));
  await waitFor(() => expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('轮询中'));
  await userEvent.click(screen.getByRole('checkbox', { name: '开启主动提醒' }));
  await waitFor(() => expect(screen.getByTestId('mcp-source-list')).toHaveTextContent('已暂停'));

  // 静态 JSON 必须是对象：格式错误在本地拦截，不发 IPC。
  const callsBeforeBadJson = fake.recordCalls('proactivityUpdateSettings').length;
  await userEvent.click(screen.getByRole('button', { name: '新增信号源' }));
  await userEvent.type(screen.getByLabelText('信号源名称'), '坏参数源');
  await userEvent.type(screen.getByLabelText('信号源类别'), 'external_signal');
  const badArgs = screen.getByLabelText('只读参数 JSON');
  fireEvent.change(badArgs, { target: { value: '{bad' } });
  await userEvent.click(screen.getByRole('button', { name: '保存信号源' }));
  expect(await screen.findByText(/参数必须是 JSON 对象/)).toBeInTheDocument();
  expect(fake.recordCalls('proactivityUpdateSettings')).toHaveLength(callsBeforeBadJson);

  // 宿主 403 必须原样上屏，而不是静默吞掉。
  fireEvent.change(badArgs, { target: { value: '{}' } });
  fake.setNextCallError('proactivityUpdateSettings', {
    code: 'WICK_403', message: '该 MCP 工具未被声明为只读，已拒绝。',
  });
  await userEvent.click(screen.getByRole('button', { name: '保存信号源' }));
  await waitFor(() => expect(screen.getByRole('alert'))
    .toHaveTextContent('该 MCP 工具未被声明为只读，已拒绝。'));
});

test('C07-1 无静音规则时文案区分「先不用」与按类别静音', async () => {
  const fake = new FakeWickBridge();
  seedProactivity(fake);
  fake.proactivitySnapshot = { ...fake.proactivitySnapshot, activeMutes: [] };
  await mount(fake);
  await waitFor(() => expect(screen.getByTestId('mute-rule-list')).toBeInTheDocument());
  expect(screen.getByTestId('mute-rule-list'))
    .toHaveTextContent('请缨卡片「···」菜单里可按类别限时或永久静音；「先不用」只收起本次提醒。');
});
