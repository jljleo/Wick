import { useEffect, useState } from 'react';
import type { PermissionSetupSnapshot, PermissionSetupStep } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';

const STALE_ACCESSIBILITY_HINT_MS = 4000;

function waitingButtonLabel(kind: PermissionSetupStep['kind']): string {
  if (kind === 'accessibility') return '等待开启「辅助功能」…';
  if (kind === 'screenRecording') return '等待开启「屏幕录制」…';
  if (kind === 'model') return '等待配置模型…';
  return '等待开启「麦克风」…';
}

export function IslandPermissionSetup({
  snapshot,
  onLater,
}: {
  snapshot?: PermissionSetupSnapshot;
  onLater?: () => void;
}) {
  const steps = snapshot?.steps ?? [];
  const total = snapshot?.totalSteps || steps.length;
  const completed = snapshot?.completedCount ?? 0;
  const step = snapshot?.completedFlash ? undefined : steps[0];
  const isWaiting = Boolean(step && snapshot?.waitingKind === step.kind && !step.restartRequired);
  const waitingAccessibility = isWaiting && step?.kind === 'accessibility';
  const [showStaleAccessibilityHint, setShowStaleAccessibilityHint] = useState(false);

  useEffect(() => {
    setShowStaleAccessibilityHint(false);
    if (!waitingAccessibility) return;
    const timer = setTimeout(() => setShowStaleAccessibilityHint(true), STALE_ACCESSIBILITY_HINT_MS);
    return () => clearTimeout(timer);
  }, [waitingAccessibility]);

  if (snapshot?.completedFlash) {
    return (
      <section className="island-permission-setup" role="status" aria-label="权限设置已完成">
        {total > 0 && (
          <div
            className="island-permission-progress"
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={total}
            aria-valuenow={total}
            aria-label={`共 ${total} 步，已全部完成`}
          >
            {Array.from({ length: total }, (_, index) => (
              <i key={index} className="done" aria-hidden="true" />
            ))}
          </div>
        )}
        <div className="island-permission-done-badge" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
            <path d="M20 6 9 17l-5-5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </div>
        <h2>全部准备好了</h2>
        <p>各项准备已就绪，随时可以开始使用 Wick。</p>
      </section>
    );
  }

  if (!step) return null;

  const handlePrimaryAction = () => {
    if (step.kind === 'model') {
      void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'model-usage' }).catch(() => {});
      onLater?.();
      return;
    }
    if (step.kind === 'accessibility') {
      void getDesktopApi().openAccessibilitySettings().catch(() => {});
      return;
    }
    if (step.kind === 'screenRecording') {
      if (step.restartRequired) {
        void getDesktopApi().relaunchApp().catch(() => {});
      } else {
        void getDesktopApi().openScreenPermissionSettings().catch(() => {});
      }
      return;
    }
    void getDesktopApi()
      .getVoiceState()
      .then(state =>
        state.permissions.microphone === 'not-determined'
          ? getDesktopApi().requestVoicePermission()
          : getDesktopApi().openVoicePermissionSettings({ kind: 'microphone' }),
      )
      .catch(() => {});
  };

  return (
    <section className="island-permission-setup" aria-label="权限设置">
      <div
        className="island-permission-progress"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={completed}
        aria-label={`共 ${total} 步，已完成 ${completed} 步`}
      >
        {Array.from({ length: total }, (_, index) => (
          <i
            key={index}
            className={index < completed ? 'done' : index === completed ? 'current' : ''}
            aria-hidden="true"
          />
        ))}
      </div>
      <h2>{step.title}</h2>
      <p>{step.description}</p>
      <button
        type="button"
        className={`island-permission-primary${isWaiting ? ' is-waiting' : ''}`}
        onClick={handlePrimaryAction}
      >
        {isWaiting && <span className="island-permission-spinner" aria-hidden="true" />}
        <span>{isWaiting ? waitingButtonLabel(step.kind) : step.actionLabel}</span>
      </button>
      <div className="island-permission-footer">
        {isWaiting && (
          <span className="island-permission-hint">
            {showStaleAccessibilityHint
              ? '若开关已开启仍未生效，可在列表中先点「-」移除再重新添加 Wick'
              : '打开系统开关后自动继续'}
          </span>
        )}
        {step.kind === 'screenRecording' && step.restartRequired && (
          <button
            type="button"
            className="island-permission-later"
            onClick={() => void getDesktopApi().openScreenPermissionSettings().catch(() => {})}
          >
            重新打开系统设置
          </button>
        )}
        <button type="button" className="island-permission-later" onClick={onLater}>
          稍后设置
        </button>
      </div>
    </section>
  );
}
