import type { Workbench } from '../core/workbench.ts';
import type { VoiceService } from '../voice/voice-service.ts';
import type {
  VoiceStateSnapshot, VoiceTarget, VoiceTranscriptDelivery,
} from '../voice/voice-contract.ts';
import type { BrowserTargetContext } from '../core/workbench.ts';
import type { FocusBrowserTabInput } from '../browser/browser-bridge-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { HomeCoordinatorPort } from './home-coordinator.ts';
import type { AutoContextEntrySurface, AutoContextSubmitter } from '../screen/auto-context.ts';
import type { StartVoiceCaptureRequest, VoiceTranscriptDraftEvent } from './contract.ts';

export type VoiceOrigin = {
  window: 'companion' | 'main';
  scope: 'companion' | 'permanent' | 'draft' | `task:${string}`;
};

type CompletedTurn = {
  scope: 'home' | 'task';
  taskId: string;
  runId: string;
  text: string;
};

/** Owns per-run voice state so a background Task can never overwrite Home's receipt. */
export class VoiceCoordinator {
  readonly #voice: () => VoiceService | null;
  readonly #home: HomeCoordinatorPort;
  readonly #lead: Workbench;
  readonly #wake: () => void;
  readonly #draft: (draft: VoiceTranscriptDraftEvent, origin: VoiceOrigin) => void;
  readonly #submitted: (input: { scope: string; taskId: string; runId: string; imageIds: string[] }) => void;
  readonly #autoContext: AutoContextSubmitter | undefined;
  readonly #resolveBrowserTarget: ((target: FocusBrowserTabInput) => BrowserTargetContext) | undefined;
  readonly #canAutoSend: (() => boolean) | undefined;
  readonly #runs = new Map<string, { scope: 'home' | 'task'; taskId: string }>();
  #pendingContext: { stagedImageIds?: string[]; browserTarget?: FocusBrowserTabInput } | null = null;
  #pendingOrigin: VoiceOrigin = { window: 'companion', scope: 'companion' };
  #disposed = false;

  constructor(input: {
    voice: () => VoiceService | null;
    home: HomeCoordinatorPort;
    lead: Workbench;
    wake: () => void;
    draft: (draft: VoiceTranscriptDraftEvent, origin: VoiceOrigin) => void;
    submitted: (input: { scope: string; taskId: string; runId: string; imageIds: string[] }) => void;
    autoContext?: AutoContextSubmitter;
    resolveBrowserTarget?: (target: FocusBrowserTabInput) => BrowserTargetContext;
    canAutoSend?: () => boolean;
  }) {
    this.#voice = input.voice;
    this.#home = input.home;
    this.#lead = input.lead;
    this.#wake = input.wake;
    this.#draft = input.draft;
    this.#submitted = input.submitted;
    this.#autoContext = input.autoContext;
    this.#resolveBrowserTarget = input.resolveBrowserTarget;
    this.#canAutoSend = input.canAutoSend;
  }

