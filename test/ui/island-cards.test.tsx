import type { ReactElement } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, describe, expect, test, vi } from 'vitest';
import type { PlanEvent } from '../../src/storage/domain.ts';
import type { TaskSummary } from '../../src/storage/workspace-contract.ts';
import type { ProjectedOfferCard } from '../../src/electron/island-projector.ts';
import { IslandApprovalCard } from '../../src/renderer/companion/IslandApprovalCard.tsx';
import { IslandDeliveryCard } from '../../src/renderer/companion/IslandDeliveryCard.tsx';
import { IslandOfferCard } from '../../src/renderer/companion/IslandOfferCard.tsx';
import { IslandQuickLook } from '../../src/renderer/companion/IslandQuickLook.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

function plan(summary: string, planId = crypto.randomUUID()): PlanEvent {
  return {
    planId,
    revision: 1,
    change: 'minor',
    summary,
    details: `${summary}详情`,
    reason: '测试原因',
    basis: '测试依据',
    phase: 'proposed',
  };
}

function reviewSummary() {
  const primarySessionId = crypto.randomUUID();
  return {
    primarySessionId,
    latestRun: {
      id: crypto.randomUUID(),
      agentId: primarySessionId,
      senderAgentId: null,
      status: 'failed' as const,
      text: '核对',
      result: null,
      error: '响应丢失',
      startedAt: at(0),
      finishedAt: at(0),
    },
    browserOutcomeUncertain: true,
  } satisfies Partial<TaskSummary>;
}

let uninstall: (() => void) | undefined;
let unsubscribe: (() => void) | undefined;

afterEach(() => {
  unsubscribe?.();
  uninstall?.();
  unsubscribe = undefined;
  uninstall = undefined;
  useAppStore.getState().resetForTest();
});

async function mount(fake: FakeWickBridge, ui: ReactElement) {
  uninstall = fake.installAsWindowGlobal();
  await act(async () => {
    unsubscribe = await useAppStore.getState().bootstrap();
  });
  return render(ui);
}

function markUnread(fake: FakeWickBridge, taskId: string) {
  act(() => {
    fake.companionState.unreadTaskIds = [taskId];
    fake.emitCompanionEvent({ kind: 'state', state: structuredClone(fake.companionState) });
  });
}

function projectedOffer(fake: FakeWickBridge): ProjectedOfferCard {
  const card = fake.companionState.projection.focusCard;
  if (card?.kind !== 'offer') throw new Error('测试预设未投影出请缨卡');
  return card.offer;
}

