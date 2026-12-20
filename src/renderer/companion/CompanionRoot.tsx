import { useEffect, useRef, useState, type CSSProperties, type JSX, type PointerEvent } from 'react';
import type { IslandDisplayForm, IslandDisplayGeometry, IslandSurface } from '../../electron/island-machine.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { IslandApprovalCard } from './IslandApprovalCard.tsx';
import { IslandDeliveryCard } from './IslandDeliveryCard.tsx';
import { IslandDrawer } from './IslandDrawer.tsx';
import { IslandDropZone } from './IslandDropZone.tsx';
import { IslandHoverPeek } from './IslandHoverPeek.tsx';
import { IslandLiveWings } from './IslandLiveWings.tsx';
import { IslandOfferCard } from './IslandOfferCard.tsx';
import { IslandQuickLook } from './IslandQuickLook.tsx';
import { IslandDesktopControlBanner } from './IslandDesktopControlBanner.tsx';
import { IslandVoiceListening } from './IslandVoiceListening.tsx';
import { ISLAND_HIT_SELECTOR, ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './companion.css';

const HOVER_OPEN_DELAY_MS = 170;
const HOVER_LEAVE_DELAY_MS = 55;
/** Unattended Tier-1 offer auto-popups quiet down after this long; hovering or the `···` menu pauses it. */
export const OFFER_AUTO_COLLAPSE_MS = 12_000;

const FALLBACK_GEOMETRY: IslandDisplayGeometry = {
  form: 'pill',
  displayId: 0,
  notchWidth: 0,
  notchHeight: 0,
  safeAreaTop: 0,
  canvasWidth: 720,
  canvasHeight: 560,
};

function IslandEars(): JSX.Element {
  return (
    <>
      <svg className="island-ear island-ear-left" data-testid="island-ear" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
        <path d="M12 0H0C6.6 0 12 5.4 12 12V0Z" />
      </svg>
      <svg className="island-ear island-ear-right" data-testid="island-ear" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
        <path d="M12 0H0C6.6 0 12 5.4 12 12V0Z" />
      </svg>
    </>
  );
}

function IslandFrame({
  surface,
  form,
  expanded = false,
  modifier,
  children,
}: {
  surface: IslandSurface;
  form: IslandDisplayForm;
  expanded?: boolean;
  modifier?: string;
  children: JSX.Element | null | Array<JSX.Element | false | null>;
}): JSX.Element {
  const notch = form === 'notch';
  return (
    <section
      data-testid="island-shell"
      data-island-hit="true"
      data-island-surface={surface}
      data-island-form={form}
      className={`island-shell island-form-${form} island-surface-${surface}${notch && surface !== 'idle' ? ' has-ears' : ''}${modifier ? ` ${modifier}` : ''}`}
      style={expanded ? { paddingTop: 'max(8px, var(--island-safe-top))' } : undefined}
    >
      {notch && <IslandEars />}
      {children}
    </section>
  );
}

function hitTarget(target: EventTarget | null): boolean {
  return target instanceof Element && Boolean(target.closest(ISLAND_HIT_SELECTOR));
}

/** Top-edge quiet count after an offer auto-popup collapses; it never hides the queued item. */
function IslandQuietCount({ count, onOpen }: { count: number; onOpen: () => void }): JSX.Element {
  return (
    <button
      type="button"
      data-testid="island-overflow-badge"
      className="island-quiet-count"
      aria-label={`还有 ${count} 项待看`}
      title={`还有 ${count} 项待看`}
      onClick={onOpen}
    >
      +{count}
    </button>
  );
}

export function CompanionRoot(): JSX.Element {
  const state = useAppStore(state => state.companionState);
  const workspace = useAppStore(state => state.workspace);
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const lastError = useAppStore(state => state.lastError);
  // The island meter updates several times per second. Keep those updates inside
  // IslandVoiceListening instead of rerendering the whole companion tree.
  const voicePhase = useAppStore(state => state.voiceState?.phase ?? null);
  const voiceErrorMessage = useAppStore(state => state.voiceState?.error ?? null);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const agentState = useAppStore(state => state.agentState);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const bootstrapFailed = useAppStore(state => state.bootstrapFailed);
  const reloadAll = useAppStore(state => state.reloadAll);
  const [draft, setDraft] = useState('');
  const [dropNotice, setDropNotice] = useState<string | null>(null);
  const [previewDraftDirty, setPreviewDraftDirty] = useState(false);
  const [offerHovered, setOfferHovered] = useState(false);
  const [offerMenuOpen, setOfferMenuOpen] = useState(false);
  const [voiceAuthOpened, setVoiceAuthOpened] = useState(false);
  const request = useRef<{ operationId: string; requestId: string; taskId?: string; text: string; stagedImageIds: string[] } | null>(null);
  const passthroughRef = useRef<boolean | null>(null);
  const overIslandRef = useRef(false);
  const previewWasOpenRef = useRef(false);
  const leaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverOpenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoveringRef = useRef(false);

  const surface = state?.surface ?? 'idle';
  const geometry = state?.displayGeometry ?? FALLBACK_GEOMETRY;
  const reduceMotion = state?.reduceMotion ?? false;
  const projection = state?.projection ?? null;
  const focusCard = projection?.focusCard ?? null;
  const offerCard = focusCard?.kind === 'offer' ? focusCard.offer : null;
  const offerId = offerCard?.offerId ?? null;
  const overflowCount = projection?.overflowCount ?? 0;
  const pendingCount = projection?.pendingCount ?? 0;
  const tasks = selectWorkTasks(workspace?.tasks ?? [], state?.homeTaskId ?? null).filter(task => task.archivedAt === null);
  const renderedSurface = surface;
  const voiceError = renderedSurface === 'voice_listening' && voicePhase === 'error' && Boolean(voiceErrorMessage);
  const quickLookTaskId = state?.previewTaskId ?? null;
  const showQuickLook = renderedSurface === 'input' && Boolean(quickLookTaskId);
  const renderedSurfaceRef = useRef(renderedSurface);
  // 表面切换会重排命中区域：切离 hover_peek 时清掉 hover 标记；切入 hover_peek 时保留 hoveringRef 与指针命中，否则移出无法收拢。
  if (renderedSurfaceRef.current !== renderedSurface) {
    const previousSurface = renderedSurfaceRef.current;
    renderedSurfaceRef.current = renderedSurface;
    hoveringRef.current = renderedSurface === 'hover_peek';
    if (!(previousSurface === 'idle' && renderedSurface === 'hover_peek')) {
      overIslandRef.current = false;
    }
  }

  const clearTimer = (timer: { current: ReturnType<typeof setTimeout> | null }) => {
    if (timer.current !== null) {
      clearTimeout(timer.current);
      timer.current = null;
    }
  };

  // 自动轻收只属于 `offer` 自动弹出层：悬停卡片或打开 `···` 菜单时暂停，离开后重新计时。
  // 轻收只调用 `companion:offer:collapse`，绝不写静音、也不把条目从 groupedQueue.offers 里移除。
  useEffect(() => {
    const draft = voiceDrafts.find(item => item.target.kind === 'home'
      && !(item.reason === 'send_failed' && /尚未配置可用模型/.test(item.error ?? '')));
    if (!draft) return;
    const consumed = consumeVoiceDraft(item => item.draftId === draft.draftId);
    if (!consumed) return;
    setDraft(current => current ? `${current} ${consumed.text}` : consumed.text);
    if (consumed.error) setDropNotice(consumed.error);
  }, [consumeVoiceDraft, voiceDrafts]);

  useEffect(() => {
    setOfferHovered(false);
    setOfferMenuOpen(false);
  }, [renderedSurface, offerId]);

  useEffect(() => {
    if (renderedSurface !== 'offer' || !offerId || offerHovered || offerMenuOpen) return;
    const timer = setTimeout(() => {
      void getDesktopApi().collapseCompanionOffer({ offerId }).catch(() => {});
    }, OFFER_AUTO_COLLAPSE_MS);
    return () => clearTimeout(timer);
  }, [renderedSurface, offerId, offerHovered, offerMenuOpen]);

  const setPassthrough = (ignore: boolean) => {
    if (passthroughRef.current === ignore) return;
    passthroughRef.current = ignore;
    void getDesktopApi().setCompanionMousePassthrough({ ignore }).catch(() => {
      if (passthroughRef.current === ignore) passthroughRef.current = null;
    });
  };

  const schedulePassthroughRestore = () => {
    clearTimer(leaveTimerRef);
    leaveTimerRef.current = setTimeout(() => {
      leaveTimerRef.current = null;
      setPassthrough(true);
      if (hoveringRef.current || renderedSurfaceRef.current === 'hover_peek') {
        hoveringRef.current = false;
        void getDesktopApi().setCompanionHover({ hovering: false }).catch(() => {});
      }
    }, HOVER_LEAVE_DELAY_MS);
  };

  const onPointerActivity = (event: PointerEvent<HTMLElement>, leaving = false) => {
    const over = !leaving && hitTarget(event.target);
    overIslandRef.current = over;
    if (over) {
      clearTimer(leaveTimerRef);
      setPassthrough(false);
      if (renderedSurfaceRef.current === 'idle' && !hoveringRef.current && hoverOpenTimerRef.current === null) {
        hoverOpenTimerRef.current = setTimeout(() => {
          hoverOpenTimerRef.current = null;
          if (renderedSurfaceRef.current !== 'idle' || hoveringRef.current) return;
          hoveringRef.current = true;
          void getDesktopApi().setCompanionHover({ hovering: true }).catch(() => { hoveringRef.current = false; });
        }, HOVER_OPEN_DELAY_MS);
      }
      return;
    }
    clearTimer(hoverOpenTimerRef);
    schedulePassthroughRestore();
  };

  // Host-driven changes can flip passthrough out of band; never trust the cached value across them.
  useEffect(() => {
    passthroughRef.current = null;
    if (renderedSurface === 'drop_zone' || overIslandRef.current || document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
    clearTimer(leaveTimerRef);
    setPassthrough(true);
  }, [renderedSurface, state?.drawerOpen, state?.previewTaskId]);

  useEffect(() => {
    const unsubscribe = getDesktopApi().onCompanionEvent(event => {
      if (event.kind !== 'summon') return;
      passthroughRef.current = null;
      if (renderedSurfaceRef.current === 'drop_zone' || overIslandRef.current || document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      clearTimer(leaveTimerRef);
      setPassthrough(true);
    });
    return unsubscribe;
  }, []);

  // Only the surface currently on screen needs its detail; approval/delivery cards fetch their own.
  const activeTaskId = showQuickLook ? quickLookTaskId : renderedSurface === 'input' ? state?.homeTaskId ?? null : null;
  useEffect(() => {
    if (!activeTaskId || details[activeTaskId]) return;
    void refreshTask(activeTaskId).catch(() => {});
  }, [activeTaskId, details, refreshTask]);

  useEffect(() => {
    if (showQuickLook) {
      previewWasOpenRef.current = true;
      return;
    }
    if (!previewWasOpenRef.current) return;
    previewWasOpenRef.current = false;
    setPreviewDraftDirty(false);
    if (renderedSurfaceRef.current === 'approval') return;
    try {
      void getDesktopApi().setCompanionDraftDirty({ dirty: false }).catch(() => {});
    } catch { /* bridge torn down */ }
  }, [showQuickLook]);

  useEffect(() => () => {
    if (!previewWasOpenRef.current) return;
    try {
      void getDesktopApi().setCompanionDraftDirty({ dirty: false }).catch(() => {});
    } catch { /* bridge torn down */ }
  }, []);

  useEffect(() => {
    if (!showQuickLook) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !event.isComposing && !previewDraftDirty
        && !document.querySelector(ISLAND_OVERLAY_SELECTOR)) {
        void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showQuickLook, previewDraftDirty]);

  useEffect(() => {
    const hasOverlay = () => Boolean(document.querySelector(ISLAND_OVERLAY_SELECTOR));
    const sync = () => {
      if (hasOverlay()) {
        clearTimer(leaveTimerRef);
        setPassthrough(false);
      } else if (!overIslandRef.current) {
        schedulePassthroughRestore();
      }
    };
    sync();
    const observer = new MutationObserver(sync);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['role', 'data-radix-popper-content-wrapper'],
    });
    return () => observer.disconnect();
  }, []);

  useEffect(() => () => {
    clearTimer(leaveTimerRef);
    clearTimer(hoverOpenTimerRef);
  }, []);

  const openDrawer = (tab: 'chat' | 'tasks') => {
    void getDesktopApi().setCompanionSurface({ action: 'open_drawer', tab, focus: true }).catch(() => {});
  };
  const openWorkbench = () => {
    void getDesktopApi().openMainWindow({ view: 'workbench' }).catch(() => {});
  };
  const showQuietCount = pendingCount > 0
    && (renderedSurface === 'idle' || renderedSurface === 'live_tasks' || renderedSurface === 'hover_peek');
  const voiceAuthDraft = voiceDrafts.find(item => item.target.kind === 'home'
    && item.reason === 'send_failed' && /尚未配置可用模型/.test(item.error ?? ''));
  useEffect(() => {
    if (!voiceAuthDraft) {
      setVoiceAuthOpened(false);
      return;
    }
    if (!agentState?.available) return;
    consumeVoiceDraft(item => item.draftId === voiceAuthDraft.draftId);
    setVoiceAuthOpened(false);
    void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
  }, [agentState?.available, consumeVoiceDraft, voiceAuthDraft?.draftId]);
  const dismissVoiceAuth = () => {
    if (voiceAuthDraft) consumeVoiceDraft(item => item.draftId === voiceAuthDraft.draftId);
    void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
  };
  const openVoiceAuth = () => {
    setVoiceAuthOpened(true);
    void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'model-usage' }).catch(() => {});
  };
  const voiceAuthState = agentState?.auth.state;
  const voiceAuthDetailMessage = agentState && 'message' in agentState.auth ? agentState.auth.message : undefined;
  const voiceAuthMessage = agentState?.available
    ? '模型已认证，提示即将关闭'
    : voiceAuthState === 'running'
      ? voiceAuthDetailMessage ?? '正在认证模型…'
      : voiceAuthState === 'cancelling'
        ? voiceAuthDetailMessage ?? '正在取消认证…'
        : voiceAuthState === 'succeeded'
          ? '认证完成，请在设置中选择默认模型'
          : voiceAuthState === 'failed' || voiceAuthState === 'cancelled'
            ? voiceAuthDetailMessage ?? '认证未完成，请重试'
            : voiceAuthOpened
              ? '已打开模型设置，请完成认证'
              : '未配置可用模型，语音内容已保留';
  const rootStyle = {
    background: 'transparent',
    '--island-notch-width': `${geometry.notchWidth}px`,
    '--island-notch-height': `${geometry.notchHeight}px`,
    '--island-safe-top': `${Math.max(geometry.notchHeight, geometry.safeAreaTop)}px`,
  } as CSSProperties;

  return (
    <main
      data-testid="companion-root"
      data-display-form={geometry.form}
      data-surface={surface}
      data-reduce-motion={String(reduceMotion)}
      className="companion-root island-root"
      style={rootStyle}
      onPointerDown={event => {
        if (voiceError && !hitTarget(event.target) && !document.querySelector(ISLAND_OVERLAY_SELECTOR)) {
          clearTimer(leaveTimerRef);
          setPassthrough(true);
          void getDesktopApi().cancelVoiceCapture().catch(() => {});
        }
      }}
      onPointerMove={event => onPointerActivity(event)}
      onPointerLeave={event => onPointerActivity(event, true)}
    >
      {bootstrapFailed && lastError ? (
        <section data-testid="island-shell" data-island-hit="true" className="island-shell island-form-pill island-bootstrap">
          <div role="alert" className="companion-card island-bootstrap-card">
            <span>{lastError}</span>
            <button type="button" className="companion-btn companion-btn-secondary companion-btn-sm" onClick={() => void reloadAll()}>
              重试
            </button>
          </div>
        </section>
      ) : renderedSurface === 'stealth' ? null : voiceAuthDraft && renderedSurface !== 'input' ? (
        <IslandFrame
          surface="voice_listening"
          form={geometry.form}
          expanded={geometry.form === 'notch'}
          modifier="is-voice-auth"
        >
          <div className="island-voice-auth-card" role="alert">
            <span className="island-voice-auth-dot" aria-hidden="true" />
            <span className="island-voice-auth-message">{voiceAuthMessage}</span>
            <button type="button" className="island-voice-auth-action" onClick={openVoiceAuth}>
              {voiceAuthState === 'running' ? '查看认证' : '去认证模型'}
            </button>
            <button type="button" className="island-voice-auth-close" aria-label="关闭认证提示" onClick={dismissVoiceAuth}>×</button>
          </div>
        </IslandFrame>
      ) : renderedSurface === 'idle' ? (
        <IslandFrame surface="idle" form={geometry.form}>
          {geometry.form === 'pill' && (
            <span className="island-idle-pill" aria-hidden="true">
              <i className="island-idle-dot" />
              Wick
            </span>
          )}
          <button
            type="button"
            className="island-idle-trigger"
            aria-label="Wick 灵动岛"
            onClick={() => openDrawer('chat')}
          />
          {showQuietCount && <IslandQuietCount count={pendingCount} onOpen={() => openDrawer('tasks')} />}
        </IslandFrame>
      ) : renderedSurface === 'hover_peek' ? (
        <IslandFrame surface="hover_peek" form={geometry.form} expanded={geometry.form === 'notch'}>
          <IslandHoverPeek
            onOpenChat={() => openDrawer('chat')}
            onOpenTasks={() => openDrawer('tasks')}
            onOpenWorkbench={openWorkbench}
            onError={message => {
              // 悬停胶囊里没有提示位，失败必须把抽屉叫出来才看得见。
              setDropNotice(message);
              openDrawer('chat');
            }}
          />
          {showQuietCount && <IslandQuietCount count={pendingCount} onOpen={() => openDrawer('tasks')} />}
        </IslandFrame>
      ) : renderedSurface === 'live_tasks' ? (
        <IslandFrame surface="live_tasks" form={geometry.form}>
          <IslandLiveWings tasks={tasks} form={geometry.form} onOpenTasks={() => openDrawer('tasks')} />
          {showQuietCount && <IslandQuietCount count={pendingCount} onOpen={() => openDrawer('tasks')} />}
        </IslandFrame>
      ) : renderedSurface === 'voice_listening' ? (
        <IslandFrame
          surface="voice_listening"
          form={geometry.form}
          expanded={voiceError && geometry.form === 'notch'}
          modifier={voiceError ? 'is-voice-error' : undefined}
        >
          <IslandVoiceListening form={geometry.form} reduceMotion={reduceMotion} />
        </IslandFrame>
      ) : renderedSurface === 'desktop_control' ? (
        <IslandFrame surface="desktop_control" form={geometry.form}>
          <IslandDesktopControlBanner form={geometry.form} />
        </IslandFrame>
      ) : renderedSurface === 'drop_zone' ? (
        <IslandFrame surface="drop_zone" form={geometry.form} expanded>
          <IslandDropZone onDropNotice={setDropNotice} onOpenDrawer={() => openDrawer('chat')} />
        </IslandFrame>
      ) : renderedSurface === 'approval' ? (
        <IslandFrame surface="approval" form={geometry.form} expanded>
          <IslandApprovalCard
            overflowCount={overflowCount}
            onOpenQueue={() => openDrawer('tasks')}
            onDraftDirtyChange={dirty => {
              try {
                void getDesktopApi().setCompanionDraftDirty({ dirty }).catch(() => {});
              } catch { /* bridge torn down */ }
            }}
          />
        </IslandFrame>
      ) : renderedSurface === 'delivery' ? (
        <IslandFrame surface="delivery" form={geometry.form} expanded>
          <IslandDeliveryCard
            card={focusCard?.kind === 'delivery' ? focusCard : undefined}
            overflowCount={overflowCount}
            onOpenQueue={() => openDrawer('tasks')}
          />
        </IslandFrame>
      ) : renderedSurface === 'offer' ? (
        <IslandFrame surface="offer" form={geometry.form} expanded>
          {offerCard ? (
            <IslandOfferCard
              offer={offerCard}
              overflowCount={overflowCount}
              onOpenQueue={() => openDrawer('tasks')}
              onHoverChange={setOfferHovered}
              onMenuOpenChange={setOfferMenuOpen}
            />
          ) : null}
        </IslandFrame>
      ) : showQuickLook && quickLookTaskId ? (
        <IslandFrame surface="input" form={geometry.form} expanded>
          <IslandQuickLook
            taskId={quickLookTaskId}
            onClose={() => void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {})}
            onOpenInWorkbench={taskId => {
              void getDesktopApi().openMainWindow({ view: 'workbench', taskId }).catch(() => {});
              void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
            }}
            onDraftDirtyChange={dirty => {
              setPreviewDraftDirty(dirty);
              try {
                void getDesktopApi().setCompanionDraftDirty({ dirty }).catch(() => {});
              } catch { /* bridge torn down */ }
            }}
          />
        </IslandFrame>
      ) : (
        <IslandFrame surface="input" form={geometry.form} expanded>
          <IslandDrawer
            draft={draft}
            setDraft={setDraft}
            request={request}
            dropNotice={dropNotice}
            onClearDropNotice={() => setDropNotice(null)}
          />
        </IslandFrame>
      )}
    </main>
  );
}
