import { useState } from 'react';
import { ChevronRight } from 'reicon-react';
import type { TaskDetail } from '../../storage/workspace-contract.ts';
import { Progress } from '../components/ui/progress.tsx';
import { cardLine } from '../../shared/brief.ts';
import { countEventFileArtifacts, countEventScreenshots } from '../lib/event-artifacts.ts';
import { ArtifactGallery } from './ArtifactGallery.tsx';

export function ExecutionTimeline({
  detail,
  runId,
  onToggle,
}: {
  detail: TaskDetail;
  runId: string | null;
  onToggle?: () => void;
}) {
  const [expandedRun, setExpandedRun] = useState<string | null>();
  const { task } = detail;
  const run = detail.runs.find(item => item.id === runId);
  const running = !task.paused && task.status !== 'waiting' && task.status !== 'paused'
    && (run?.status === 'running' || (task.status === 'running' && task.latestRun?.id === runId));
  const events = detail.events.filter(event => event.runId === runId);
  const screenshots = countEventScreenshots(events);
  const files = countEventFileArtifacts(events);
  const ephemeral = events.reduce((count, event) => count + (event.screenAttachments?.filter(
    attachment => attachment.ephemeral && attachment.path === null,
  ).length ?? 0), 0);
  // 创建轮次之前的失败没有对应的系统消息。重试开工后不再提示旧失败。
  const lastStart = (detail.runs[0] ?? task.latestRun)?.startedAt;
  const failedStart = runId === null && events.findLast(event => event.kind === 'status'
    && event.text.startsWith('启动失败：') && (!lastStart || event.at > lastStart));
  const warning = runId === null && events.findLast(event => event.kind === 'error' && event.text.trim());
  if (!running && !screenshots && !files && !ephemeral && !failedStart && !warning) return null;

  const latest = events.findLast(event => event.kind !== 'message' && !event.usage
    && event.text !== '模型用量' && event.text.trim());
  const showProgress = latest?.kind === 'change' || (latest?.kind === 'status' && latest === events.at(-1)
    && /^(模型服务暂时不可用，正在自动重试|摘要请求正在重试|正在压缩历史上下文)/.test(latest.text));
  const progress = cardLine(showProgress ? latest.text : '', events.length ? '正在执行' : '等待执行进展');
  const attachments = [screenshots && `${screenshots} 张截图`, files && `${files} 个文件`].filter(Boolean).join(' · ');

  return (
    <div className="text-[12px] text-[var(--text-secondary)]">
      {failedStart && <p className="m-0 px-3 py-1 text-[var(--status-red)]">{cardLine(failedStart.text, '任务启动失败。')}</p>}
      {warning && <p className="m-0 px-3 py-1 text-[var(--status-amber)]">{cardLine(warning.text, '恢复历史记录时遇到问题。')}</p>}
      {running && (
        <>
          <div className="truncate px-3 py-2">{progress}</div>
          <Progress ariaLabel="当前执行进度" active className="mx-3 mb-2 h-1 w-[calc(100%-24px)]" />
        </>
      )}
      {ephemeral > 0 && (
        <div className="px-3 py-1 text-[var(--text-muted)]">已仅当轮发送 {ephemeral} 张图片（未落盘）</div>
      )}
      {attachments && (
        <details
          key={`${runId}:${running}`}
          className="group/attachments rounded-lg"
          onToggle={event => {
            if (event.currentTarget.open) setExpandedRun(runId);
            // 首次展开后才挂载附件，等内容撑开再判断是否贴底。
            if (onToggle) requestAnimationFrame(onToggle);
          }}
        >
          <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-medium text-[var(--text-primary)] select-none [&::-webkit-details-marker]:hidden">
            <span className="min-w-0 flex-1 truncate">{attachments}</span>
            <ChevronRight size={13} className="shrink-0 transition-transform group-open/attachments:rotate-90" aria-hidden="true" />
          </summary>
          {expandedRun === runId && (
            <div className="px-3 pb-3">
              <ArtifactGallery detail={detail} eventIds={events.map(event => event.id)} />
            </div>
          )}
        </details>
      )}
    </div>
  );
}
