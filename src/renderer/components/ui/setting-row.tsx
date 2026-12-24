import type { ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';

export function SettingSection({
  title,
  aside,
  children,
  className,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('space-y-4', className)}>
      {aside ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="m-0 text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">{title}</h2>
          {aside}
        </div>
      ) : (
        <h2 className="m-0 text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">{title}</h2>
      )}
      {children}
    </section>
  );
}

export function SettingsPageHeader({
  title,
  description,
  aside,
}: {
  title: ReactNode;
  description: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <header className="settings-page-header flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0 flex-1 basis-72 space-y-1">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">{title}</h1>
        <p data-testid="settings-page-description" className="m-0 max-w-[640px] text-[12px] leading-relaxed text-[var(--text-secondary)]">
          {description}
        </p>
      </div>
      {aside}
    </header>
  );
}

export function SettingRow({
  as = 'div',
  label,
  description,
  children,
  className,
}: {
  as?: 'div' | 'label';
  label: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const Component = as;
  return (
    <Component
      className={cn(
        'setting-row -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45',
        className,
      )}
    >
      {description ? (
        <span className="min-w-0 space-y-0.5">
          <span className="block text-[14px] font-medium text-[var(--text-primary)]">{label}</span>
          <span className="block max-w-[560px] text-[12px] leading-relaxed text-[var(--text-secondary)]">{description}</span>
        </span>
      ) : (
        <span className="min-w-0 text-[14px] font-medium text-[var(--text-primary)]">{label}</span>
      )}
      {children}
    </Component>
  );
}
