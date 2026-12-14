import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { Expand, More, Sparkle } from 'reicon-react';
import type { OfferResponseAction } from '../../electron/contract.ts';
import type { ProjectedOfferCard } from '../../electron/island-projector.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';
import { Popover, PopoverContent, PopoverMenuItem, PopoverTrigger } from '../components/ui/popover.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-cards.css';

/** `+N 项` badge shared by every Tier-1 card; clicking it opens the Tier-2 grouped queue. */
export function IslandOverflowBadge({ count, onOpen }: { count: number; onOpen: () => void }): JSX.Element {
  return (
    <button
      type="button"
      data-testid="island-overflow-badge"
      className="island-overflow-badge"
      aria-label={`还有 ${count} 项待看`}
      title={`还有 ${count} 项待看`}
      onClick={onOpen}
    >
      +{count} 项
    </button>
  );
}

export interface IslandOfferActionsProps {
  offer: ProjectedOfferCard;
  compact?: boolean;
  onMenuOpenChange?: (open: boolean) => void;
}

/**
 * The one action surface for an Offer: 1–2 concrete actions + 先不用 on the card, with
 * refine/mute tucked into the `···` menu. Used both by the standalone offer card and by the
 * merged delivery+offer composite so the two never drift apart.
 */
export function IslandOfferActions({ offer, compact = false, onMenuOpenChange }: IslandOfferActionsProps): JSX.Element {
  const respondToOffer = useAppStore(state => state.respondToOffer);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const menuOpenRef = useRef(false);
  const menuCallbackRef = useRef(onMenuOpenChange);
  menuCallbackRef.current = onMenuOpenChange;

  const setMenu = (open: boolean) => {
    menuOpenRef.current = open;
    setMenuOpen(open);
    menuCallbackRef.current?.(open);
  };

  useEffect(() => () => { menuCallbackRef.current?.(false); }, []);

  // Escape must close the popover first; only a second Escape (with no overlay mounted) quiets the
  // auto-popup, and it never mutates mutes or removes the offer from the queue.
  useEffect(() => {
    if (compact) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (menuOpenRef.current || document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      event.preventDefault();
      void getDesktopApi().collapseCompanionOffer({ offerId: offer.offerId }).catch(() => {});
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [compact, offer.offerId]);

  const openWorkbench = (taskId: string | null) => {
    void getDesktopApi().openMainWindow({
      view: 'workbench',
      ...(taskId ? { taskId } : {}),
    }).catch(() => {});
  };

  const respond = async (action: OfferResponseAction) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const outcome = await respondToOffer(offer.offerId, action);
      if (outcome.kind === 'navigation' || outcome.kind === 'home_run' || outcome.kind === 'task_run') {
        if (outcome.taskId) openWorkbench(outcome.taskId);
        return;
      }
      if (outcome.kind === 'refine') {
        // Refine only prefills the drawer: do not pass `taskId` here, because opening a task-bound
        // drawer is a "task viewed" signal that would withdraw the offer before the user sends.
        void getDesktopApi().setCompanionSurface({
          action: 'open_drawer',
          tab: 'chat',
          focus: true,
        }).catch(() => {});
        return;
      }
      if (action.kind === 'accept') {
        void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
      }
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const mute = (durationHours: number | null) => {
    setMenu(false);
    void respond({
      kind: 'muteCategory',
      scopeKind: 'category',
      scopeKey: offer.category,
      label: offer.category,
      durationHours,
    });
  };

  const primary = offer.actions.slice(0, 2);

  return (
    <>
      <div className={`island-offer-actions${compact ? ' is-compact' : ''}`}>
        <button
          type="button"
          className={`island-button is-ghost${compact ? ' is-compact' : ''}`}
          disabled={busy}
          onClick={() => void respond({ kind: 'dismissOnce' })}
        >
          先不用
        </button>
        <div className="island-card-footer-group">
          {primary.map((action, index) => (
            <button
              key={action.id}
              type="button"
              className={`island-button${index === 0 ? ' is-primary' : ''}${compact ? ' is-compact' : ''}`}
              disabled={busy}
              onClick={() => void respond({ kind: 'accept', actionId: action.id })}
            >
              {action.label}
            </button>
          ))}
          <Popover open={menuOpen} onOpenChange={setMenu}>
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="island-offer-more-trigger"
                className="island-queue-button"
                aria-label="更多提醒操作"
                title="更多提醒操作"
                aria-haspopup="menu"
                disabled={busy}
              >
                <More size={13} strokeWidth={1.8} aria-hidden="true" />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="end"
              side="bottom"
              sideOffset={4}
              className="island-offer-menu"
              role="menu"
              aria-label="提醒操作"
            >
              <PopoverMenuItem
                role="menuitem"
                className="island-offer-menu-item"
                disabled={busy}
                onClick={() => {
                  setMenu(false);
                  void respond({ kind: 'refine' });
                }}
              >
                微调后再做
              </PopoverMenuItem>
              <PopoverMenuItem
                role="menuitem"
                className="island-offer-menu-item"
                disabled={busy}
                onClick={() => mute(24)}
              >
                今天别提醒此类
              </PopoverMenuItem>
              <PopoverMenuItem
                role="menuitem"
                className="island-offer-menu-item"
                disabled={busy}
                onClick={() => mute(null)}
              >
                以后别提醒此类
              </PopoverMenuItem>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      {error && <p role="alert" className="island-card-error">{error}</p>}
    </>
  );
}

export interface IslandOfferCardProps {
  offer: ProjectedOfferCard;
  overflowCount?: number;
  onOpenQueue?: () => void;
  onHoverChange?: (hovering: boolean) => void;
  onMenuOpenChange?: (open: boolean) => void;
}

export function IslandOfferCard({
  offer,
  overflowCount = 0,
  onOpenQueue,
  onHoverChange,
  onMenuOpenChange,
}: IslandOfferCardProps): JSX.Element {
  return (
    <section
      className="island-card island-offer-card"
      data-testid="island-offer-card"
      aria-label="主动提醒"
      onPointerEnter={() => onHoverChange?.(true)}
      onPointerLeave={() => onHoverChange?.(false)}
    >
      <header className="island-card-header">
        <div className="island-card-heading">
          <Sparkle size={13} strokeWidth={1.7} className="island-offer-spark" aria-hidden="true" />
          <strong className="island-card-title">{offer.title}</strong>
          <span className="island-card-status">请缨</span>
        </div>
        <div className="island-queue-nav">
          {offer.taskId && (
            <button
              type="button"
              className="island-queue-button"
              aria-label="在工作台打开任务"
              title="在工作台打开任务"
              onClick={() => {
                void getDesktopApi().openMainWindow({ view: 'workbench', taskId: offer.taskId! }).catch(() => {});
              }}
            >
              <Expand size={12} strokeWidth={1.7} aria-hidden="true" />
            </button>
          )}
          {overflowCount > 0 && onOpenQueue && <IslandOverflowBadge count={overflowCount} onOpen={onOpenQueue} />}
        </div>
      </header>

      <div className="island-card-body">
        <p className="island-offer-reason">
          <span className="island-offer-reason-label">为什么</span>
          {offer.reason}
        </p>
        {offer.preview.trim() && (
          <p className="island-offer-preview" data-testid="island-offer-preview">
            <span className="island-offer-preview-label">预览</span>
            {offer.preview}
          </p>
        )}
      </div>

      <footer className="island-card-footer">
        <IslandOfferActions offer={offer} onMenuOpenChange={onMenuOpenChange} />
      </footer>
    </section>
  );
}