  async startCapture(input: {
    target: VoiceTarget | 'home' | 'task';
    taskId?: string;
    source: 'hotkey' | 'companion' | 'workbench';
    stagedImageIds?: string[];
    triggerMode?: StartVoiceCaptureRequest['triggerMode'];
    browserTarget?: StartVoiceCaptureRequest['browserTarget'];
  }, meta?: { senderIsMain: boolean }): Promise<VoiceStateSnapshot> {
    const voice = this.#voice();
    if (!voice) throw new Error('语音服务尚未就绪。');
    if (voice.isCapturing()) throw new Error('语音正在录入，请先结束当前录音。');
    const target: VoiceTarget = input.target === 'home'
      ? { kind: 'home' }
      : input.target === 'task'
        ? { kind: 'task', taskId: input.taskId ?? '' }
        : input.target;
    const browserTarget = input.browserTarget
      ? { browserId: input.browserTarget.browserId, tabId: input.browserTarget.tabId }
      : undefined;
    this.#pendingContext = {
      ...(input.stagedImageIds?.length ? { stagedImageIds: input.stagedImageIds } : {}),
      ...(browserTarget ? { browserTarget } : {}),
    };
    const senderIsMain = meta?.senderIsMain ?? input.source === 'workbench';
    this.#pendingOrigin = senderIsMain
      ? { window: 'main', scope: target.kind === 'home' || target.kind === 'codex_answer' ? 'permanent' : target.kind === 'new_task' ? 'draft' : `task:${target.taskId}` }
      : { window: 'companion', scope: 'companion' };
    this.#wake();
    try {
      await voice.startCapture({ target, triggerMode: input.triggerMode });
    } catch (error) {
      this.#pendingContext = null;
      throw error;
    }
    return voice.getState();
  }

  /** Global hotkeys bypass startCapture; drop any stale images/origin before a fresh capture. */
  prepareHotkeyCapture(): void {
    this.#pendingContext = null;
    this.#pendingOrigin = { window: 'companion', scope: 'companion' };
    // Hotkey press is the summon: remember the target app now, capture pixels only at submit.
    this.#autoContext?.clearSummonTarget?.();
    void this.#autoContext?.noteSummonTarget?.();
  }

  /** Cancel drops the pending turn only; the summon target was already cleared when it was recorded. */
  clearPendingContext(): void {
    this.#pendingContext = null;
    this.#pendingOrigin = { window: 'companion', scope: 'companion' };
    this.#autoContext?.clearSummonTarget?.();
  }

  async handleTranscript(delivery: VoiceTranscriptDelivery): Promise<void> {
    if (this.#disposed) return;
    const context = this.#pendingContext;
    const origin = this.#pendingOrigin;
    this.#pendingContext = null;
    const voice = this.#voice();
    if (delivery.target.kind === 'codex_answer' || !delivery.autoSend || !voice) {
      this.#draft({
        draftId: crypto.randomUUID(),
        text: delivery.text,
        target: delivery.target,
        reason: 'review',
        ...(context?.browserTarget ? { browserTarget: context.browserTarget } : {}),
      }, origin);
      return;
    }
    if (this.#canAutoSend && !this.#canAutoSend()) {
      this.#draft({
        draftId: crypto.randomUUID(),
        text: delivery.text,
        target: delivery.target,
        reason: 'send_failed',
        error: '尚未配置可用模型。语音内容已保留，请先配置模型后再发送。',
        ...(context?.browserTarget ? { browserTarget: context.browserTarget } : {}),
      }, origin);
      return;
    }
    const surface: AutoContextEntrySurface = origin.window === 'main' ? 'workbench' : 'global_voice';
    let createdTaskId: string | undefined;
    // 自动发送失败后输入框会接手这条文本；原样重试必须复用这次投递的 requestId 与附件。
    const requestId = crypto.randomUUID();
    let stagedImageIds = context?.stagedImageIds;
    voice.beginReply?.();
    try {
      if (delivery.target.kind === 'home') {
        const result = await this.#home.sendHomeMessage({
          text: delivery.text,
          requestId,
          surface,
          ...(stagedImageIds?.length ? { stagedImageIds } : {}),
          ...(context?.browserTarget ? {
            target: () => {
              const resolve = this.#resolveBrowserTarget;
              if (!resolve) throw new UserError('浏览器目标解析暂不可用。', 503);
              return resolve(context.browserTarget!);
            },
          } : {}),
        });
        const homeId = result.detail.home.id;
        this.#speakReceipt(result, homeId);
        if (stagedImageIds?.length) {
          this.#submitted({ scope: origin.scope, taskId: homeId, runId: result.runId, imageIds: stagedImageIds });
        }
        return;
      }
      const taskId = delivery.target.kind === 'new_task'
        ? (createdTaskId = this.#lead.createTask({
          title: delivery.text.trim().slice(0, 60) || 'Wick 新任务',
          operationId: crypto.randomUUID(),
        }).id)
        : delivery.target.taskId;
      const auto = await this.#autoContext?.apply({ surface, stagedImageIds: context?.stagedImageIds });
      stagedImageIds = auto?.stagedImageIds ?? context?.stagedImageIds;
      const result = this.#lead.sendTaskMessage({
        taskId,
        text: delivery.text,
        requestId,
        ...(stagedImageIds?.length ? { stagedImageIds } : {}),
        ...(auto?.runtimeContextBlock ? { autoRuntimeContext: auto.runtimeContextBlock } : {}),
      });
      this.#runs.set(result.runId, { scope: 'task', taskId });
      if (this.#runs.size > 200) {
        const oldest = this.#runs.keys().next().value;
        if (oldest) this.#runs.delete(oldest);
      }
      if (stagedImageIds?.length) {
        this.#submitted({ scope: origin.scope, taskId, runId: result.runId, imageIds: stagedImageIds });
      }
    } catch (error) {
      voice.endReply?.();
      this.#draft({
        draftId: crypto.randomUUID(),
        text: delivery.text,
        // 任务已经建好但消息没发出去：重试必须投递到同一任务，不能再建一个。
        target: createdTaskId ? { kind: 'task', taskId: createdTaskId } : delivery.target,
        reason: 'send_failed',
        error: error instanceof Error ? error.message : '发送失败，请重试。',
        requestId,
        ...(stagedImageIds?.length ? { stagedImageIds } : {}),
        ...(context?.browserTarget ? { browserTarget: context.browserTarget } : {}),
      }, origin);
    }
  }

  handleCompletedTurn(turn: CompletedTurn): void {
    const tracked = this.#runs.get(turn.runId);
    if (tracked) this.#runs.delete(turn.runId);
    if (this.#disposed) return;
    const text = turn.scope === 'home' || tracked ? turn.text : null;
    const voice = this.#voice();
    if (text && voice?.getState().phase === 'replying') void voice.speakReply(text).catch(() => {});
  }

  forgetRun(runId: string): void {
    this.#runs.delete(runId);
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#runs.clear();
    this.#pendingContext = null;
  }

  #speakReceipt(result: Awaited<ReturnType<HomeCoordinatorPort['sendHomeMessage']>>, homeId: string): void {
    const { receipts, runId, reply } = result;
    const continued = receipts.filter(item => item.kind === 'continued' && item.outcome === 'accepted');
    const accepted = receipts.filter(item => item.kind === 'spawned' && item.outcome === 'accepted').length;
    const failed = receipts.filter(item => item.outcome === 'failed').length;
    const unknown = receipts.filter(item => item.outcome === 'unknown').length;
    let text = receipts.length ? [
      accepted && `${accepted} 项已交办`, continued.length && `${continued.length} 项已续接`,
      failed && `${failed} 项未能启动`, unknown && `${unknown} 项未确认`,
    ].filter(Boolean).join('，') : reply;
    if (receipts.length === 1 && continued[0]) {
      try { text = `已续接到任务：${this.#lead.getTask(continued[0].taskId).task.title}`; }
      catch { /* The target may have been deleted since dispatch. */ }
    }
    this.handleCompletedTurn({ scope: 'home', taskId: homeId, runId, text });
  }
}
