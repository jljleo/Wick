import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';
import type { CapabilityAdapter, CapabilityOutcome, CapabilityRun, CapabilityRunSettlement } from '../core/capability-hub.ts';
import type { ScreenPreferences } from '../screen/screen-preferences.ts';
import { mapImagePointToQuartz, type CaptureCoordinateFrame } from './coordinates.ts';
import {
  DESKTOP_MUTATING_TOOLS,
  desktopToolInputSchema,
  type DesktopAction,
  type DesktopModifier,
  type DesktopToolInput,
} from './desktop-contract.ts';
import { mapDesktopError, type DesktopOsPort } from './desktop-os-port.ts';
import type { DesktopMutexHolder, ForegroundDesktopMutex } from './desktop-mutex.ts';

export const DESKTOP_CAPABILITY_ID = 'desktop';

export type DesktopStopReason = 'user_request' | 'hotkey' | 'user_takeover';

export type DesktopApprovalRequest = { actionSummary: string; targetApp: string; riskReason: string };
export type DesktopApprovalDecision = { approved: boolean; reason?: string };

export type DesktopCapabilityOptions = {
  port: DesktopOsPort;
  preferences: Pick<ScreenPreferences, 'load'>;
  mutex: ForegroundDesktopMutex;
  /** Blocks on the shared Approval channel owned by the host. */
  awaitApproval: (run: CapabilityRun, request: DesktopApprovalRequest) => Promise<DesktopApprovalDecision>;
  /** Mirrors the current lock holder to the island banner; null clears it. */
  onChange?: (holder: DesktopMutexHolder | null) => void;
};

type DesktopFailure = { code: string; message: string };

const PRE_EXECUTION_CODES = new Set(['permission_denied', 'approval_rejected', 'observation_required', 'desktop_control_disabled']);

/** Host-side L2.5/L3 desktop control: one foreground lock, one approval gate, one emergency stop. */
export class DesktopCapability implements CapabilityAdapter {
  readonly id = DESKTOP_CAPABILITY_ID;
  readonly #port: DesktopOsPort;
  readonly #preferences: Pick<ScreenPreferences, 'load'>;
  readonly #mutex: ForegroundDesktopMutex;
  readonly #awaitApproval: DesktopCapabilityOptions['awaitApproval'];
  readonly #onChange?: (holder: DesktopMutexHolder | null) => void;
  /** Latest screenshot frame per session; L3 pixel coordinates are mapped through it. */
  readonly #frames = new Map<string, CaptureCoordinateFrame>();
  readonly #targetApp = new Map<string, string>();
  readonly #runs = new Map<string, string>();
  readonly #sentinel = new Set<string>();
  #sentinelWrites: Promise<void> = Promise.resolve();

