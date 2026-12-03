import { cn } from '../../lib/cn.ts';

export interface ProgressProps {
  value?: number;
  max?: number;
  ariaLabel?: string;
  active?: boolean;
  tone?: 'accent' | 'error' | 'muted';
  className?: string;
}

export function Progress({ value, max = 1, ariaLabel = '进度', active = false, tone = 'accent', className }: ProgressProps) {
  const determinate = typeof value === 'number' && Number.isFinite(value);
  const percent = determinate ? Math.max(0, Math.min(100, (value / Math.max(1, max)) * 100)) : undefined;
  const barTone =
    tone === 'error'
      ? 'bg-[var(--status-red)]'
      : tone === 'muted'
        ? 'bg-[var(--text-muted)]/45'
        : 'bg-[var(--accent-solid)]';

  return (
    <div
      role="progressbar"
      aria-label={ariaLabel}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={determinate ? value : undefined}
      aria-valuetext={!determinate ? (active ? '正在执行' : '未提供进度') : undefined}
      className={cn('h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]', className)}
    >
      <div
        className={cn(
          'h-full rounded-full',
          barTone,
          determinate && 'transition-[width] duration-300',
          !determinate && (active ? 'progress-indeterminate' : 'w-full opacity-50'),
        )}
        style={percent === undefined ? undefined : { width: `${percent}%` }}
      />
    </div>
  );
}
