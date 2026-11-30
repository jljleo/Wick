import { useEffect, useRef, useState, type JSX, type PointerEvent } from 'react';
import { More } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { selectPendingInterventions, selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { QuickLookView } from '../components/QuickLookView.tsx';
import { WallaBuddySvg, type BuddyMood } from './WallaBuddySvg.tsx';
import { CommandBar } from './CommandBar.tsx';
import { GlanceBubble } from './GlanceBubble.tsx';
import './companion.css';

interface DragSession {
  pointerId: number;
  startX: number;
  startY: number;
  originX: number;
  originY: number;
  dragged: boolean;
  rafId: number | null;
  lastX: number;
  lastY: number;
}

const DRAG_THRESHOLD_PX = 4;

export function CompanionRoot(): JSX.Element {
  const state = useAppStore(state => state.companionState);
  const workspace = useAppStore(state => state.workspace);
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const [draft, setDraft] = useState('');
  const [previewDraftDirty, setPreviewDraftDirty] = useState(false);
  const mode = state?.mode ?? 'buddy';
  const previousMode = useRef(mode);
  const [target, setTarget] = useState<BrowserTarget | undefined>();
  const request = useRef<{ operationId: string; requestId: string; taskId?: string } | null>(null);
  const dragRef = useRef<DragSession | null>(null);
  const suppressClickRef = useRef(false);

  useEffect(() => {
    for (const task of workspace?.tasks ?? []) {
      if (task.archivedAt === null && !details[task.id]) void refreshTask(task.id).catch(() => {});
    }
  }, [workspace, details, refreshTask]);

  useEffect(() => {
    if (previousMode.current === 'preview' && mode !== 'preview') {
      setPreviewDraftDirty(false);
      void window.goallead?.setCompanionDraftDirty({ dirty: false });
    }
    previousMode.current = mode;
  }, [mode]);

  useEffect(() => {
    if (mode !== 'preview') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !previewDraftDirty) {
        void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mode, previewDraftDirty]);

  useEffect(() => () => {
    const active = dragRef.current;
    if (active?.rafId !== null && active?.rafId !== undefined) cancelAnimationFrame(active.rafId);
  }, []);

  const tasks = selectWorkTasks(workspace?.tasks ?? [], state?.homeTaskId ?? null).filter(task => task.archivedAt === null);
  const pending = selectPendingInterventions(tasks);
  const mood: BuddyMood = pending.length ? 'waiting' : tasks.some(task => task.status === 'failed') ? 'failed'
    : tasks.some(task => task.status === 'running') ? 'running' : tasks.some(task => task.status === 'paused') ? 'paused' : 'idle';
  const recentReply = tasks.some(task => details[task.id]?.messages.some(message => message.role === 'assistant'));
  const fallbackTask = [...tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
  const activePreviewTaskId = state?.previewTaskId ?? fallbackTask?.id ?? null;

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    const originX = state?.bounds.x ?? 0;
    const originY = state?.bounds.y ?? 0;
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.screenX,
      startY: event.screenY,
      originX,
      originY,
      dragged: false,
      rafId: null,
      lastX: originX,
      lastY: originY,
    };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };

  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const dx = event.screenX - drag.startX;
    const dy = event.screenY - drag.startY;
    if (!drag.dragged && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
    drag.dragged = true;
    drag.lastX = Math.round(drag.originX + dx);
    drag.lastY = Math.round(drag.originY + dy);
    if (drag.rafId === null) {
      drag.rafId = requestAnimationFrame(() => {
        const current = dragRef.current;
        if (!current) return;
        current.rafId = null;
        void getDesktopApi().moveCompanion({ x: current.lastX, y: current.lastY, commit: false }).catch(() => {});
      });
    }
  };

  const finishDrag = (event: PointerEvent<HTMLButtonElement>, commitFromEvent: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.rafId !== null) {
      cancelAnimationFrame(drag.rafId);
      drag.rafId = null;
    }
    event.currentTarget.releasePointerCapture?.(event.pointerId);
    if (drag.dragged) {
      const finalX = commitFromEvent ? Math.round(drag.originX + (event.screenX - drag.startX)) : drag.lastX;
      const finalY = commitFromEvent ? Math.round(drag.originY + (event.screenY - drag.startY)) : drag.lastY;
      suppressClickRef.current = true;
      void getDesktopApi().moveCompanion({ x: finalX, y: finalY, commit: true }).catch(() => {});
    }
    dragRef.current = null;
  };

  const openMenu = () => {
    void getDesktopApi().showCompanionMenu().catch(() => {});
  };

  return (
    <main data-testid="companion-root" className={`companion-root companion-${mode}`} style={{ background: 'transparent' }}>
      {mode === 'buddy' && (
        <>
          <button
            type="button"
            className="buddy-button"
            aria-label="WALLA 桌面伴侣"
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={event => finishDrag(event, true)}
            onPointerCancel={event => finishDrag(event, false)}
            onContextMenu={event => { event.preventDefault(); openMenu(); }}
            onClick={() => {
              if (suppressClickRef.current) {
                suppressClickRef.current = false;
                return;
              }
              void getDesktopApi().setCompanionMode(pending.length || recentReply ? { mode: 'bubble', focus: false } : { mode: 'command', focus: true });
            }}
          >
            <WallaBuddySvg mood={mood} reduceMotion={state?.reduceMotion ?? false} />
            {pending.length > 0 && <span className="buddy-badge" data-testid="companion-pending-badge">{pending.length}</span>}
          </button>
          <button
            type="button"
            className="buddy-menu-trigger"
            aria-label="伴侣快捷操作"
            onClick={openMenu}
          >
            <More size={14} strokeWidth={1.6} aria-hidden="true" />
          </button>
        </>
      )}
      {mode === 'command' && <CommandBar draft={draft} setDraft={setDraft} target={target} setTarget={setTarget} request={request} />}
      {mode === 'bubble' && <GlanceBubble />}
      {mode === 'preview' && (activePreviewTaskId && tasks.some(task => task.id === activePreviewTaskId) ? <div className="companion-preview-surface"><QuickLookView taskId={activePreviewTaskId} onClose={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false })} onOpenInWorkbench={taskId => { void getDesktopApi().openMainWindow({ view: 'workbench', taskId }); void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false }); }} onDraftDirtyChange={dirty => { setPreviewDraftDirty(dirty); void getDesktopApi().setCompanionDraftDirty({ dirty }); }} /></div> : <div className="companion-preview-surface"><p>任务不可用。</p><button type="button" onClick={() => void getDesktopApi().setCompanionMode({ mode: 'buddy', focus: false })}>回到小方盒</button></div>)}
    </main>
  );
}