describe('IslandApprovalCard', () => {
  test('每次只显示一张 FIFO 待办，排除 Home 与归档任务并支持翻页及方案应答', async () => {
    const fake = new FakeWickBridge();
    const home = fake.seedTask({
      title: 'Home 方案',
      updatedAt: at(0),
      pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: plan('Home 摘要') }],
    });
    fake.seedTask({
      title: '归档方案',
      updatedAt: at(1),
      archivedAt: at(2),
      pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: plan('归档摘要') }],
    });
    fake.seedTask({
      title: '方案甲',
      updatedAt: at(2),
      pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: plan('方案甲摘要') }],
    });
    const second = fake.seedTask({
      title: '方案乙',
      updatedAt: at(3),
      pending: [{ sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: plan('方案乙摘要') }],
    });
    fake.companionState.homeTaskId = home.id;
    const onDirty = vi.fn();

    await mount(fake, <IslandApprovalCard onDraftDirtyChange={onDirty} />);

    expect(screen.getAllByTestId('island-approval-card')).toHaveLength(1);
    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    expect(screen.getByText('方案甲')).toBeInTheDocument();
    expect(screen.queryByText('Home 方案')).not.toBeInTheDocument();
    expect(screen.queryByText('归档方案')).not.toBeInTheDocument();
    expect(onDirty).toHaveBeenLastCalledWith(false);
    expect(fake.recordCalls('setCompanionDraftDirty')).toHaveLength(0);
    expect(screen.getByRole('button', { name: '下一条待处理' })).toHaveClass('island-queue-button');

    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(screen.getByText('方案乙')).toBeInTheDocument();
    const expand = screen.getByRole('button', { name: '在工作台展开' });
    expect(expand.closest('header')).not.toBeNull();
    await userEvent.click(expand);
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: second.id }]);
    expect(fake.recordCalls('respondToTaskPlan')).toHaveLength(0);
    await userEvent.click(screen.getByRole('button', { name: '暂不采用' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([
      expect.objectContaining({ accepted: false, revision: 1 }),
    ]));

    await waitFor(() => expect(screen.getByText('方案甲')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: '接受方案' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskPlan').at(-1)).toEqual([
      expect.objectContaining({ accepted: true, revision: 1 }),
    ]));
  });

  test('防误点：查看任务 A 审批卡期间新到达更早时间戳或高危任务 B 审批时不换卡，仅在 A 处理后推进', async () => {
    const fake = new FakeWickBridge();
    const approvalAId = crypto.randomUUID();
    const approvalBId = crypto.randomUUID();
    const taskA = fake.seedTask({
      title: '任务 A',
      updatedAt: at(10),
      status: 'waiting',
      pending: [{
        sessionId: crypto.randomUUID(),
        agentName: 'Wick',
        request: null,
        plan: null,
        approval: {
          approvalId: approvalAId,
          phase: 'requested',
          capability: 'command',
          actionSummary: '执行任务 A 命令',
          targetApp: 'Terminal',
          riskReason: '写入工作目录',
        },
      }],
    });
    await mount(fake, <IslandApprovalCard />);
    expect(screen.getByText('任务 A')).toBeInTheDocument();
    expect(screen.getByText('执行任务 A 命令')).toBeInTheDocument();

    // 即使新到达的 taskB updatedAt 更早，当前正在查看的任务 A 审批卡绝不得被偷换
    const taskB = fake.seedTask({
      title: '任务 B',
      updatedAt: at(1),
      status: 'waiting',
      pending: [{
        sessionId: crypto.randomUUID(),
        agentName: 'Wick',
        request: null,
        plan: null,
        approval: {
          approvalId: approvalBId,
          phase: 'requested',
          capability: 'command',
          actionSummary: '执行任务 B 高危命令',
          targetApp: 'Terminal',
          riskReason: '不可逆修改',
        },
      }],
    });
    await act(async () => {
      await useAppStore.getState().refreshWorkspace();
    });
    expect(screen.getByText('任务 A')).toBeInTheDocument();
    expect(screen.getByText('执行任务 A 命令')).toBeInTheDocument();
    expect(screen.queryByText('执行任务 B 高危命令')).not.toBeInTheDocument();

    // 批准任务 A 后，焦点顺延到任务 B
    fake.workspace.tasks = fake.workspace.tasks.map(item =>
      item.id === taskA.id ? { ...item, status: 'running', pending: [] } : item);
    await act(async () => {
      await useAppStore.getState().refreshWorkspace();
    });
    expect(screen.getByText('任务 B')).toBeInTheDocument();
    expect(screen.getByText('执行任务 B 高危命令')).toBeInTheDocument();
    expect(taskB.id).toBeTruthy();
  });

  test('审批草稿态只经回调上报，卸载时复位且不污染预览草稿', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    fake.seedTask({
      title: '草稿态',
      pending: [{
        sessionId,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '请填写', options: [] },
      }],
    });
    const onDirty = vi.fn();

    const view = await mount(fake, <IslandApprovalCard onDraftDirtyChange={onDirty} />);
    expect(onDirty).toHaveBeenLastCalledWith(false);
    expect(fake.recordCalls('setCompanionDraftDirty')).toHaveLength(0);

    await userEvent.type(screen.getByLabelText('快速回复'), '半截回答');
    expect(onDirty).toHaveBeenLastCalledWith(true);

    await userEvent.clear(screen.getByLabelText('快速回复'));
    expect(onDirty).toHaveBeenLastCalledWith(false);

    await userEvent.type(screen.getByLabelText('快速回复'), '半截回答');
    expect(onDirty).toHaveBeenLastCalledWith(true);

    view.unmount();
    expect(onDirty).toHaveBeenLastCalledWith(false);
  });

  test('confirmation 的确认与拒绝写入布尔答案', async () => {
    const fake = new FakeWickBridge();
    const firstSession = crypto.randomUUID();
    const firstRequest = crypto.randomUUID();
    const secondSession = crypto.randomUUID();
    const secondRequest = crypto.randomUUID();
    const first = fake.seedTask({
      title: '确认操作',
      updatedAt: at(0),
      pending: [{
        sessionId: firstSession,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'confirmation', requestId: firstRequest, prompt: '是否继续？', options: [] },
      }],
    });
    const second = fake.seedTask({
      title: '拒绝操作',
      updatedAt: at(1),
      pending: [{
        sessionId: secondSession,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'confirmation', requestId: secondRequest, prompt: '是否删除？', options: [] },
      }],
    });

    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{
      taskId: first.id,
      sessionId: firstSession,
      requestId: firstRequest,
      answer: { confirmed: true },
    }]));

    await waitFor(() => expect(screen.getByText('拒绝操作')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: '拒绝' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{
      taskId: second.id,
      sessionId: secondSession,
      requestId: secondRequest,
      answer: { confirmed: false },
    }]));
  });

  test('options 与 input 子型使用对应答案，并隔离不同请求的草稿', async () => {
    const fake = new FakeWickBridge();
    const choiceSession = crypto.randomUUID();
    const choiceRequest = crypto.randomUUID();
    const inputSession = crypto.randomUUID();
    const inputRequest = crypto.randomUUID();
    const choice = fake.seedTask({
      title: '选择环境',
      updatedAt: at(0),
      pending: [{
        sessionId: choiceSession,
        agentName: 'Wick',
        plan: null,
        request: {
          kind: 'choice',
          requestId: choiceRequest,
          prompt: '部署到哪里？',
          options: [{ id: 'staging', label: '预发环境' }, { id: 'prod', label: '生产环境' }],
        },
      }],
    });
    const input = fake.seedTask({
      title: '补充说明',
      updatedAt: at(1),
      pending: [{
        sessionId: inputSession,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'input', requestId: inputRequest, prompt: '请输入说明', options: [] },
      }],
    });

    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '预发环境' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{
      taskId: choice.id,
      sessionId: choiceSession,
      requestId: choiceRequest,
      answer: { optionId: 'staging' },
    }]));

    await waitFor(() => expect(screen.getByText('补充说明')).toBeInTheDocument());
    const quickReply = screen.getByLabelText('快速回复');
    await userEvent.type(quickReply, '半截回答');
    await userEvent.keyboard('{Escape}');
    expect(fake.recordCalls('setCompanionSurface')).toHaveLength(0);
    expect(screen.getByText('再按一次 Esc 放弃草稿并收起')).toBeInTheDocument();
    await userEvent.clear(quickReply);
    await waitFor(() => expect(screen.queryByText('再按一次 Esc 放弃草稿并收起')).not.toBeInTheDocument());
    await userEvent.type(quickReply, '完整回答');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{
      taskId: input.id,
      sessionId: inputSession,
      requestId: inputRequest,
      answer: { text: '完整回答' },
    }]));
  });

  test('空表单 Esc 收起，问题和所有草稿清零后仍不缩放画布', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    fake.seedTask({
      title: '空表单',
      pending: [{
        sessionId,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'input', requestId: crypto.randomUUID(), prompt: '等待填写', options: [] },
      }],
    });

    await mount(fake, <IslandApprovalCard />);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{ action: 'collapse' }]));
  });

  test('提交失败保留输入并显示错误，成功后才清理当前草稿', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    fake.seedTask({
      title: '网络重试',
      pending: [{
        sessionId,
        agentName: 'Wick',
        plan: null,
        request: { kind: 'input', requestId, prompt: '请回复', options: [] },
      }],
    });
    fake.setNextCallError('respondToTaskRequest', { code: 'WICK_500', message: '网络暂时不可用。' });

    await mount(fake, <IslandApprovalCard />);
    const quickReply = screen.getByLabelText('快速回复');
    await userEvent.type(quickReply, '需要保留');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('网络暂时不可用。');
    expect(quickReply).toHaveValue('需要保留');

    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest')).toHaveLength(2));
    await waitFor(() => expect(screen.queryByLabelText('快速回复')).not.toBeInTheDocument());
  });

  test('questions 校验必填项、提交问题身份并保留工作台完整填写入口', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const requestId = crypto.randomUUID();
    const task = fake.seedTask({
      title: '结构问卷',
      pending: [{
        sessionId,
        agentName: 'Wick',
        plan: null,
        request: {
          kind: 'questions',
          requestId,
          prompt: '请回答',
          options: [],
          questions: [
            {
              id: 'env',
              prompt: '目标环境',
              required: true,
              options: [{ id: 'prod', label: '生产环境' }, { id: 'staging', label: '预发环境' }],
            },
            { id: 'note', prompt: '说明', required: true, options: [] },
          ],
        },
      }],
    });

    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    expect(await screen.findByText('请先完成必填问题。')).toBeInTheDocument();
    expect(fake.recordCalls('respondToTaskRequest')).toHaveLength(0);

    await userEvent.click(screen.getByRole('button', { name: '在工作台完整填写' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);

    await userEvent.click(screen.getByRole('button', { name: '预发环境' }));
    await userEvent.type(screen.getByLabelText('说明'), '已核对');
    await userEvent.click(screen.getByRole('button', { name: '回复' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskRequest').at(-1)).toEqual([{
      taskId: task.id,
      sessionId,
      requestId,
      answer: {
        answers: [
          { questionId: 'env', optionId: 'staging' },
          { questionId: 'note', text: '已核对' },
        ],
      },
    }]));
  });

  test('高危审批卡展示目标与风险，只提供本次批准或拒绝', async () => {
    const fake = new FakeWickBridge();
    const approval = (summary: string) => ({
      approvalId: crypto.randomUUID(), phase: 'requested' as const, capability: 'desktop_click',
      actionSummary: summary, targetApp: 'Safari', targetElement: '发送按钮', riskReason: '会提交表单',
    });
    fake.seedTask({ title: '高危甲', updatedAt: at(0), pending: [
      { sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: null, approval: approval('点击「发送」') },
    ] });
    fake.seedTask({ title: '高危乙', updatedAt: at(1), pending: [
      { sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: null, approval: approval('关闭窗口') },
    ] });

    await mount(fake, <IslandApprovalCard />);
    expect(screen.getByText('点击「发送」')).toBeInTheDocument();
    expect(screen.getByText(/目标应用：Safari/)).toBeInTheDocument();
    expect(screen.getByText(/目标元素：发送按钮/)).toBeInTheDocument();
    expect(screen.getByText(/风险：会提交表单/)).toBeInTheDocument();
    expect(screen.queryByText(/永久/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '批准本次' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      expect.objectContaining({ approved: true, approvalId: expect.any(String) }),
    ]));

    await waitFor(() => expect(screen.getByText('关闭窗口')).toBeInTheDocument());
    await userEvent.click(screen.getByRole('button', { name: '拒绝' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      expect.objectContaining({ approved: false }),
    ]));
  });

  test('跨会话同一请求 ID 的输入草稿各自保留', async () => {
    const fake = new FakeWickBridge();
    const requestId = crypto.randomUUID();
    fake.seedTask({ pending: [0, 1].map(i => ({
      sessionId: crypto.randomUUID(), agentName: 'Wick', plan: null,
      request: { kind: 'input', requestId, prompt: '问题' + i, options: [] },
    })) });
    await mount(fake, <IslandApprovalCard />);
    await userEvent.type(screen.getByLabelText('快速回复'), '甲');
    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByLabelText('快速回复')).toHaveValue('');
    await userEvent.type(screen.getByLabelText('快速回复'), '乙');
    await userEvent.click(screen.getByRole('button', { name: '上一条待处理' }));
    expect(screen.getByLabelText('快速回复')).toHaveValue('甲');
  });

  test('同任务跨会话复用审批 ID 时可翻页，长期授权不沿用，缺详情不回退到其他项', async () => {
    const fake = new FakeWickBridge();
    const approvalId = crypto.randomUUID();
    const sessions = [crypto.randomUUID(), crypto.randomUUID()];
    const task = fake.seedTask({ title: '并行审批', pending: sessions.map((sessionId, i) => ({
      sessionId, agentName: 'Wick', request: null, plan: null,
      approval: { approvalId, phase: 'requested', capability: 'folder_grant', actionSummary: '文件夹' + i,
        targetApp: 'Finder', riskReason: '写入', grantScopeOptions: ['task', 'persistent'] },
    })) });
    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '长期授权' }));
    expect(screen.getByRole('button', { name: '确认长期授权' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '下一条待处理' }));
    expect(screen.getByText('文件夹1')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '批准本次' })).toBeInTheDocument();
    const card = { kind: 'approval' as const, title: task.title, taskId: task.id, summary: '待同步', interventionKey: 'opaque' };
    act(() => {
      const state = useAppStore.getState().companionState!;
      useAppStore.setState({ companionState: { ...state, projection: { ...state.projection,
        focusCard: card, groupedQueue: { approvals: [card], offers: [], deliveries: [] } } } });
    });
    expect(screen.queryByRole('button', { name: '批准本次' })).not.toBeInTheDocument();
    expect(fake.recordCalls('respondToTaskApproval')).toHaveLength(0);
  });

  test('Folder Grant 审批默认仅本次任务，切长期授权后带 grantScope 提交', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ title: '文件夹授权', pending: [{
      sessionId, agentName: 'Wick', request: null, plan: null,
      approval: {
        approvalId, phase: 'requested', capability: 'folder_grant', actionSummary: '授予写入 Documents/项目',
        targetApp: 'Finder', riskReason: '需要写入用户目录',
        detailLines: ['路径：~/Documents/项目', '可写范围：项目目录及其子目录'],
        sandboxWarning: '当前环境无法启用 OS 沙箱，请确认命令来源。',
        grantScopeOptions: ['task', 'persistent'],
      },
    }] });
    await mount(fake, <IslandApprovalCard />);
    expect(screen.getByText('路径：~/Documents/项目')).toBeInTheDocument();
    expect(screen.getByText('可写范围：项目目录及其子目录')).toBeInTheDocument();
    expect(screen.getByText('当前环境无法启用 OS 沙箱，请确认命令来源。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '仅本次任务' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '长期授权' })).toHaveAttribute('aria-pressed', 'false');

    expect(screen.getByRole('button', { name: '批准本次' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '长期授权' }));
    expect(screen.getByRole('button', { name: '长期授权' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByRole('button', { name: '批准本次' })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '确认长期授权' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      { taskId: task.id, sessionId, approvalId, approved: true, grantScope: 'persistent' },
    ]));
    expect(fake.recordCalls('respondToTaskApproval')).toHaveLength(1);
  });

  test('Folder Grant 审批不切换时按默认仅本次任务提交', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const approvalId = crypto.randomUUID();
    const task = fake.seedTask({ title: '默认作用域', pending: [{
      sessionId, agentName: 'Wick', request: null, plan: null,
      approval: {
        approvalId, phase: 'requested', capability: 'folder_grant', actionSummary: '授予写入 Documents/草稿',
        targetApp: 'Finder', riskReason: '需要写入用户目录', grantScopeOptions: ['task', 'persistent'],
      },
    }] });
    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '批准本次' }));
    await waitFor(() => expect(fake.recordCalls('respondToTaskApproval').at(-1)).toEqual([
      { taskId: task.id, sessionId, approvalId, approved: true, grantScope: 'task' },
    ]));
  });

  test('needs_review 调用浏览器结果确认并保持单卡 FIFO', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '待核对', ...reviewSummary() });

    await mount(fake, <IslandApprovalCard />);
    await userEvent.click(screen.getByRole('button', { name: '确认结果' }));
    await waitFor(() => expect(fake.recordCalls('reviewBrowserOutcome').at(-1)).toEqual([{ taskId: task.id, runId: task.latestRun!.id }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: '确认结果' })).not.toBeInTheDocument());
    expect(screen.getAllByTestId('island-approval-card')).toHaveLength(1);
  });
});

