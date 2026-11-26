import { useEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { ExternalLink, Globe2, Image as ImageIcon, RefreshCcw } from 'lucide-react';
import type { BrowserTreeSnapshot } from '../../../browser-bridge-contract.ts';
import type { BrowserTarget, LiveViewFrame, LiveViewStatus } from '../../../electron/contract.ts';
import type { TaskDetail, TaskSummary } from '../../../workspace-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import { api } from '../../lib/api.ts';
import { formatTime } from '../../lib/format.ts';
import { useShell } from '../../stores/shell.ts';
import {
  extractTrajectory,
  formatTrajectoryStepLabel,
  latestActionTarget,
  latestRegisteredScreenshot,
  mapViewportPointToStage,
  type StageSize,
  type TrajectoryPoint,
} from './trajectory.ts';

export interface LiveViewportProps {
  task: TaskSummary;
  detail?: TaskDetail;
  browserTree?: BrowserTreeSnapshot;
  chromeLeading?: ReactNode;
  chromeActions?: ReactNode;
  children?: ReactNode;
}

interface LiveSubscriptionState {
  taskId: string;
  status: LiveViewStatus;
  target: BrowserTarget | null;
  frame: LiveViewFrame | null;
}

type StatusTone = 'live' | 'frozen' | 'paused' | 'static' | 'error' | 'idle';

const BASE64_PATTERN = /^[A-Za-z0-9+/=\s]+$/;

function isValidJpegFrame(frame: LiveViewFrame | null | undefined): frame is LiveViewFrame {
  if (!frame || typeof frame.data !== 'string') return false;
  const trimmed = frame.data.trim();
  if (!trimmed || !BASE64_PATTERN.test(trimmed)) return false;
  const hasImageSize = Number.isFinite(frame.width) && frame.width > 0
    && Number.isFinite(frame.height) && frame.height > 0;
  const hasViewportSize = Number.isFinite(frame.viewport?.width) && frame.viewport.width > 0
    && Number.isFinite(frame.viewport?.height) && frame.viewport.height > 0;
  return hasImageSize || hasViewportSize;
}

function prefersReducedMotion(): boolean {
  if (typeof document !== 'undefined' && document.documentElement.dataset.reduceMotion === 'always') {
    return true;
  }
  return typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function emptyLiveState(taskId: string): LiveSubscriptionState {
  return { taskId, status: 'idle', target: null, frame: null };
}

function samePointList(a: readonly TrajectoryPoint[], b: readonly TrajectoryPoint[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((point, index) => point.eventId === b[index]?.eventId);
}

/**
 * Toggles window maximization only when double-clicking empty header chrome, ignoring nested interactive controls.
 */
export function handleHeaderDoubleClick(event: ReactMouseEvent<HTMLElement>) {
  if (event.target instanceof Element && event.target.closest('button, a, input, [role="button"]')) return;
  void api.toggleMaximize();
}

/**
 * Renders the unified canvas chrome, live screencast, static fallback, spatial trajectory, and floating commands.
 */
export function LiveViewport({ task, detail, browserTree, chromeLeading, chromeActions, children }: LiveViewportProps) {
  const notify = useShell(state => state.notify);
  const selectedTarget = useShell(state => state.selectedTarget);
  const [liveState, setLiveState] = useState<LiveSubscriptionState>(() => emptyLiveState(task.id));
  const [liveError, setLiveError] = useState<{ taskId: string; message: string } | null>(null);
  const [subscribingLive, setSubscribingLive] = useState(false);
  const [liveRetrySeq, setLiveRetrySeq] = useState(0);
  const [staticImage, setStaticImage] = useState<{ key: string; src: string } | null>(null);
  const [shotLoading, setShotLoading] = useState(false);
  const [shotError, setShotError] = useState('');
  const [focusing, setFocusing] = useState(false);
  const [focusError, setFocusError] = useState('');
  const [stageSize, setStageSize] = useState<StageSize>({ width: 0, height: 0 });
  const [fadingTrail, setFadingTrail] = useState<{ taskId: string; points: TrajectoryPoint[] } | null>(null);
  const [urlClearedUpTo, setUrlClearedUpTo] = useState<{ taskId: string; eventId: number } | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const shotRevisionRef = useRef(0);
  const liveSubGenRef = useRef(0);
  const prevLiveTaskIdRef = useRef<string | null>(null);
  const prevTrailRef = useRef<{ taskId: string; points: TrajectoryPoint[] }>({ taskId: task.id, points: [] });
  const lastResetKeyRef = useRef<string | null>(null);
  const lastObservedUrlRef = useRef<{ taskId: string; targetKey: string; url: string } | null>(null);

  const events = detail?.events ?? [];
  const participantIds = useMemo(
    () => new Set(task.participants.map(participant => participant.sessionId)),
    [task.participants],
  );
  const screenshotTarget = useMemo(
    () => (selectedTarget ? { browserId: selectedTarget.browserId, tabId: selectedTarget.tabId } : null),
    [selectedTarget?.browserId, selectedTarget?.tabId],
  );
  const latestShot = useMemo(
    () => latestRegisteredScreenshot(events, participantIds, screenshotTarget),
    [events, participantIds, screenshotTarget],
  );
  const targetScopeKey = screenshotTarget ? `${screenshotTarget.browserId}:${screenshotTarget.tabId}` : 'task';
  const shotKey = latestShot
    ? `${task.id}:${targetScopeKey}:${latestShot.sessionId}:${latestShot.eventId}:${latestShot.path}`
    : `${task.id}:${targetScopeKey}:none`;
  const activeStaticImage = staticImage && staticImage.key === shotKey ? staticImage.src : null;

  // Reset per-task local UI state cleanly on task or registered shot switches.
  useEffect(() => {
    shotRevisionRef.current += 1;
    setStaticImage(null);
    setShotLoading(false);
    setShotError('');
    setFocusError('');
  }, [shotKey]);

  useEffect(() => {
    prevTrailRef.current = { taskId: task.id, points: [] };
    lastResetKeyRef.current = null;
    lastObservedUrlRef.current = null;
    setFadingTrail(null);
    setUrlClearedUpTo(null);
  }, [task.id]);

  // Subscribe to host screencast frames and state changes for the active task only.
  useEffect(() => {
    let active = true;
    let receivedPush = false;
    const generation = ++liveSubGenRef.current;
    if (prevLiveTaskIdRef.current !== task.id) {
      prevLiveTaskIdRef.current = task.id;
      setLiveState(emptyLiveState(task.id));
      setLiveError(null);
    }
    setSubscribingLive(true);

    const unsubscribe = typeof api.onLiveView === 'function'
      ? api.onLiveView(event => {
          if (!active || liveSubGenRef.current !== generation || event.taskId !== task.id) return;
          receivedPush = true;
          if (event.kind === 'frame') {
            if (!isValidJpegFrame(event)) return;
            setLiveError(prev => (prev?.taskId === task.id ? null : prev));
            setLiveState({
              taskId: task.id,
              status: 'live',
              target: { browserId: event.browserId, tabId: event.tabId },
              frame: event,
            });
            return;
          }
          if (event.status !== 'idle') {
            setLiveError(prev => (prev?.taskId === task.id ? null : prev));
          }
          setLiveState(prev => {
            const current = prev.taskId === task.id ? prev : emptyLiveState(task.id);
            const nextTarget = event.browserId && event.tabId !== undefined
              ? { browserId: event.browserId, tabId: event.tabId }
              : (event.status === 'idle' ? null : current.target);
            return {
              taskId: task.id,
              status: event.status,
              target: nextTarget,
              frame: event.status === 'idle' ? null : current.frame,
            };
          });
        })
      : undefined;

    void Promise.resolve(api.subscribeLiveView?.({ taskId: task.id }))
      .then(result => {
        if (!active || liveSubGenRef.current !== generation) return;
        setSubscribingLive(false);
        setLiveError(prev => (prev?.taskId === task.id ? null : prev));
        if (!result || receivedPush) return;
        const lastFrame = isValidJpegFrame(result.lastFrame) ? result.lastFrame : null;
        const target = result.browserId && result.tabId !== undefined
          ? { browserId: result.browserId, tabId: result.tabId }
          : lastFrame
            ? { browserId: lastFrame.browserId, tabId: lastFrame.tabId }
            : null;
        setLiveState({
          taskId: task.id,
          status: result.status,
          target,
          frame: result.status === 'idle' ? null : lastFrame,
        });
      })
      .catch(cause => {
        if (!active || liveSubGenRef.current !== generation) return;
        setSubscribingLive(false);
        const message = cause instanceof Error && cause.message.trim()
          ? cause.message.trim()
          : '无法建立实时画面订阅';
        setLiveError({ taskId: task.id, message });
      });

    return () => {
      active = false;
      unsubscribe?.();
      void Promise.resolve(api.unsubscribeLiveView?.({ taskId: task.id })).catch(() => {});
    };
  }, [task.id, liveRetrySeq]);

  // Measure the viewport container so trajectory coordinates stay aligned across resizes and letterboxing.
  useEffect(() => {
    const element = stageRef.current;
    if (!element) return;

    const updateSize = (width: number, height: number) => {
      setStageSize(prev => (prev.width === width && prev.height === height ? prev : { width, height }));
    };

    const rect = element.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      updateSize(rect.width, rect.height);
    }

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const entry = entries[0];
      if (!entry) return;
      updateSize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const scopedLive = liveState.taskId === task.id ? liveState : emptyLiveState(task.id);
  const selectedDiffersFromLive = Boolean(
    selectedTarget
    && scopedLive.status !== 'live'
    && (!scopedLive.target
      || scopedLive.target.browserId !== selectedTarget.browserId
      || scopedLive.target.tabId !== selectedTarget.tabId),
  );
  const liveFrame = selectedDiffersFromLive ? null : scopedLive.frame;
  const activeTarget = selectedDiffersFromLive && selectedTarget
    ? { browserId: selectedTarget.browserId, tabId: selectedTarget.tabId }
    : (scopedLive.target ?? (selectedTarget ? { browserId: selectedTarget.browserId, tabId: selectedTarget.tabId } : null) ?? latestActionTarget(events));

  const matched = useMemo(() => {
    if (!activeTarget || !browserTree?.browsers.length) return null;
    const browser = browserTree.browsers.find(item => item.browserId === activeTarget.browserId);
    const tab = browser?.tabs.find(item => item.tabId === activeTarget.tabId);
    return browser || tab ? { browser, tab } : null;
  }, [activeTarget, browserTree]);

  const trajectory = useMemo(
    () => extractTrajectory(events, {
      runId: task.latestRun?.id ?? null,
      target: activeTarget,
    }),
    [events, task.latestRun?.id, activeTarget?.browserId, activeTarget?.tabId],
  );
  const activeTargetKey = activeTarget ? `${activeTarget.browserId}:${activeTarget.tabId}` : '';
  const activeTabUrl = matched?.tab?.url?.trim() ?? '';
  const activeUrlClearId = urlClearedUpTo && urlClearedUpTo.taskId === task.id ? urlClearedUpTo.eventId : null;
  const activeTrajectoryPoints = useMemo(
    () => (activeUrlClearId !== null
      ? trajectory.points.filter(point => point.eventId > activeUrlClearId)
      : trajectory.points),
    [trajectory.points, activeUrlClearId],
  );
  const resetKey = activeTrajectoryPoints.length === 0
    ? trajectory.reset
      ? `trajectory:${trajectory.reset.eventId}`
      : activeUrlClearId !== null && trajectory.points.length > 0
        ? `url:${activeUrlClearId}`
        : null
    : null;

  useEffect(() => {
    if (!activeTargetKey || !activeTabUrl) return;
    const previous = lastObservedUrlRef.current;
    if (!previous || previous.taskId !== task.id || previous.targetKey !== activeTargetKey) {
      lastObservedUrlRef.current = { taskId: task.id, targetKey: activeTargetKey, url: activeTabUrl };
      return;
    }
    if (previous.url !== activeTabUrl) {
      lastObservedUrlRef.current = { taskId: task.id, targetKey: activeTargetKey, url: activeTabUrl };
      const stalePointId = prevTrailRef.current.taskId === task.id
        ? prevTrailRef.current.points.at(-1)?.eventId ?? null
        : null;
      if (stalePointId !== null && (activeUrlClearId === null || stalePointId > activeUrlClearId)) {
        setUrlClearedUpTo({ taskId: task.id, eventId: stalePointId });
      }
    }
  }, [task.id, activeTargetKey, activeTabUrl, activeUrlClearId]);

  useEffect(() => {
    if (activeTrajectoryPoints.length > 0) {
      if (!samePointList(prevTrailRef.current.points, activeTrajectoryPoints) || prevTrailRef.current.taskId !== task.id) {
        prevTrailRef.current = { taskId: task.id, points: activeTrajectoryPoints };
      }
      setFadingTrail(null);
      return;
    }

    if (resetKey
      && prevTrailRef.current.taskId === task.id
      && prevTrailRef.current.points.length > 0
      && lastResetKeyRef.current !== resetKey) {
      lastResetKeyRef.current = resetKey;
      const previousPoints = prevTrailRef.current.points;
      prevTrailRef.current = { taskId: task.id, points: [] };

      if (prefersReducedMotion()) {
        setFadingTrail(null);
        return;
      }

      setFadingTrail({ taskId: task.id, points: previousPoints });
      const timer = setTimeout(() => {
        setFadingTrail(null);
      }, 280);
      return () => clearTimeout(timer);
    }

    if (prevTrailRef.current.taskId === task.id && prevTrailRef.current.points.length > 0 && !resetKey) {
      prevTrailRef.current = { taskId: task.id, points: [] };
      setFadingTrail(null);
    }
  }, [task.id, activeTrajectoryPoints, resetKey]);

  const activeFadingPoints = fadingTrail?.taskId === task.id ? fadingTrail.points : [];
  const isFading = activeTrajectoryPoints.length === 0 && activeFadingPoints.length > 0;
  const visiblePoints = activeTrajectoryPoints.length > 0 ? activeTrajectoryPoints : activeFadingPoints;

  const activeLiveError = liveError?.taskId === task.id ? liveError.message : '';

  let statusInfo: { tone: StatusTone; label: string };
  if (liveFrame) {
    if (task.paused) statusInfo = { tone: 'paused', label: '画面暂停' };
    else if (scopedLive.status === 'frozen') statusInfo = { tone: 'frozen', label: '画面已定格' };
    else if (matched?.tab && matched.tab.active === false) statusInfo = { tone: 'paused', label: '画面暂停' };
    else statusInfo = { tone: 'live', label: '实时' };
  } else if (activeStaticImage) {
    statusInfo = { tone: 'static', label: '静态截图' };
  } else if (activeLiveError) {
    statusInfo = { tone: 'error', label: '连接失败' };
  } else if (scopedLive.status === 'live') {
    statusInfo = { tone: 'live', label: '等待首帧' };
  } else {
    statusInfo = { tone: 'idle', label: '未接入' };
  }

  const addressLabel = (() => {
    const browserPrefix = matched?.browser?.browserName
      ? `${matched.browser.browserName} · `
      : selectedDiffersFromLive && selectedTarget?.browserName
        ? `${selectedTarget.browserName} · `
        : '';
    if (matched?.tab?.url) return `${browserPrefix}${matched.tab.url}`;
    if (matched?.tab?.title) return `${browserPrefix}${matched.tab.title}`;
    if (selectedDiffersFromLive && (selectedTarget?.url || selectedTarget?.title)) {
      return `${browserPrefix}${selectedTarget.url || selectedTarget.title}`;
    }
    if (activeTarget) return `${browserPrefix}标签页 #${activeTarget.tabId}`;
    if (activeStaticImage) return '已登记静态截图';
    return '等待连接浏览器标签页';
  })();

  const measured = stageSize.width > 0 && stageSize.height > 0;
  const mappingStage: StageSize | null = liveFrame
    ? measured
      ? stageSize
      : {
          width: liveFrame.viewport.width > 0 ? liveFrame.viewport.width : liveFrame.width || 1280,
          height: liveFrame.viewport.height > 0 ? liveFrame.viewport.height : liveFrame.height || 720,
        }
    : null;

  const mappedPoints = useMemo(() => {
    if (!liveFrame || !mappingStage || visiblePoints.length === 0) return [];
    return visiblePoints
      .map(point => {
        const mapped = mapViewportPointToStage({ x: point.x, y: point.y }, liveFrame, mappingStage);
        return mapped ? { point, mapped } : null;
      })
      .filter((item): item is { point: TrajectoryPoint; mapped: NonNullable<ReturnType<typeof mapViewportPointToStage>> } => item !== null);
  }, [liveFrame, mappingStage, visiblePoints]);

  const latestMapped = mappedPoints.at(-1) ?? null;
  const overlayRect = latestMapped?.mapped.rect ?? null;

  function pointStyle(mapped: NonNullable<ReturnType<typeof mapViewportPointToStage>>): CSSProperties {
    const rect = mapped.rect;
    if (measured) {
      return { left: `${mapped.x - rect.left}px`, top: `${mapped.y - rect.top}px` };
    }
    return { left: `${mapped.normX * 100}%`, top: `${mapped.normY * 100}%` };
  }

  async function handleFocusTab() {
    if (!activeTarget || focusing) return;
    setFocusing(true);
    setFocusError('');
    try {
      await api.focusBrowserTab(activeTarget);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '无法在浏览器中定位该标签页';
      setFocusError(message);
      notify(message);
    } finally {
      setFocusing(false);
    }
  }

  async function loadStaticScreenshot() {
    if (!latestShot || shotLoading) return;
    const revision = ++shotRevisionRef.current;
    const targetShotKey = shotKey;
    setShotLoading(true);
    setShotError('');
    try {
      const source = await api.getTaskScreenshot({
        taskId: task.id,
        sessionId: latestShot.sessionId,
        eventId: latestShot.eventId,
        path: latestShot.path,
      });
      // Reject anything outside the privileged PNG data URL contract.
      if (!source.startsWith('data:image/png;base64,')) throw new Error('截图格式不受支持');
      if (revision === shotRevisionRef.current) setStaticImage({ key: targetShotKey, src: source });
    } catch (cause) {
      if (revision === shotRevisionRef.current) {
        setShotError(cause instanceof Error ? cause.message : '截图读取失败');
      }
    } finally {
      if (revision === shotRevisionRef.current) setShotLoading(false);
    }
  }

  const polylinePoints = mappedPoints.map(({ mapped }) => `${mapped.x - mapped.rect.left},${mapped.y - mapped.rect.top}`).join(' ');

  return (
    <div className="live-viewport canvas-shell" data-live-status={statusInfo.tone}>
      <header className="visual-workspace__header" onDoubleClick={handleHeaderDoubleClick}>
        <div className="visual-workspace__identity">
          {chromeLeading}
          <span className="chrome-divider" aria-hidden="true" />
          <div className="live-viewport__address" title={addressLabel}>
            <span className={`live-viewport__dot live-viewport__dot--${statusInfo.tone}`} aria-hidden="true" />
            <Globe2 size={13} className="live-viewport__globe" aria-hidden="true" />
            <span className="live-viewport__url">{addressLabel}</span>
          </div>
        </div>
        <div className="visual-workspace__actions">
          <span className={`live-viewport__status live-viewport__status--${statusInfo.tone}`}>
            {statusInfo.label}
          </span>
          {chromeActions}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="live-viewport__open-tab"
            aria-label="在浏览器打开"
            title="在浏览器打开"
            disabled={!activeTarget || focusing}
            onClick={() => void handleFocusTab()}
          >
            <span className="ext-prefix">在浏览器</span><span>打开</span>
            <ExternalLink size={12} aria-hidden="true" />
          </Button>
        </div>
      </header>

      {focusError ? (
        <div className="live-viewport__inline-alert" role="alert">
          {focusError}
        </div>
      ) : null}

      {activeLiveError && (liveFrame || activeStaticImage) ? (
        <div className="live-viewport__inline-alert live-viewport__live-error" role="alert" data-testid="live-view-error">
          <span>实时画面连接失败：{activeLiveError}</span>
          <button
            type="button"
            className="live-viewport__retry-btn"
            disabled={subscribingLive}
            onClick={() => setLiveRetrySeq(seq => seq + 1)}
          >
            <RefreshCcw size={13} aria-hidden="true" />
            <span>{subscribingLive ? '正在重新连接…' : '重新连接画面'}</span>
          </button>
        </div>
      ) : null}

      <div
        ref={stageRef}
        className={`live-viewport__stage live-viewport__stage--${statusInfo.tone}`}
        aria-busy={shotLoading}
      >
        {liveFrame ? (
          <>
            <img
              className="live-viewport__image"
              src={`data:image/jpeg;base64,${liveFrame.data.trim()}`}
              alt="受控浏览器实时画面"
            />
            {mappedPoints.length > 0 && mappingStage ? (
              <div
                className={`live-viewport__overlay${isFading ? ' live-viewport__trail--fading' : ''}`}
                data-testid="live-trajectory-overlay"
                aria-hidden="true"
                style={overlayRect ? {
                  left: `${overlayRect.left}px`,
                  top: `${overlayRect.top}px`,
                  width: `${overlayRect.width}px`,
                  height: `${overlayRect.height}px`,
                } : undefined}
              >
                <svg
                  className="live-viewport__trail-svg"
                  viewBox={overlayRect ? `0 0 ${overlayRect.width} ${overlayRect.height}` : `0 0 ${mappingStage.width} ${mappingStage.height}`}
                  preserveAspectRatio="none"
                >
                  {mappedPoints.length >= 2 ? (
                    <polyline
                      className="live-viewport__trail-line"
                      points={polylinePoints}
                      fill="none"
                      stroke="#7253ec"
                      strokeWidth="2"
                      strokeDasharray="6 4"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  ) : null}
                  {mappedPoints.slice(0, -1).map(({ point, mapped }) => (
                    <circle
                      key={point.eventId}
                      cx={mapped.x - mapped.rect.left}
                      cy={mapped.y - mapped.rect.top}
                      r="3.5"
                      fill="#ffffff"
                      stroke="#7253ec"
                      strokeWidth="1.8"
                    />
                  ))}
                </svg>

                {!isFading && latestMapped ? (
                  <>
                    {latestMapped.point.isClick ? (
                      <span
                        className="live-viewport__ripple"
                        data-testid="trajectory-ripple"
                        style={pointStyle(latestMapped.mapped)}
                      />
                    ) : null}
                    <div
                      className={`live-viewport__cursor${latestMapped.mapped.normX > 0.72 ? ' live-viewport__cursor--flip-x' : ''}${latestMapped.mapped.normY > 0.82 ? ' live-viewport__cursor--flip-y' : ''}`}
                      data-testid="trajectory-cursor"
                      data-action={latestMapped.point.name}
                      style={{
                        ...pointStyle(latestMapped.mapped),
                        ...(overlayRect ? { maxWidth: `${overlayRect.width}px` } : {}),
                      }}
                    >
                      <svg width="20" height="22" viewBox="0 0 20 22" fill="none">
                        <path
                          d="M2 2L8 19L11.2 12.2L18 9L2 2Z"
                          fill="#7253ec"
                          stroke="#ffffff"
                          strokeWidth="1.8"
                          strokeLinejoin="round"
                        />
                      </svg>
                      <span className="live-viewport__step-pill">
                        {formatTrajectoryStepLabel(latestMapped.point.name, latestMapped.point.summary)}
                      </span>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        ) : activeStaticImage ? (
          <div className="live-viewport__evidence">
            <img className="live-viewport__image" src={activeStaticImage} alt="实际浏览器静态截图" />
            <span className="live-viewport__evidence-caption">
              已登记静态截图 · 非实时画面 · {formatTime(latestShot?.at)}
            </span>
          </div>
        ) : (
          <div className="live-viewport__empty">
            <span className="live-viewport__empty-icon" aria-hidden="true">
              <Globe2 size={22} />
            </span>
            {activeLiveError ? (
              <div className="live-viewport__live-error-box" role="alert" data-testid="live-view-error">
                <strong>实时画面连接失败</strong>
                <span className="live-viewport__empty-sub">{activeLiveError}</span>
                <button
                  type="button"
                  className="live-viewport__retry-btn"
                  disabled={subscribingLive}
                  onClick={() => setLiveRetrySeq(seq => seq + 1)}
                >
                  <RefreshCcw size={14} aria-hidden="true" />
                  <span>{subscribingLive ? '正在重新连接…' : '重新连接画面'}</span>
                </button>
              </div>
            ) : null}
            {latestShot ? (
              <>
                {!activeLiveError ? (
                  <>
                    <strong>实时画面尚未接入</strong>
                    <span className="live-viewport__empty-sub">已有最近已登记静态截图可按需查看</span>
                  </>
                ) : null}
                <button
                  type="button"
                  className="live-viewport__load-shot"
                  disabled={shotLoading}
                  onClick={() => void loadStaticScreenshot()}
                >
                  {shotLoading ? <RefreshCcw size={14} aria-hidden="true" /> : <ImageIcon size={14} aria-hidden="true" />}
                  <span>{shotLoading ? '读取截图中…' : '查看静态截图'}</span>
                </button>
              </>
            ) : !activeLiveError ? (
              <>
                <strong>实时画面尚未接入</strong>
                <span className="live-viewport__empty-sub">
                  {scopedLive.status === 'live'
                    ? '正在等待浏览器发送首帧画面…'
                    : 'Agent 接管浏览器标签页后将在此实时呈现画面'}
                </span>
              </>
            ) : null}
            {shotError ? (
              <span role="alert" className="live-viewport__shot-error">
                截图读取失败：{shotError}
              </span>
            ) : null}
          </div>
        )}

        {trajectory.latestFailure ? (
          <div className="live-viewport__failure" role="status" data-testid="live-failure-badge">
            <code className="live-viewport__failure-code">[{trajectory.latestFailure.code}]</code>
            <span className="live-viewport__failure-summary">{trajectory.latestFailure.summary}</span>
          </div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
