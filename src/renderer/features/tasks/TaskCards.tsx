import { ArrowRight } from 'lucide-react';
import type { TaskSummary, WorkspaceProject } from '../../../workspace-contract.ts';
import { formatTime, participantStatusLabels, taskStatusLabels } from '../../lib/format.ts';
import { useShell } from '../../stores/shell.ts';

function taskLabel(task: TaskSummary) {
  const pending = task.pending[0];
  return pending?.request?.prompt ?? pending?.plan?.summary ?? task.error ?? task.action ?? '尚未执行';
}

function pendingAction(task: TaskSummary) {
  const pending = task.pending[0];
  if (!pending) return task.status === 'failed' || task.status === 'interrupted' ? '查看异常' : task.status === 'running' ? '查看进度' : '查看';
  if (pending.plan) return '确认方案';
  return pending.request?.kind === 'confirmation' ? '确认请求' : '回答问题';
}

export function AlertCard({ task, projects }: { task: TaskSummary; projects: WorkspaceProject[] }) {
  const openTask = useShell(state => state.openTask);
  const failed = task.status === 'failed' || task.status === 'interrupted';
  return (
    <button type="button" className={`alert-card${failed ? ' error' : ''}`} data-task-id={task.id} onClick={event => openTask(task.id, event.currentTarget)}>
      <span className={`status-tag ${task.status}`}>{failed ? '执行异常' : '待处理'}</span>
      <span className="alert-copy">
        <strong>{task.title}</strong>
        <span>{projects.find(project => project.id === task.projectId)?.name ?? '已删除项目'} · {taskLabel(task)}</span>
      </span>
      <span className="alert-action">{pendingAction(task)} <ArrowRight aria-hidden="true" /></span>
    </button>
  );
}

export function MonitorCard({ task, projects }: { task: TaskSummary; projects: WorkspaceProject[] }) {
  const openTask = useShell(state => state.openTask);
  const activeMembers = task.participants.filter(member => ['starting', 'running', 'stopping'].includes(member.status));
  const single = activeMembers.length === 1;
  return (
    <button type="button" className="monitor-card" data-task-id={task.id} onClick={event => openTask(task.id, event.currentTarget)}>
      <span className="monitor-top">
        <span className={`status-tag ${task.status}`}>{taskStatusLabels[task.status]}</span>
        <span className="work-meta">{projects.find(project => project.id === task.projectId)?.name ?? '已删除项目'}</span>
      </span>
      <strong className="monitor-title">{task.title}</strong>
      <span className="monitor-action">{task.action}</span>
      <span className="session-list">
        {activeMembers.map(member => (
          <span className="session-line" key={member.sessionId}>
            <span className={`session-state ${member.status}`} aria-label={participantStatusLabels[member.status]} title={participantStatusLabels[member.status]} />
            <span><strong>{member.name}</strong>{single && member.action === task.action ? null : <small>{member.action}</small>}</span>
            {single && member.status === task.status ? null : <span>{participantStatusLabels[member.status]}</span>}
          </span>
        ))}
      </span>
      <span className="monitor-footer"><span>最近更新 {formatTime(task.updatedAt)}</span><span>查看任务 <ArrowRight aria-hidden="true" /></span></span>
    </button>
  );
}

export function TaskCard({ task, projects, history = false }: { task: TaskSummary; projects: WorkspaceProject[]; history?: boolean }) {
  const openTask = useShell(state => state.openTask);
  const agent = task.pending[0]?.agentName ?? task.participants[0]?.name ?? '通用 Agent';
  return (
    <button type="button" className="work-row" data-task-id={task.id} onClick={event => openTask(task.id, event.currentTarget)}>
      <span className="work-main">
        <span className="work-meta">
          <span>{projects.find(project => project.id === task.projectId)?.name ?? '已删除项目'}</span>
          <span aria-hidden="true">·</span><span>{agent}</span>
        </span>
        <strong>{task.title}</strong>
        <span className="work-description">{taskLabel(task)}</span>
      </span>
      <span className="work-trailing">
        <span className={`status-tag ${task.status}`}>{taskStatusLabels[task.status]}</span>
        <span className="work-open">{pendingAction(task) || (history ? '查看记录' : '查看')} <ArrowRight aria-hidden="true" /></span>
      </span>
    </button>
  );
}