  constructor(options: DesktopCapabilityOptions) {
    this.#port = options.port;
    this.#preferences = options.preferences;
    this.#mutex = options.mutex;
    this.#awaitApproval = options.awaitApproval;
    this.#onChange = options.onChange;
    // Banner mirrors whichever Task holds the foreground lock.
    options.mutex.onChange(holder => this.#onChange?.(holder));
  }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    const input = desktopToolInputSchema.parse(payload);
    run.signal.throwIfAborted();
    if (!run.active()) throw new UserError('当前任务已结束。', 409);
    if (run.role !== 'home') {
      throw new UserError('桌面操控仅限专属对话在前台执行，后台任务无权调用。', 403);
    }
    const sessionId = run.session.sessionId;
    const targetApp = this.#describeTarget(input, sessionId);
    const mutating = DESKTOP_MUTATING_TOOLS.has(input.tool);
    const hadHold = this.#mutex.current()?.sessionId === sessionId;
    let enteredControl = false;
    try {
      this.#runs.set(sessionId, run.runId);
      const settings = await this.#preferences.load();
      run.signal.throwIfAborted();
      if (!run.active()) throw new UserError('当前任务已结束。', 409);
      if (!settings.desktopControlEnabled) {
        return this.#failure(input, 'desktop_control_disabled', '桌面操控已在设置中关闭；可改用 web_fetch 或已连接的 Chrome 扩展。', sessionId);
      }
      await this.#requireAccessibility();
      run.signal.throwIfAborted();
      if (!run.active()) throw new UserError('当前任务已结束。', 409);
      if (input.tool === 'desktop_click' || input.tool === 'desktop_scroll') {
        // 先校验截图坐标帧，避免未观察就误占前台锁、误弹急停条。
        this.#mapPoint(sessionId, input.x, input.y);
      }
      if (mutating && 'requiresApproval' in input && input.requiresApproval) {
        const decision = await this.#requestApproval(run, input, targetApp, sessionId);
        run.signal.throwIfAborted();
        if (!decision.approved) {
          return this.#failure(input, 'approval_rejected',
            decision.reason ?? '用户拒绝了这次桌面操作，请换一种方式或先询问用户。', sessionId);
        }
      }
      if (mutating) {
        await this.#enterControl(run, targetApp, summarize(input));
        enteredControl = true;
      }
      const data = await this.#perform(input, sessionId);
      if (mutating) this.#mutex.updateMetadata(sessionId, { targetApp, actionSummary: summarize(input) });
      return { event: this.#event(input, targetApp, 'completed', summarize(input), sessionId), data };
    } catch (error) {
      if (enteredControl && !hadHold) this.#release(sessionId);
      const failure = classify(error, run.signal.aborted);
      if (failure.code === 'desktop_control_disabled') return this.#failure(input, failure.code, failure.message, sessionId);
      return { event: this.#event(input, targetApp, 'failed', failure.message, sessionId, failure.code), error: failure };
    } finally {
      this.#runs.delete(sessionId);
    }
  }

  /** Clears pending injection, releases the lock and returns the Run the host must abort. */
  async emergencyStop(reason: DesktopStopReason): Promise<{ sessionId: string; runId: string } | null> {
    const holder = this.#mutex.current();
    try { await this.#port.abortControl(); } catch { /* the helper may already be gone */ }
    const sessionId = holder?.sessionId ?? null;
    if (sessionId) this.#release(sessionId);
    const runId = sessionId ? this.#runs.get(sessionId) ?? holder?.runId : null;
    if (!sessionId || !runId) return null;
    return { sessionId, runId };
  }

  formatContextPrompt(): string | null {
    return null;
  }

  async resolveArtifactPath(): Promise<string | null> {
    return null;
  }

  async captureMilestone(): Promise<AgentEvent | null> {
    return null;
  }

  isOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined): boolean {
    if (!run || !['failed', 'cancelled', 'interrupted'].includes(run.status)) return false;
    return (events ?? []).some(event => {
      if (event.runId !== run.id) return false;
      const action = event.desktopAction;
      if (!action || !action.mutating) return false;
      if (action.outcome === 'completed') return true;
      return !action.code || !PRE_EXECUTION_CODES.has(action.code);
    });
  }

  preservesEventOnAbort(event: AgentEvent): boolean {
    return Boolean(event.desktopAction);
  }

  async #releaseHold(sessionId: string): Promise<void> {
    this.#frames.delete(sessionId);
    this.#targetApp.delete(sessionId);
    await this.#abortIfHolder(sessionId);
    this.#release(sessionId);
  }

  async onRunSettled(sessionId: string, _outcome: CapabilityRunSettlement): Promise<void> {
    await this.#releaseHold(sessionId);
    this.#runs.delete(sessionId);
  }

  async cleanupSession(sessionId: string): Promise<void> {
    await this.#releaseHold(sessionId);
    this.#runs.delete(sessionId);
  }

  /** Waiting on a human yields the desktop: cancel injection, drop the sentinel, free the lock. */
  async releaseHold(sessionId: string): Promise<void> {
    await this.#releaseHold(sessionId);
  }

