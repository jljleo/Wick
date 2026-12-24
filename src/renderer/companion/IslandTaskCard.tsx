import { useEffect, useState } from 'react';
import { ArrowRight, ChevronDown, Clock, Code, Pause, Play, Stop } from 'reicon-react';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { needsOutcomeReview, useAppStore } from '../store/app-store.ts';
import { latestAnswer, splitSuggestions } from '../components/TaskReply.tsx';
import { ExternalBrief, receiptLabel, RetryDispatch } from '../workbench/HomeTaskRefCard.tsx';
import { cardLine, gapLabel, omittedCaution, stepFailureNotice } from '../../shared/brief.ts';
import { mobileCheckSource, type CodexCard, type LocalCard, type TaskCard } from './island-tasks.ts';
import { TaskTitle } from './IslandTaskSwitch.tsx';
import { taskBrief } from './task-brief.tsx';

function taskSummaryText(task: TaskSummary) {
  if (needsOutcomeReview(task)) return '请核对外部执行结果';
  if (task.pending.length) return `${task.pending.length} 项待处理`;
  return task.failure?.detail || task.error || task.action;
}

function LiveActivity({ task }: { task: TaskSummary }) {
  const detail = useAppStore(state => state.taskDetails[task.id]);
  const refreshTask = useAppStore(state => state.refreshTask);
  const run = task.latestRun;
  useEffect(() => {
    if (run && !detail) void refreshTask(task.id).catch(() => {});
  }, [task.id, run?.id, detail, refreshTask]);

  const counts = new Map<string, number>();
  for (const event of detail?.events ?? []) {
    if (!run || event.runId !== run.id || event.agentId !== run.agentId) continue;
    const label = event.browserAction?.outcome === 'completed' ? '浏览器操作'
      : event.commandAction?.exitCode != null ? '命令'
      : event.localFileAction?.outcome === 'completed' ? '文件操作'
      : event.mcpAction?.outcome === 'completed' ? '工具调用'
      : event.desktopAction?.outcome === 'completed' ? '桌面操作' : null;
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  const summary = taskSummaryText(task);
  const action = !summary || summary === '正在处理消息' || summary.startsWith('Agent 工具：')
    ? run?.text.split('\n', 1)[0]?.trim() : summary;
  return (
    <div className="island-live-activity">
      <p><span aria-hidden="true" />{cardLine(action ?? '', '正在处理任务…')}</p>
      {counts.size > 0 && <small>{Array.from(counts, ([key, count]) => `${count} 次${key}`).join(' · ')}</small>}
    </div>
  );
}

function SessionReceipts({ items }: { items: CodexCard['receipts'] }) {
  const [expanded, setExpanded] = useState(false);
  const groups = Map.groupBy(items, (item, index) => index > 0 && item.deliveryMode === 'appended_current_turn'
    && item.receiptState === 'running' && !item.unreachable && !item.executionFailure ? 'received' : 'active');
  const received = groups.get('received');
  const visible = expanded ? items : groups.get('active') ?? [];
  return (
    <section className="island-receipt">
      <div className="island-receipt-heading">
        <span className="island-receipt-project">Codex · {items[0]!.projectPath}</span>
        {received && (
          <button type="button" className="island-text-button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            <span>{received.length} 条补充</span>
            {!expanded && <span>{receiptLabel(received[0]!)}</span>}
            <ChevronDown size={13} aria-hidden="true" />
          </button>
        )}
      </div>
      {visible.map(item => (
        <div className="island-receipt-entry" key={item.dispatchId}>
          <p className="whitespace-pre-wrap">{item.userRawText}</p>
          <span role="status" data-state={item.unreachable ? 'unreachable' : item.receiptState}>
            {item.executionFailure === 'interrupted' ? '执行已中断' : item.executionFailure ? '执行失败'
              : item.unreachable ? '连接已断开，进度未确认' : item.receiptState === 'failed' ? '投递失败' : receiptLabel(item)}
          </span>
          {!item.executionFailure && (item.receiptState === 'unknown' || item.receiptState === 'failed') &&
            <RetryDispatch key={String(item.withContext)} {...item} />}
        </div>
      ))}
    </section>
  );
}
function LocalSummary({ card }: { card: LocalCard }) {
  const { task } = card;
  const detail = useAppStore(state => state.taskDetails[task.id]);
  const refresh = useAppStore(state => state.refreshTask);
  useEffect(() => {
    if (task.status === 'succeeded' && (!detail || detail.task.updatedAt !== task.updatedAt)) {
      void refresh(task.id).catch(() => {});
    }
  }, [task.id, task.status, task.updatedAt, detail?.task.updatedAt, refresh]);
  if (task.status === 'running') return <LiveActivity task={task} />;
  const answer = task.status === 'succeeded' ? latestAnswer(task, detail) : undefined;
  const text = answer ? splitSuggestions(answer.text).body : taskSummaryText(task);
  const { summary, pair, caveat } = taskBrief(task, text);
  const copy = pair && text.trimStart().startsWith('|') ? '' : cardLine(summary, '打开详情查看任务内容。');
  const caution = [omittedCaution(summary, copy), caveat].filter(Boolean).join(' · ');
  return <>
    {copy && copy !== card.title && copy !== card.status && <p className="island-task-lead">{copy}</p>}
    {pair}
    {caution && <p className="island-task-caution">{caution}</p>}
  </>;
}

function CodexSummary({ card }: { card: CodexCard }) {
  const { receipts, delivery } = card;
  const result = delivery?.external?.verification;
  if (receipts.length || !result) {
    const problems = receipts.filter(item => item.receiptState === 'unknown' || item.receiptState === 'failed' || item.unreachable);
    const queued = receipts.findLast(item => item.receiptState === 'queued');
    const latest = receipts.at(-1)!;
    return <div className="island-task-lead">
      {problems.length ? <>
        {problems.some(item => item.unreachable) && <p>连接已断开，进度未确认</p>}
        {problems.some(item => item.receiptState === 'unknown') && <p>投递未确认，Wick 不会自动重发</p>}
        {problems.some(item => item.receiptState === 'failed' && !item.executionFailure) && <p>投递失败，可在详情中确认后重试。</p>}
        {problems.some(item => item.executionFailure === 'interrupted') && <p>执行已中断</p>}
      </> : !queued && <p>Codex · {receiptLabel(latest)}</p>}
      {queued && <p className="island-task-caution">{receiptLabel(queued)}</p>}
      {delivery && <small>还有较早的结果，可在详情中查看</small>}
    </div>;
  }
  const { reportedItems, verifiedItems, unverifiedGaps, needsUserDecision, pendingNextTurnSupplements } = result;
  const decision = needsUserDecision.find(choice => choice !== '是否需要进一步验证');
  const report = cardLine(reportedItems[0] ?? '', '');
  const caution = omittedCaution(reportedItems[0] ?? '', report);
  const metrics: { label: string; value: string; pending?: boolean }[] = [];
  if (verifiedItems.some(item => item.startsWith('接口未改动（git diff · '))) metrics.push({ label: '接口文件', value: '未改动' });
  if (verifiedItems.some(item => item.startsWith('测试通过（协议）'))) metrics.push({ label: '常规测试', value: '已通过' });
  if (verifiedItems.some(item => item.startsWith('单元测试通过（协议）'))) metrics.push({ label: '单元测试', value: '已通过' });
  if (verifiedItems.some(item => item.startsWith('移动端测试通过'))) metrics.push({ label: '移动端测试', value: '已通过' });
  if (unverifiedGaps.includes('移动端验证记录')) metrics.splice(1, 0, { label: '手机端', value: '待验证', pending: true });
  const moreGaps = unverifiedGaps.filter(item => item !== '移动端验证记录');
  const gaps = [...new Set(moreGaps.map(gapLabel))];
  const gap = gaps[0] === '常规测试结果' ? '常规测试还没有通过记录'
    : gaps.length ? gaps.slice(0, 2).join('、') + (gaps.length > 2 ? '等' : '') + '还需核实' : '';
  const failure = stepFailureNotice(verifiedItems);
  const note = [failure?.text, gap].filter(Boolean).join('。');
  return <>
    {report && <p className="island-task-lead">Codex 自报 · {report}</p>}
    {caution && <p className="island-task-caution">Codex 提醒 · {caution}</p>}
    {metrics.length > 0 && <div className="island-task-facts">
      {metrics.slice(0, 2).map(({ label, value, pending }) => <div key={label} data-pending={pending}>
        <span>{pending ? <Clock size={14} /> : <Code size={15} />}{label}</span><strong>{value}</strong>
      </div>)}
    </div>}
    {note && <p className={failure && !failure.testedLater ? 'island-task-caution' : 'island-task-note'}>{note}</p>}
    {pendingNextTurnSupplements.length > 0 && <p className="island-task-caution">有补充尚未在本轮生效</p>}
    {decision && <p className="island-task-caution">待决定 · {cardLine(decision, '请查看详情')}</p>}
  </>;
}

export function CodexDetails({ card }: { card: CodexCard }) {
  const { receipts, delivery } = card;
  return <div className="island-codex-report">
    {receipts.length > 0 && <SessionReceipts items={receipts} />}
    {delivery?.external && <>
      <strong>{card.receipts.length ? '较早的结果' : card.title}</strong>
      <ExternalBrief key={delivery.taskId} title={delivery.title} external={delivery.external} islandDispatchId={delivery.taskId} />
    </>}
  </div>;
}

export function IslandTaskCard({ card, onSearch, onDetails, onIntervene, onVerify, disabled }: {
  card: TaskCard;
  onSearch: () => void;
  onDetails: () => void;
  onIntervene: (taskId: string, action: 'pause' | 'cancel') => void;
  onVerify?: () => void;
  disabled: boolean;
}) {
  return <article className="island-task-card" data-testid="island-current-task" aria-labelledby="island-front-title">
    <header className="island-task-heading">
      <TaskTitle card={card} disabled={disabled} onOpen={onSearch} />
      {card.kind === 'task' && card.task.status === 'running' ? <div className="island-task-controls">
        <button type="button" className="island-slot-button" aria-label="暂停" aria-describedby="island-front-title"
          title="暂停" onClick={() => onIntervene(card.id, 'pause')}><Pause size={16} /></button>
        <button type="button" className="island-slot-button" aria-label="取消" aria-describedby="island-front-title"
          title="停止任务" onClick={() => onIntervene(card.id, 'cancel')}><Stop size={16} /></button>
      </div> : <span className="island-task-badge">{card.status}</span>}
    </header>
    <div className="island-task-result" key={card.id}>
      {card.kind === 'task' ? <LocalSummary card={card} /> : <CodexSummary card={card} />}
    </div>
    <footer className="island-task-actions">
      <button type="button" className="island-text-button" onClick={onDetails}>查看详情 <ArrowRight size={16} /></button>
      {card.kind === 'codex' && onVerify && mobileCheckSource(card) && <button type="button" className="island-run-check"
        disabled={disabled} onClick={onVerify}><Play size={13} aria-hidden="true" />也测下手机端</button>}
    </footer>
  </article>;
}