describe('IslandDeliveryCard', () => {
  test('字段提取的简报并排显示原始字段与值，出处在报告里，不展开所有列', async () => {
    const fake = new FakeWickBridge();
    const text = '已提取 3 个字段。\n\n| 字段 | 值 | 位置 |\n|---|---|---|\n| 项目名 | 海岸 | 顶部 |\n| 分支 | `fix/login` | 右边 |\n| 上次运行 | 被用户停止 | 底部 |';
    fake.seedTask({ title: '提取项目面板', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null, text,
    }] });
    await mount(fake, <IslandDeliveryCard />);
    expect(await screen.findByText('fix/login')).toBeVisible();
    for (const field of ['项目名', '海岸', '分支', '上次运行', '被用户停止']) expect(screen.getByText(field)).toBeVisible();
    expect(screen.queryByText('底部')).toBeNull();
    expect(screen.getByRole('button', { name: '完整报告' })).toBeVisible();
  });

  test.each([
    '| 字段 | 内容 | 条件 |\n|---|---|---|\n| 登录 | 成功 | 桌面 |\n| 登录 | 失败 | 手机 |',
    '| 目标 | 结果 |\n|---|---|\n| A | 一 |\n| B | 二 |\n| C | 三 |\n| D | 四 |',
    '| 目标 | 结果 |\n|---|---|\n| A | 一 |\n| B | [查看](https://example.org) |',
    '| 目标 | 结果 |\n|---|---|\n| A | 一 |\n| B | 二 |\n|缺一格|',
  ])('不完整、有额外约束或不适合并列的表格保留在报告中 · %#', async table => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '完整结果', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5),
      agentName: 'Wick', senderAgentId: null, senderName: null, runId: null, text: '请阅读完整条件。\n\n' + table,
    }] });
    await mount(fake, <IslandDeliveryCard />);
    expect(await screen.findByText('请阅读完整条件。')).toBeVisible();
    expect(screen.queryByRole('figure')).toBeNull();
  });

  test('简报不混入历史截图，不把其他轮次的结论标成本轮结果', async () => {
    const fake = new FakeWickBridge();
    const agentId = crypto.randomUUID();
    const old = crypto.randomUUID();
    const task = fake.seedTask({ title: '再次检查', status: 'succeeded', primarySessionId: agentId, action: '新一轮的记录',
      latestRun: { id: crypto.randomUUID(), agentId, senderAgentId: null, status: 'succeeded',
        text: '重新检查', result: '新一轮的记录', error: null, startedAt: at(1), finishedAt: at(2) },
    }, { messages: [{ id: crypto.randomUUID(), sessionId: agentId, role: 'assistant', at: at(0),
      agentName: 'Wick', senderAgentId: null, senderName: null, runId: old, text: '先前已经修好' }],
    events: [{ id: 1, agentId, runId: old, at: at(0), kind: 'change', text: '旧截图', exitCode: 0,
      browserAction: { name: 'observe', outcome: 'completed', summary: '旧截图', screenshot: 'old.png' } }] });
    await mount(fake, <IslandDeliveryCard />);
    await waitFor(() => expect(useAppStore.getState().taskDetails[task.id]).toBeDefined());
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent('新一轮的记录');
    expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(0);
  });

  test('任务简报保留结论与限制，执行日志、路径和含命令的表格留在报告里', async () => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '复核登录', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: '暂不可上线。\n`npm test` 失败\n/Users/amy/project/login.ts\n\n| 动作 | 结果 |\n|---|---|\n| git diff | 无变更 |\n\n- 手机端未验证',
    }] });
    await mount(fake, <IslandDeliveryCard />);
    await screen.findByRole('button', { name: '完整报告' });
    const summary = screen.getByTestId('island-delivery-card');
    expect(summary).toHaveTextContent(/暂不可上线.*手机端未验证/);
    expect(summary).not.toHaveTextContent(/npm test|git diff|Users|login.ts/);
  });

  test.each([
    '\n- 移动端未验证\n- 真机未验证',
    '\n移动端未验证。\n\n真机尚未核实。',
    '\n## 未验证\n\n- 移动端\n- 真机',
    '\n## 未验证\n\n- 移动端\n\n- 真机\n\n## 已验证\n\n- 电脑端',
    '\n### 未验证\n- 移动端\n\n- 真机\n\n### 已验证\n- 电脑端',
    '## 未验证\n\n- 移动端\n\n- 真机\n## 已验证\n- 电脑端',
    '  ###\t未验证\r\n- 移动端\r\n- 真机\r\n  ### 已验证\r\n- 电脑端',
  ])('完成简报保留多条核验限制 · %#', async limits => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '修复登录', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: '登录按钮已修复。\n' + limits,
    }] });
    await mount(fake, <IslandDeliveryCard />);
    await screen.findByText('登录按钮已修复。');
    expect(screen.getByTestId('island-delivery-card')).toHaveTextContent(/移动端.*真机/);
    expect(screen.getByTestId('island-delivery-card')).toHaveTextContent(/未验证/);
    expect(screen.getByTestId('island-delivery-card')).not.toHaveTextContent('电脑端');
    expect(screen.getByRole('button', { name: '完整报告' })).toBeVisible();
  });

  test.each([
    '## 结论：暂不可上线\n桌面端已通过。',
    '# 发布检查\n  ###\t**暂不可上线**\r\n桌面端已通过。',
    '## 结论\n暂不可上线。\n\n桌面端已通过。',
    '桌面端已通过。\n## 结论：暂不可上线',
    '桌面端已通过。\n\n## 结论\n暂不可上线。',
  ])('简报保留标题中的结论，不把局部通过当作总结果 · %#', async result => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '发布检查', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null, text: result + '\n## 未验证\n- 移动端',
    }] });
    await mount(fake, <IslandDeliveryCard />);
    await screen.findByRole('button', { name: '完整报告' });
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent('暂不可上线');
    expect(screen.getByTestId('island-delivery-card')).toHaveTextContent(/未验证.*移动端/);
  });

  test.each(['\n', '\r\n\r\n'])('结论标题只描述局部结果时保留紧随的正文和其他限制 · %#', async separator => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '发布检查', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: ['## 结论：桌面端已通过', '但移动端登录崩溃，暂不可上线。', '## 未验证', '- 平板端'].join(separator),
    }] });
    await mount(fake, <IslandDeliveryCard />);
    await screen.findByRole('button', { name: '完整报告' });
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent(/桌面端已通过.*移动端登录崩溃，暂不可上线/);
    expect(screen.getByTestId('island-delivery-card')).toHaveTextContent(/未验证.*平板端/);
  });

  test.each(['## 只测了桌面端\n支付页', '## 结论：只测了桌面端支付页'])('结论后直接接表格，未验证项与摘要同名仍分别保留 · %#', async lead => {
    const fake = new FakeWickBridge();
    fake.seedTask({ title: '回归检查', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: lead + '\n\n| 环境 | 结果 |\n|---|---|\n| A | 慢 |\n| B | 快 |\n\n## 未验证\n支付页',
    }] });
    await mount(fake, <IslandDeliveryCard />);
    expect(await screen.findByRole('figure')).toHaveTextContent(/A.*慢.*B.*快/);
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent(/只测了桌面端\s*支付页$/);
    expect(screen.getByTestId('island-delivery-card')).toHaveTextContent(/未验证.*支付页/);
  });

  test('长回答的简报保留标识符与未核实条件，不误把代码中的表格当成对比结果', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '提取字段', status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId: crypto.randomUUID(), role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: '字段是 `order_id`，文件为 fix_login.ts。\n\n```md\n\n| 条件 | 结果 |\n|---|---|\n| A | 3 |\n| B | 4 |\n\n```\n\n移动端尚未核实。',
    }] });
    await mount(fake, <IslandDeliveryCard />);
    await waitFor(() => expect(useAppStore.getState().taskDetails[task.id]).toBeDefined());
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent('字段是 order_id，文件为 fix_login.ts。');
    expect(screen.getByText(/移动端尚未核实/)).toBeVisible();
    expect(screen.queryByRole('figure')).toBeNull();
  });

  test('对照简报先给结论，完整保留两种条件和对应值，追问建议留给完整报告', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const task = fake.seedTask({ title: '并发更新', primarySessionId: sessionId, status: 'succeeded' }, { messages: [{
      id: crypto.randomUUID(), sessionId, role: 'assistant', at: at(5), agentName: 'Wick',
      senderAgentId: null, senderName: null, runId: null,
      text: '**B 需要自行提交。**\n\n| 情况 | B 更新行数 |\n| --- | ---: |\n| A 提交 | 0 行 |\n| A 回滚 | 1 行 |\n\n## 条件\n先取得行锁。\n\n### 后续建议\n- 解释回滚条件',
    }] });
    await mount(fake, <IslandDeliveryCard />);
    expect(await screen.findByText('B 需要自行提交。')).toBeVisible();
    for (const cell of ['A 提交', '0 行', 'A 回滚', '1 行']) expect(screen.getByText(cell)).toBeVisible();
    expect(screen.queryByText(/解释回滚条件/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: '完整报告' }));
    expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([
      expect.objectContaining({ action: 'open_preview', taskId: task.id }),
    ]);
  });

  test('优先展示最新未读工作交付，剥离 Markdown 并加载截图缩略图', async () => {
    const fake = new FakeWickBridge();
    const latestSession = crypto.randomUUID();
    const home = fake.seedTask({ title: 'Home 交付', updatedAt: at(8) });
    const archived = fake.seedTask({ title: '归档交付', updatedAt: at(7), archivedAt: at(8) });
    const older = fake.seedTask({ title: '旧交付', updatedAt: at(1), status: 'succeeded' });
    const latest = fake.seedTask({
      title: '最新交付',
      updatedAt: at(5),
      primarySessionId: latestSession,
      status: 'succeeded',
    }, {
      messages: [{
        id: crypto.randomUUID(),
        role: 'assistant',
        text: '# 完成\n**报告** [链接](https://example.com)',
        at: at(5),
        senderAgentId: null,
        runId: null,
        sessionId: latestSession,
        agentName: 'Wick',
        senderName: null,
      }],
      events: [{
        id: 7,
        agentId: latestSession,
        runId: null,
        at: at(5),
        kind: 'change',
        text: '截图',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'fixture-browser',
          tabId: 1,
          outcome: 'completed',
          summary: '页面截图',
          screenshot: 'delivery.png',
        },
      }],
    });
    fake.companionState.homeTaskId = home.id;
    fake.companionState.unreadTaskIds = [older.id, home.id, archived.id, latest.id];
    fake.screenshots.set('delivery.png', 'data:image/png;base64,iVBORw0KGgo=');

    await mount(fake, <IslandDeliveryCard />);

    expect(await screen.findByText('最新交付')).toBeInTheDocument();
    expect(screen.queryByText('旧交付')).not.toBeInTheDocument();
    expect(screen.queryByText('Home 交付')).not.toBeInTheDocument();
    expect(screen.queryByText('归档交付')).not.toBeInTheDocument();
    expect(screen.getByTestId('island-delivery-summary')).toHaveTextContent('完成 报告 链接');
    expect(await screen.findByRole('img', { name: '交付截图' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '在工作台展开' })).toHaveAttribute('title', '在工作台展开');
    for (const name of ['将回答放到桌面', '将图片放到桌面', '直接预览', '继续追问']) {
      expect(screen.getByRole('button', { name }).closest('footer')).not.toBeNull();
    }
    await waitFor(() => expect(fake.recordCalls('getTaskScreenshot').at(-1)).toEqual([{
      taskId: latest.id,
      sessionId: latestSession,
      eventId: 7,
      path: 'delivery.png',
    }]));
  });

  test('非浏览器持久化看屏附件也能作为交付缩略图预览', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const task = fake.seedTask({
      title: '看屏交付',
      updatedAt: at(6),
      primarySessionId: sessionId,
      status: 'succeeded',
    }, {
      events: [{
        id: 11,
        agentId: sessionId,
        runId: null,
        at: at(6),
        kind: 'change',
        text: '已分析桌面截图',
        exitCode: 0,
        screenAttachments: [{
          id: crypto.randomUUID(),
          source: 'screen',
          label: '主屏幕',
          mimeType: 'image/png',
          ephemeral: false,
          path: 'screen-demo.png',
        }],
      }],
    });
    fake.companionState.unreadTaskIds = [task.id];
    fake.screenshots.set('screen-demo.png', 'data:image/png;base64,iVBORw0KGgo=');

    await mount(fake, <IslandDeliveryCard />);

    expect(await screen.findByText('看屏交付')).toBeInTheDocument();
    expect(await screen.findByRole('img', { name: '交付截图' })).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('getTaskScreenshot').at(-1)).toEqual([{
      taskId: task.id,
      sessionId,
      eventId: 11,
      path: 'screen-demo.png',
    }]));
  });

  test('预览、追问与明确标为已读只消费当前任务，收起与 Esc 保留未读', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '交付动作', status: 'succeeded' });
    fake.companionState.unreadTaskIds = [task.id];

    await mount(fake, <IslandDeliveryCard />);
    await userEvent.click(screen.getByRole('button', { name: '直接预览' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'open_preview',
      taskId: task.id,
      focus: true,
      clearUnreadTaskIds: [task.id],
    }]));

    markUnread(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '继续追问' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'open_drawer',
      tab: 'chat',
      taskId: task.id,
      focus: true,
      clearUnreadTaskIds: [task.id],
    }]));

    await userEvent.click(screen.getByRole('button', { name: '在工作台展开' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);

    markUnread(fake, task.id);
    await userEvent.click(screen.getByRole('button', { name: '收起' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'collapse',
    }]));
    expect(fake.companionState.unreadTaskIds).toContain(task.id);

    await userEvent.click(screen.getByRole('button', { name: '标为已读' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'dismiss_delivery',
      clearUnreadTaskIds: [task.id],
    }]));

    markUnread(fake, task.id);
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'collapse',
    }]));
    expect(fake.companionState.unreadTaskIds).toContain(task.id);
  });

  test('非未读交付的动作不携带 clearUnreadTaskIds', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '已读交付', status: 'succeeded' });

    await mount(fake, <IslandDeliveryCard />);
    await userEvent.click(screen.getByRole('button', { name: '直接预览' }));
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'open_preview',
      taskId: task.id,
      focus: true,
    }]));
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(fake.recordCalls('setCompanionSurface').at(-1)).toEqual([{
      action: 'collapse',
    }]));
  });

  test('成功截图跨挂载复用，失败结果不进入缓存', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const retrySession = crypto.randomUUID();
    fake.seedTask({ title: '缓存交付', status: 'succeeded', primarySessionId: sessionId, updatedAt: at(3) }, {
      events: [{
        id: 11,
        agentId: sessionId,
        runId: null,
        at: at(1),
        kind: 'change',
        text: '截图',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'fixture-browser',
          tabId: 1,
          outcome: 'completed',
          summary: '页面截图',
          screenshot: 'cache-hit.png',
        },
      }],
    });
    const retry = fake.seedTask({
      title: '重试交付',
      status: 'succeeded',
      primarySessionId: retrySession,
      updatedAt: at(2),
    }, {
      events: [{
        id: 12,
        agentId: retrySession,
        runId: null,
        at: at(2),
        kind: 'change',
        text: '截图',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'fixture-browser',
          tabId: 1,
          outcome: 'completed',
          summary: '页面截图',
          screenshot: 'cache-miss.png',
        },
      }],
    });
    fake.screenshots.set('cache-hit.png', 'data:image/png;base64,iVBORw0KGgo=');

    const first = await mount(fake, <IslandDeliveryCard />);
    expect(await screen.findByRole('img', { name: '交付截图' })).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1));
    first.unmount();

    const second = render(<IslandDeliveryCard />);
    expect(await screen.findByRole('img', { name: '交付截图' })).toBeInTheDocument();
    expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(1);
    second.unmount();

    markUnread(fake, retry.id);
    const failed = render(<IslandDeliveryCard />);
    await waitFor(() => expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(2));
    expect(screen.queryByRole('img', { name: '交付截图' })).not.toBeInTheDocument();
    failed.unmount();
    fake.screenshots.set('cache-miss.png', 'data:image/png;base64,iVBORw0KGgo=');

    render(<IslandDeliveryCard />);
    expect(await screen.findByRole('img', { name: '交付截图' })).toBeInTheDocument();
    await waitFor(() => expect(fake.recordCalls('getTaskScreenshot')).toHaveLength(3));
  });
});