  async shutdown(): Promise<void> {
    for (const sessionId of [...this.#sentinel]) this.#release(sessionId);
    this.#frames.clear();
    this.#targetApp.clear();
    this.#runs.clear();
  }

  async #perform(input: DesktopToolInput, sessionId: string): Promise<unknown> {
    switch (input.tool) {
      case 'desktop_observe': return this.#observe(input, sessionId);
      case 'desktop_open': {
        const result = await this.#port.openTarget({
          ...(input.appName ? { appName: input.appName } : {}),
          ...(input.bundleId ? { bundleId: input.bundleId } : {}),
          ...(input.url ? { url: input.url } : {}),
        });
        if (result.appName) this.#targetApp.set(sessionId, result.appName);
        return result;
      }
      case 'desktop_ax_action':
        await this.#port.performAxAction({
          pid: input.pid, ref: input.ref, action: input.action,
          ...(input.value !== undefined ? { value: input.value } : {}),
        });
        return { performed: true };
      case 'desktop_click': {
        const point = this.#mapPoint(sessionId, input.x, input.y);
        await this.#port.click({ ...point, button: input.button ?? 'left', clickCount: input.clickCount ?? 1 });
        return { performed: true };
      }
      case 'desktop_type': {
        const modifiers: DesktopModifier[] | undefined = input.modifiers;
        const result = await this.#port.type({
          ...(input.text !== undefined ? { text: input.text } : {}),
          ...(input.key !== undefined ? { key: input.key } : {}),
          ...(modifiers?.length ? { modifiers } : {}),
        });
        return { performed: true, method: result.method };
      }
      case 'desktop_scroll': {
        const point = this.#mapPoint(sessionId, input.x, input.y);
        await this.#port.scroll({ ...point, deltaX: input.deltaX ?? 0, deltaY: input.deltaY });
        return { performed: true };
      }
    }
  }

  async #observe(input: Extract<DesktopToolInput, { tool: 'desktop_observe' }>, sessionId: string): Promise<unknown> {
    const observation = await this.#port.observeAx(input.pid ? { pid: input.pid } : {});
    this.#targetApp.set(sessionId, observation.appName);
    const includeScreenshot = input.includeScreenshot ?? true;
    if (!includeScreenshot) return { observation };
    // 截帧只能来自前台窗口：盯后台 App 时宁可不给坐标帧，也不能让点击落到别的窗口。
    if (input.pid) {
      const front = await this.#port.getFrontmostContext().catch(() => null);
      if (front?.pid !== observation.pid) {
        this.#frames.delete(sessionId);
        return {
          observation,
          screenshotError: {
            code: 'capture_target_mismatch',
            message: '截图只支持前台窗口；请先激活目标应用再观察和点击。',
          },
        };
      }
    }
    try {
      const capture = await this.#port.captureScreen({
        target: 'frontmost_window',
        maxLongEdge: 1600,
        format: 'jpeg',
      });
      this.#frames.set(sessionId, {
        imageWidth: capture.imageWidth, imageHeight: capture.imageHeight,
        logicalBounds: capture.logicalBounds, scaleFactor: capture.scaleFactor,
      });
      return {
        observation,
        frame: this.#frames.get(sessionId),
        image: { mimeType: capture.mimeType, dataBase64: capture.dataBase64 },
      };
    } catch (error) {
      // Screenshot is best-effort: an AX-only observation is still useful, but L3 clicks stay blocked.
      const failure = mapDesktopError(error);
      return { observation, screenshotError: { code: failure.code, message: failure.message } };
    }
  }

  #mapPoint(sessionId: string, x: number, y: number): { x: number; y: number } {
    const frame = this.#frames.get(sessionId);
    if (!frame) throw new DesktopActionError('observation_required', '请先调用 desktop_observe 获取截图，再按截图像素坐标点击或滚动。');
    return mapImagePointToQuartz(frame, x, y);
  }

  async #requireAccessibility(): Promise<void> {
    let state: string;
    try {
      state = (await this.#port.getPermissions()).accessibility;
    } catch (error) {
      throw mapDesktopError(error);
    }
    if (state === 'denied' || state === 'restricted') {
      throw new DesktopActionError('permission_denied',
        '辅助功能未授权：请在 系统设置 > 隐私与安全性 > 辅助功能 中允许 Wick，然后重试。');
    }
  }

  async #requestApproval(
    run: CapabilityRun,
    input: DesktopToolInput,
    targetApp: string,
    sessionId: string,
  ): Promise<DesktopApprovalDecision> {
    this.#release(sessionId);
    const riskReason = 'riskReason' in input && input.riskReason ? input.riskReason : summarize(input);
    return this.#awaitApproval(run, { actionSummary: summarize(input), targetApp, riskReason });
  }

  async #enterControl(run: CapabilityRun, targetApp: string, actionSummary: string): Promise<void> {
    const holder: DesktopMutexHolder = {
      taskId: run.taskId ?? run.session.sessionId,
      sessionId: run.session.sessionId, runId: run.runId, targetApp, actionSummary,
    };
    await this.#mutex.acquire(holder, run.signal);
    if (!this.#sentinel.has(holder.sessionId)) {
      this.#sentinel.add(holder.sessionId);
      // 开哨兵失败就不能注入：否则合成输入会与用户鼠标键盘直接抢焦点。
      if (!(await this.#writeSentinel(true))) {
        this.#sentinel.delete(holder.sessionId);
        this.#mutex.release(holder.sessionId);
        throw new UserError('无法启用接管保护（系统输入监控不可用），已停止本次桌面操作。', 503);
      }
      // 等哨兵写入期间任务可能已被停止：双向核对后再继续注入。
      if (!run.active() || this.#mutex.current()?.sessionId !== holder.sessionId) {
        this.#release(holder.sessionId);
        run.signal.throwIfAborted();
        throw new UserError('当前任务已结束。', 409);
      }
    }
  }

  /** Sentinel writes are chained so a release can never land after the next acquirer's claim. */
  async #writeSentinel(on: boolean): Promise<boolean> {
    let ok = true;
    this.#sentinelWrites = this.#sentinelWrites
      .then(() => this.#port.setTakeoverSentinel(on))
      .catch(() => { ok = false; });
    await this.#sentinelWrites;
    return ok;
  }

  /** A Run that still owns the foreground lock is aborted before the lock is handed on. */
  async #abortIfHolder(sessionId: string): Promise<void> {
    if (this.#mutex.current()?.sessionId !== sessionId) return;
    try { await this.#port.abortControl(); } catch { /* the helper may already be gone */ }
  }

  #release(sessionId: string): void {
    this.#mutex.release(sessionId);
    if (!this.#sentinel.delete(sessionId)) return;
    // 只有最后一个持有哨兵的会话释放时才关闭全局接管哨兵，防止晚到的清理把新持有者的哨兵关掉。
    if (this.#sentinel.size === 0) void this.#writeSentinel(false);
  }

  #describeTarget(input: DesktopToolInput, sessionId: string): string {
    if (input.tool === 'desktop_open') return input.appName ?? input.bundleId ?? input.url ?? this.#targetApp.get(sessionId) ?? '前台应用';
    return this.#targetApp.get(sessionId) ?? '前台应用';
  }

  #event(
    input: DesktopToolInput,
    targetApp: string,
    outcome: DesktopAction['outcome'],
    summary: string,
    sessionId: string,
    code?: string,
  ): AgentEvent | null {
    if (!this.#runs.has(sessionId)) return null;
    const action: DesktopAction = {
      tool: input.tool, targetApp: targetApp.slice(0, 120), outcome,
      summary: summary.slice(0, 1000), mutating: DESKTOP_MUTATING_TOOLS.has(input.tool),
      ...(code ? { code } : {}),
    };
    return {
      kind: outcome === 'completed' ? 'status' : 'error',
      text: `桌面动作 ${input.tool} ${outcome === 'completed' ? '完成' : `失败 [${code ?? 'desktop_failed'}]`}：${action.summary}`,
      exitCode: null,
      desktopAction: action,
    };
  }

  #failure(input: DesktopToolInput, code: string, message: string, sessionId: string): CapabilityOutcome {
    return {
      event: this.#event(input, this.#describeTarget(input, sessionId), 'failed', message, sessionId, code),
      error: { code, message },
    };
  }
}

