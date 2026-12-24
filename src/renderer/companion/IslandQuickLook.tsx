import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { QuickLookView } from '../components/QuickLookView.tsx';
import { useAppStore } from '../store/app-store.ts';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

const ESCAPE_HINT_MS = 1800;

export interface IslandQuickLookProps {
  taskId: string;
  onClose: () => void;
  onOpenInWorkbench: (taskId: string) => void;
  onDraftDirtyChange: (dirty: boolean) => void;
}

export function IslandQuickLook({
  taskId,
  onClose,
  onOpenInWorkbench,
  onDraftDirtyChange,
}: IslandQuickLookProps): JSX.Element {
  const task = useAppStore(state => state.workspace?.tasks.find(item => item.id === taskId));
  const [draftDirty, setDraftDirty] = useState(false);
  const [escapeHint, setEscapeHint] = useState(false);
  const escapeArmedUntil = useRef(0);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const valid = Boolean(task && task.archivedAt === null);

  useEffect(() => {
    setDraftDirty(false);
    setEscapeHint(false);
  }, [taskId]);

  useEffect(() => {
    if (!escapeHint) return;
    if (!draftDirty) { setEscapeHint(false); return; }
    const timer = setTimeout(() => setEscapeHint(false), ESCAPE_HINT_MS);
    return () => clearTimeout(timer);
  }, [escapeHint, draftDirty]);

  // 任务消失时必须主动放弃草稿态，否则父级的 draftDirty 会把岛体永久钉在“有草稿”状态。
  useEffect(() => {
    if (valid) return;
    setDraftDirty(false);
    onDraftDirtyChange(false);
  }, [valid, onDraftDirtyChange]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      event.preventDefault();
      if (valid && draftDirty && Date.now() > escapeArmedUntil.current) {
        // Escape must never be silently dead while a draft exists.
        escapeArmedUntil.current = Date.now() + ESCAPE_HINT_MS;
        setEscapeHint(true);
        return;
      }
      closeRef.current();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [draftDirty, valid]);

  if (!valid) {
    return (
      <section
        className="island-quicklook island-quicklook-fallback"
        data-testid="island-quicklook"
        aria-label="岛内预览"
      >
        <p className="island-quicklook-fallback-title">任务不存在或已归档</p>
        <p className="island-quicklook-fallback-note">返回工作台刷新任务列表，或收起预览继续对话。</p>
        <button type="button" className="island-button is-primary" onClick={onClose}>
          收起预览
        </button>
      </section>
    );
  }

  return (
    <section className="island-quicklook" data-testid="island-quicklook" aria-label="岛内预览">
      <div className="island-quicklook-body">
        {escapeHint && <p role="status" className="island-quicklook-fallback-note">再按一次 Esc 放弃草稿并收起</p>}
        <QuickLookView
          key={taskId}
          showVoiceInput
          taskId={taskId}
          onClose={onClose}
          onOpenInWorkbench={onOpenInWorkbench}
          onDraftDirtyChange={dirty => {
            setDraftDirty(dirty);
            onDraftDirtyChange(dirty);
          }}
        />
      </div>
    </section>
  );
}