describe('IslandOfferCard', () => {
  test('展示理由与预览、最多两个动作加先不用，接受后只按 outcome 路由', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '材料对比', status: 'succeeded' });
    const offerRecord = fake.seedOffer({
      taskId: task.id,
      title: '起草澄清',
      reason: '两份材料仍有分歧',
      preview: '生成一段一句话澄清',
      category: 'contract-review',
      actions: [
        { id: 'draft', label: '起草', kind: 'dispatch_task', taskId: task.id, prompt: '起草一句澄清' },
        { id: 'open', label: '查看原任务', kind: 'open_workbench', taskId: task.id },
      ],
    });
    const onOpenQueue = vi.fn();

    await mount(fake, (
      <IslandOfferCard offer={projectedOffer(fake)} overflowCount={2} onOpenQueue={onOpenQueue} />
    ));

    expect(screen.getByTestId('island-offer-card')).toHaveAccessibleName('主动提醒');
    expect(screen.getByText('起草澄清')).toBeInTheDocument();
    expect(screen.getByText('两份材料仍有分歧')).toBeInTheDocument();
    expect(screen.getByTestId('island-offer-preview')).toHaveTextContent('生成一段一句话澄清');
    expect(screen.getByRole('button', { name: '先不用' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '起草' })).toHaveClass('is-primary');
    expect(screen.getByRole('button', { name: '查看原任务' })).toBeInTheDocument();

    const badge = screen.getByTestId('island-overflow-badge');
    expect(badge).toHaveTextContent('+2 项');
    await userEvent.click(badge);
    expect(onOpenQueue).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: '在工作台打开任务' }));
    expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([{ view: 'workbench', taskId: task.id }]);

    await userEvent.click(screen.getByRole('button', { name: '起草' }));
    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      { offerId: offerRecord.id, action: { kind: 'accept', actionId: 'draft' } },
    ]));
    await waitFor(() => expect(fake.recordCalls('openMainWindow').at(-1)).toEqual([
      { view: 'workbench', taskId: task.id },
    ]));
    expect(useAppStore.getState().proactivity?.activeOffers).toHaveLength(0);
  });

  test('先不用只撤回本条请缨，不写静音', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '撤回对象', status: 'succeeded' });
    const offer = fake.seedOffer({ taskId: task.id, title: '撤销请缨', reason: '证据已过期', category: 'review' });

    await mount(fake, <IslandOfferCard offer={projectedOffer(fake)} />);
    await userEvent.click(screen.getByRole('button', { name: '先不用' }));
    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      { offerId: offer.id, action: { kind: 'dismissOnce' } },
    ]));
    expect(fake.recordCalls('proactivityCreateMute')).toHaveLength(0);
    expect(useAppStore.getState().proactivity?.activeMutes).toHaveLength(0);
  });

  test('··· 菜单提供微调与 24 小时静音，ESC 只关闭菜单不收起卡片', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '菜单对象', status: 'succeeded' });
    const offer = fake.seedOffer({
      taskId: task.id,
      title: '菜单请缨',
      reason: '需要你决定',
      category: 'contract-review',
    });

    await mount(fake, <IslandOfferCard offer={projectedOffer(fake)} />);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    expect(await screen.findByRole('menu', { name: '提醒操作' })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: '微调后再做' })).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu', { name: '提醒操作' })).not.toBeInTheDocument());
    expect(fake.recordCalls('collapseCompanionOffer')).toHaveLength(0);
    expect(screen.getByTestId('island-offer-card')).toBeInTheDocument();

    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '今天别提醒此类' }));
    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      {
        offerId: offer.id,
        action: {
          kind: 'muteCategory',
          scopeKind: 'category',
          scopeKey: 'contract-review',
          label: 'contract-review',
          durationHours: 24,
        },
      },
    ]));
    const mute = useAppStore.getState().proactivity?.activeMutes[0];
    expect(mute).toMatchObject({ scopeKind: 'category', scopeKey: 'contract-review' });
    expect(mute?.expiresAt).toEqual(expect.any(String));
  });

  test('以后别提醒此类写入永久静音，菜单项保持单层可键盘到达', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '永久静音对象', status: 'succeeded' });
    const offer = fake.seedOffer({ taskId: task.id, title: '永久静音', reason: '不想再看到', category: 'review' });

    await mount(fake, <IslandOfferCard offer={projectedOffer(fake)} />);
    await userEvent.click(screen.getByTestId('island-offer-more-trigger'));
    await userEvent.click(await screen.findByRole('menuitem', { name: '以后别提醒此类' }));
    await waitFor(() => expect(fake.recordCalls('proactivityRespondOffer').at(-1)).toEqual([
      {
        offerId: offer.id,
        action: {
          kind: 'muteCategory',
          scopeKind: 'category',
          scopeKey: 'review',
          label: 'review',
          durationHours: null,
        },
      },
    ]));
    expect(useAppStore.getState().proactivity?.activeMutes[0]?.expiresAt).toBeNull();
  });

  test('应答失败保留卡片并显示可读错误', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '失败对象', status: 'succeeded' });
    fake.seedOffer({
      taskId: task.id,
      title: '失败请缨',
      reason: '会失败',
      actions: [{ id: 'draft', label: '起草澄清', kind: 'dispatch_task', taskId: task.id, prompt: '起草' }],
    });
    fake.setNextCallError('proactivityRespondOffer', { code: 'WICK_409', message: '这条主动提醒已经结束。' });

    await mount(fake, <IslandOfferCard offer={projectedOffer(fake)} />);
    await userEvent.click(screen.getByRole('button', { name: '起草澄清' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('这条主动提醒已经结束。');
    expect(screen.getByTestId('island-offer-card')).toBeInTheDocument();
  });
});