class DesktopActionError extends UserError {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message, code === 'observation_required' ? 409 : 403);
    this.code = code;
  }
}

function classify(error: unknown, aborted: boolean): DesktopFailure {
  if (error instanceof DesktopActionError) return { code: error.code, message: error.message };
  if (aborted) return { code: 'desktop_failed', message: '桌面操控已停止。' };
  const mapped = mapDesktopError(error);
  return { code: mapped.code, message: mapped.message };
}

function summarize(input: DesktopToolInput): string {
  const trim = (value: string) => value.replace(/\s+/g, ' ').trim();
  switch (input.tool) {
    case 'desktop_observe': return input.pid ? `观察应用 pid=${input.pid}` : '观察前台应用';
    case 'desktop_open': return `打开 ${[input.appName, input.bundleId, input.url].filter(Boolean).join(' / ')}`.slice(0, 300);
    case 'desktop_ax_action': return `在 pid=${input.pid} 上执行 ${input.action}(${input.ref})`.slice(0, 300);
    case 'desktop_click': return `点击截图坐标 (${Math.round(input.x)}, ${Math.round(input.y)})`;
    case 'desktop_type': return input.key ? `按 ${input.key}` : `输入 ${trim(input.text ?? '').slice(0, 80)} 字文本`;
    case 'desktop_scroll': return `在 (${Math.round(input.x)}, ${Math.round(input.y)}) 滚动 ${Math.round(input.deltaY)}`;
  }
}

export type { DesktopMutexHolder };
