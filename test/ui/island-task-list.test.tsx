import { render, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { IslandTaskCard } from '../../src/renderer/companion/IslandTaskCard.tsx';
import { taskCards } from '../../src/renderer/companion/island-tasks.ts';
import { TaskSearch, TaskSides } from '../../src/renderer/companion/IslandTaskSwitch.tsx';
import { useAppStore } from '../../src/renderer/store/app-store.ts';
import { FakeWickBridge } from './helpers/fake-bridge.ts';

function setup() {
  const fake = new FakeWickBridge();
  const actions = { onSearch: vi.fn(), onIntervene: vi.fn(), onDetails: vi.fn(), disabled: false };
  const finished = ['甲', '乙', '丙', '丁', '戊'].map(title =>
    fake.seedTask({ title, status: 'succeeded', action: `已整理${title}` }));
  return { fake, actions, finished };
}

test('没有具体动作时只给出本轮目标，操作计数排除旧轮次、其他会话和原始日志', async () => {
  const { fake, actions } = setup();
  const id = crypto.randomUUID();
  const agentId = crypto.randomUUID();
  const task = fake.seedTask({ title: '对比订单', status: 'running', primarySessionId: agentId, action: '正在处理消息',
    latestRun: { id, agentId, senderAgentId: null, status: 'running', text: '核对事务示例\n不展示完整指令', result: null,
      error: null, startedAt: '2026-12-23T05:00:00Z', finishedAt: null },
  }, { events: [0, 1, 2].map(index => ({
    id: index, agentId: index === 1 ? crypto.randomUUID() : agentId, runId: index === 2 ? crypto.randomUUID() : id,
    at: '2026-12-23T05:00:00Z', exitCode: 0, text: '原始日志', kind: 'change' as const,
    browserAction: { outcome: 'completed' as const, name: 'observe' as const, summary: '原始日志' },
  })) });
  const detail = await fake.getTask({ taskId: task.id });
  for (const outcome of ['completed', 'denied', 'failed'] as const) {
    detail.events.push({
      id: detail.events.length + 1, runId: id, agentId, at: '2026-12-23T05:00:00Z', exitCode: null,
      text: '原始日志', kind: outcome === 'completed' ? 'status' : 'error',
      mcpAction: { serverId: 'demo', serverName: '资料库', toolName: 'save', summary: '原始日志', outcome },
    });
  }
  useAppStore.setState({ taskDetails: { [task.id]: detail } });
  try {
    render(<IslandTaskCard {...actions} card={taskCards([task])[0]!} />);
    expect(screen.getByText('核对事务示例')).toBeVisible();
    expect(screen.getByText('1 次浏览器操作 · 1 次工具调用')).toBeVisible();
    expect(screen.queryByText(/正在处理消息|原始日志|不展示完整指令/)).toBeNull();
  } finally { useAppStore.getState().resetForTest(); }
});

test('两项任务保持一个可操作主位，侧卡不复制暂停或取消', async () => {
  const { fake } = setup();
  const one = fake.seedTask({ title: '对比订单', status: 'running', action: '查看事务说明' });
  const two = fake.seedTask({ title: '核对截图', status: 'running', action: '整理截图' });
  const cards = taskCards([one, two]);
  const onChoose = vi.fn();
  const onIntervene = vi.fn();
  const view = (index: number) => <>
    <IslandTaskCard card={cards[index]!} disabled={false} onSearch={vi.fn()} onDetails={vi.fn()} onIntervene={onIntervene} />
    <TaskSides cards={cards} current={cards[index]!.id} onChoose={onChoose} disabled={false} />
  </>;
  const { rerender } = render(view(0));
  expect(screen.getByText('查看事务说明')).toBeVisible();
  expect(screen.queryByText('整理截图')).toBeNull();
  expect(screen.getAllByTestId('island-side-task')).toHaveLength(1);
  const peer = screen.getByRole('button', { name: '核对截图，执行中' });
  await userEvent.click(peer);
  expect(onChoose).toHaveBeenCalledWith(two.id);
  rerender(view(1));
  expect(peer).toHaveFocus();
  expect(screen.getByText('整理截图')).toBeVisible();
  expect(screen.queryByText('查看事务说明')).toBeNull();
  expect(screen.getAllByRole('button', { name: '取消' })).toHaveLength(1);
  await userEvent.click(screen.getByRole('button', { name: '暂停' }));
  expect(onIntervene).toHaveBeenCalledWith(two.id, 'pause');
});

test('全部任务可用键盘检索，活动项与已选任务分开，关闭不投递', async () => {
  const { finished } = setup();
  const cards = taskCards(finished);
  const onChoose = vi.fn();
  const onClose = vi.fn();
  render(<TaskSearch cards={cards} current={finished[0]!.id} onChoose={onChoose} onClose={onClose} />);
  const input = screen.getByRole('searchbox');
  expect(input).toHaveFocus();
  expect(screen.getAllByRole('option')).toHaveLength(5);
  expect(screen.getByRole('option', { selected: true })).toHaveTextContent('甲');
  await userEvent.keyboard('{ArrowUp}');
  expect(input).toHaveAttribute('aria-activedescendant', 'task-option-4');
  await userEvent.keyboard('{ArrowUp}{Enter}');
  expect(onChoose).toHaveBeenCalledWith(finished[3]!.id);
  await userEvent.type(input, '不存在');
  expect(screen.getByText('没有找到相关任务')).toBeVisible();
  await userEvent.keyboard('{Enter}');
  await userEvent.click(screen.getByRole('button', { name: '关闭搜索' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(onChoose).toHaveBeenCalledOnce();
});

test('有外部回执时，失败与中断先于普通历史，错误原因可从主卡读取', () => {
  const { fake, finished, actions } = setup();
  const interrupted = fake.seedTask({ title: '恢复后中断', status: 'interrupted' });
  const failed = fake.seedTask({ title: '本地执行失败', status: 'failed', error: '文件不可用' });
  const projection = fake.companionState.projection;
  projection.externalReceipts = [{ externalSessionId: 's', executor: 'Codex', receiptState: 'running', deliveryMode: 'started',
    dispatchId: 'run', userRawText: '检查登录', projectPath: '/shop' }];
  const cards = taskCards([interrupted, ...finished, failed], projection);
  expect(cards.slice(0, 3).map(item => item.title)).toEqual(['检查登录', '恢复后中断', '本地执行失败']);
  expect(cards[1]?.status).toBe('已中断');
  expect(cards).toHaveLength(8);
  render(<IslandTaskCard {...actions} card={cards[2]!} />);
  expect(screen.getByText('文件不可用')).toBeVisible();
});

test('后台刷新时按任务身份保住当前操作与键盘焦点', async () => {
  const { finished, actions } = setup();
  const task = finished[0]!;
  const card = taskCards(finished)[0]!;
  const { rerender } = render(<IslandTaskCard {...actions} card={card} />);
  const details = screen.getByRole('button', { name: '查看详情' });
  details.focus();
  const refreshed = taskCards([...finished].reverse()).find(item => item.id === task.id)!;
  rerender(<IslandTaskCard {...actions} card={refreshed} />);
  expect(details).toHaveFocus();
  expect(screen.getByText('已整理甲')).toBeVisible();
  await userEvent.keyboard('{Enter}');
  expect(actions.onDetails).toHaveBeenCalledOnce();
  expect(actions.onIntervene).not.toHaveBeenCalled();
});

test('活跃、待审批和待核验排在普通历史之前，列表不丢任务', () => {
  const { fake, finished, actions } = setup();
  const primarySessionId = crypto.randomUUID();
  const tasks = [
    ...finished,
    fake.seedTask({ title: '读取', status: 'running' }),
    fake.seedTask({ title: '等待', status: 'waiting' }),
    fake.seedTask({ title: '挂起', status: 'paused' }),
    fake.seedTask({ title: '审批', pending: [{
      sessionId: crypto.randomUUID(), agentName: 'Wick', request: null, plan: null,
      approval: { approvalId: crypto.randomUUID(), phase: 'requested', capability: 'desktop_click',
        actionSummary: '发送', targetApp: 'Safari', targetElement: '发送按钮', riskReason: '提交表单' },
    }] }),
    fake.seedTask({ title: '核验', primarySessionId, browserOutcomeUncertain: true, latestRun: {
      id: crypto.randomUUID(), agentId: primarySessionId, senderAgentId: null, status: 'failed',
      text: '核对', result: null, error: '响应丢失', startedAt: '2026-01-01T00:00:00.000Z', finishedAt: null,
    } }),
  ];
  const cards = taskCards(tasks);
  expect(cards.map(card => card.title)).toEqual(['读取', '等待', '挂起', '审批', '核验', '甲', '乙', '丙', '丁', '戊']);
  expect(cards[3]?.status).toBe('待确认');
  expect(cards[4]?.status).toBe('待核对浏览器结果');
  render(<IslandTaskCard {...actions} card={cards[0]!} />);
  expect(screen.getByRole('button', { name: '暂停' })).toBeVisible();
  expect(screen.getByRole('button', { name: '取消' })).toBeVisible();
});

test('有明确结论时主卡优先显示限制，执行命令和文件路径不出现在首屏', () => {
  const { fake, actions } = setup();
  const item = fake.seedTask({ title: '发布检查', status: 'succeeded', action:
    '桌面端已通过。\n## 结论：暂不可上线\n\npython3 /Users/test/check.py\n\n- 移动端未核实' });
  render(<IslandTaskCard {...actions} card={taskCards([item])[0]!} />);
  const card = screen.getByTestId('island-current-task');
  expect(card).toHaveTextContent(/暂不可上线.*移动端未核实/);
  expect(card).not.toHaveTextContent(/python3|Users/);
});

test.each([
  ['登录按钮已修复。手机端尚未验证。', '手机端尚未验证'],
  ['桌面登录已修复。\nnpm test 失败，手机端尚未验证。', '失败.*手机端尚未验证'],
  ['桌面登录已修复。\n\nnpm test 失败，手机端尚未验证。', '失败.*手机端尚未验证'],
  ['桌面能用。手机端尚未验证。访客登录失败，暂不可上线。', '暂不可上线.*手机端尚未验证'],
  ['桌面登录已修复。\n/bin/zsh -lc "npm test" 失败。', '失败'],
  ['桌面登录已修复。\n\n访客登录失败，暂不可上线。', '暂不可上线'],
  ['登录按钮已修复。访客登录失败。\n\n## 未验证\n平板端', '访客登录失败.*平板端'],
  ['桌面验证已结束。移动端登录失败，暂不可上线。', '暂不可上线'],
  ['登录按钮可点击。' + '检查过程很长。'.repeat(30) + '访客模式仍未验证。', '访客模式仍未验证'],
])('短摘要保留首句之外的限制 · %#', (action, expected) => {
  const { fake, actions } = setup();
  const task = fake.seedTask({ title: '修复登录', status: 'succeeded', action });
  render(<IslandTaskCard {...actions} card={taskCards([task])[0]!} />);
  expect(screen.getByTestId('island-current-task')).toHaveTextContent(new RegExp(expected));
  expect(screen.getByTestId('island-current-task')).not.toHaveTextContent(/npm test|\/bin\/zsh/);
  expect(screen.queryByText(/检查过程很长/)).toBeNull();
});

test('本地多段报告保留修复后的状态，不把修复前的结果单独作为风险', () => {
  const { fake, actions } = setup();
  const task = fake.seedTask({ title: '修复登录', status: 'succeeded',
    action: '已修复登录。\n\n修复前测试失败。\n\n修复后测试通过。' });
  render(<IslandTaskCard {...actions} card={taskCards([task])[0]!} />);
  const front = screen.getByTestId('island-current-task');
  expect(front).toHaveTextContent('已修复登录');
  expect(front).not.toHaveTextContent(/失败/);
});

test('修复前的复现不当作当前失败，保留修复后的失败与手机端缺口', () => {
  const { fake, actions } = setup();
  const projection = fake.companionState.projection;
  const verification = {
    requirements: ['不要看屏。检查登录。'], reportedItems: ['已修复登录。\n- **测试结果**：修复前成功复现失败，修复后运行 npm test，2/2 全部通过。'],
    read: false, wickTokens: 0 as const, externalTokens: null, followupId: null,
    verifiedItems: ['测试通过（协议）· npm test · 退出码 0'],
    unverifiedGaps: ['不要看屏', '移动端验证记录', '原始要求是否达成'], needsUserDecision: ['是否需要进一步验证'], pendingNextTurnSupplements: [],
  };
  projection.groupedQueue.deliveries = [{
    kind: 'delivery', taskId: 'login', title: 'Codex · 修复登录', status: 'succeeded', reviewRequired: false, summary: '检查登录',
    external: { externalSessionId: 'login', turnId: 'turn', verification },
  }];
  const card = taskCards([], projection)[0]!;
  const { rerender } = render(<IslandTaskCard {...actions} card={card} />);
  const front = screen.getByTestId('island-current-task');
  expect(front).not.toHaveTextContent(/不要看屏|复现失败|npm|失败/);
  expect(front).toHaveTextContent(/手机端.*待验证/);
  expect(front).toHaveTextContent(/限制.*核实/);
  verification.reportedItems[0] = '已修复。\n- 修复前已复现点击测试失败。\n- 修复后 `npm test` 全部通过（2/2）。';
  verification.verifiedItems.unshift('命令记录（协议）· node --test login.test.mjs · 退出码 1');
  rerender(<IslandTaskCard {...actions} card={card} />);
  expect(front).not.toHaveTextContent(/修复前|npm|退出码/);
  expect(front).toHaveTextContent(/步骤.*失败.*随后常规测试通过/);
  verification.verifiedItems.push('命令记录（协议）· npm run lint · 退出码 1');
  rerender(<IslandTaskCard {...actions} card={card} />);
  expect(front).toHaveTextContent(/有步骤执行失败/);
  expect(front).not.toHaveTextContent(/随后常规测试通过/);
  verification.reportedItems[0] = '已调整登录。修复前测试失败，修复后访客登录仍然失败。';
  rerender(<IslandTaskCard {...actions} card={card} />);
  expect(front).toHaveTextContent(/修复后访客登录仍然失败/);
});

test('常规测试失败而单元测试通过时不笼统报喜，保留失败和缺口，隐藏命令', () => {
  const { fake, actions } = setup();
  const projection = fake.companionState.projection;
  projection.groupedQueue.deliveries = [{
    kind: 'delivery', taskId: 'unit', title: 'Codex · 更新表单', status: 'succeeded', reviewRequired: false, summary: '尚未核实',
    external: { externalSessionId: 'form', turnId: 'turn', verification: {
      requirements: ['测试'], reportedItems: ['表单已更新。'], read: false, wickTokens: 0, externalTokens: null, followupId: null,
      verifiedItems: ['命令记录（协议）· npm test · 退出码 1', '单元测试通过（协议）· npm run test:unit · 退出码 0'],
      unverifiedGaps: ['测试通过记录'], needsUserDecision: ['是否需要进一步验证'], pendingNextTurnSupplements: [],
    } },
  }];
  render(<IslandTaskCard {...actions} card={taskCards([], projection)[0]!} />);
  const front = screen.getByTestId('island-current-task');
  expect(front).toHaveTextContent(/单元测试.*已通过/);
  expect(front).toHaveTextContent(/常规测试.*通过记录/);
  expect(front).not.toHaveTextContent(/自动测试|npm|退出码/);
});