describe('IslandQuickLook', () => {
  test('固定容器承载预览，内层大图先消费 Esc，微调草稿清空前不关闭', async () => {
    const fake = new FakeWickBridge();
    const sessionId = crypto.randomUUID();
    const task = fake.seedTask({
      title: '预览交付',
      status: 'succeeded',
      primarySessionId: sessionId,
    }, {
      messages: [{
        id: crypto.randomUUID(),
        role: 'assistant',
        text: '交付结果',
        at: at(0),
        senderAgentId: null,
        runId: null,
        sessionId,
        agentName: 'Wick',
        senderName: null,
      }],
      events: [{
        id: 3,
        agentId: sessionId,
        runId: null,
        at: at(0),
        kind: 'change',
        text: '截图',
        exitCode: 0,
        browserAction: {
          name: 'observe',
          browserId: 'fixture-browser',
          tabId: 1,
          outcome: 'completed',
          summary: '页面截图',
          screenshot: 'preview.png',
        },
      }],
    });
    fake.screenshots.set('preview.png', 'data:image/png;base64,iVBORw0KGgo=');
    const onClose = vi.fn();
    const onDraftDirtyChange = vi.fn();
    const onOpenInWorkbench = vi.fn();

    await mount(fake, (
      <IslandQuickLook
        taskId={task.id}
        onClose={onClose}
        onOpenInWorkbench={onOpenInWorkbench}
        onDraftDirtyChange={onDraftDirtyChange}
      />
    ));

    expect(await screen.findByText('交付结果')).toBeInTheDocument();
    expect(screen.getByTestId('island-quicklook')).toHaveClass('island-quicklook');
    const input = screen.getByLabelText('继续微调');
    await userEvent.type(input, '保留草稿');
    expect(onDraftDirtyChange).toHaveBeenLastCalledWith(true);
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('再按一次 Esc 放弃草稿并收起')).toBeInTheDocument();

    await userEvent.clear(input);
    expect(onDraftDirtyChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(screen.queryByText('再按一次 Esc 放弃草稿并收起')).not.toBeInTheDocument());
    await userEvent.click(await screen.findByRole('button', { name: '预览截图' }));
    expect(screen.getByRole('dialog', { name: '截图预览' })).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '截图预览' })).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  test('草稿存在时首次 Esc 只提示放弃草稿，第二次 Esc 才收起', async () => {
    const fake = new FakeWickBridge();
    const task = fake.seedTask({ title: '草稿拦截', status: 'succeeded' });
    const onClose = vi.fn();
    await mount(fake, (
      <IslandQuickLook taskId={task.id} onClose={onClose} onOpenInWorkbench={() => {}} onDraftDirtyChange={() => {}} />
    ));
    const input = await screen.findByLabelText('继续微调');
    await userEvent.type(input, '未发送草稿');
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('再按一次 Esc 放弃草稿并收起')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  test('任务不存在或已归档时显示恢复入口并允许收起', async () => {
    const fake = new FakeWickBridge();
    const archived = fake.seedTask({ title: '归档任务', archivedAt: at(0) });
    const onClose = vi.fn();

    const view = await mount(fake, (
      <IslandQuickLook
        taskId={crypto.randomUUID()}
        onClose={onClose}
        onOpenInWorkbench={() => {}}
        onDraftDirtyChange={() => {}}
      />
    ));
    expect(await screen.findByText('任务不存在或已归档')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: '收起预览' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    view.rerender(
      <IslandQuickLook
        taskId={archived.id}
        onClose={onClose}
        onOpenInWorkbench={() => {}}
        onDraftDirtyChange={() => {}}
      />,
    );
    expect(await screen.findByText('任务不存在或已归档')).toBeInTheDocument();
  });
});
