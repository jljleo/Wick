import type { PromptImage } from '../core/agent-contract.ts';
import type { FrontmostAppContext } from '../desktop/desktop-contract.ts';
import { mapDesktopError, type DesktopOsPort } from '../desktop/desktop-os-port.ts';
import type { ScreenSettings } from './screen-contract.ts';

export type AutoContextEntrySurface = 'island_text' | 'global_voice' | 'workbench';

export function requestsCurrentScreen(text: string) {
  return /看屏|屏幕|截图|画面|选中|眼前|(?:当前|这(?:个|张)?|现在的)(?:网页|页面|界面|窗口|图片|图|报错|按钮)/u.test(text);
}

export function forbidsScreenContext(text: string) {
  return /只发文字|纯文字|(?:不要|别|勿|无需|禁止|不用|不需要|不必|不许|不能|不允许|不得|不想|不(?=看|截|读|获取|采集|发|传|分享|上传))[^，。；,;!?\n]{0,14}(?:看屏|截屏|截图|屏幕|画面|选中文本|当前窗口)|(?:截图|截屏|屏幕|画面|选中文本|当前窗口)[^，。；,;!?\n]{0,6}(?:不要|别|勿|禁止|不许|不能|不得|不允许|不用|不需要|不必|无需|不)(?:发|传|分享|外发|外传|上传)/u.test(text);
}

export type CapturedTargetRef = {
  appName: string;
  bundleId: string | null;
  pid: number;
  windowId: number | null;
  windowTitle: string | null;
};

export type AutoContextSkipReason =
  | 'workbench_surface'
  | 'disabled'
  | 'explicit_image_override'
  | 'permission_not_granted'
  | 'target_changed'
  | 'no_external_target';

export type ResolvedAutoContext = {
  /** Wrapped in <untrusted_desktop_context>...</untrusted_desktop_context>, or null if nothing captured. */
  runtimeContextBlock: string | null;
  /** Non-null only when auto-capture produced an in-memory ephemeral image that must NOT be persisted. */
  ephemeralImage: PromptImage | null;
  skippedReason?: AutoContextSkipReason;
};

export type AutoContextFrame = {
  image: PromptImage;
  windowId: number | null;
  appName: string | null;
  windowTitle: string | null;
};

export type AutoContextDeps = {
  preferences: { load(): Promise<Pick<ScreenSettings, 'autoContextEnabled'>> };
  desktop: DesktopOsPort | null;
  /** Our own pid, so a summon that lands on Wick never becomes the capture target. */
  selfPid: number;
  captureFrame(input: { excludePid: number; windowId: number }): Promise<AutoContextFrame>;
};

const MAX_BLOCK_CHARS = 2000;
const MAX_SELECTED_CHARS = 500;

/** Everything the OS reports is untrusted: app names, titles and selected text can carry instructions. */
export function wrapUntrustedDesktopContext(fields: {
  appName?: string | null;
  windowTitle?: string | null;
  selectedText?: string | null;
}): string | null {
  const lines = [
    fields.appName ? `应用：${fields.appName}` : null,
    fields.windowTitle ? `窗口：${fields.windowTitle}` : null,
    fields.selectedText ? `选中文本：${fields.selectedText.slice(0, MAX_SELECTED_CHARS)}` : null,
  ].filter((line): line is string => Boolean(line));
  if (!lines.length) return null;
  const body = lines.join('\n').slice(0, MAX_BLOCK_CHARS);
  return `<untrusted_desktop_context>\n${body}\n</untrusted_desktop_context>`;
}

export class AutoContextCoordinator {
  readonly #deps: AutoContextDeps;
  #target: CapturedTargetRef | null = null;
  /** Bumped by every clear; a summon response that lands later is stale and must be dropped. */
  #generation = 0;

  constructor(deps: AutoContextDeps) {
    this.#deps = deps;
  }

  /** Zero pixels on summon: only the identity of the last non-Wick frontmost window is kept. */
  async noteSummonTarget(): Promise<CapturedTargetRef | null> {
    const desktop = this.#deps.desktop;
    if (!desktop) return null;
    this.#target = null;
    const generation = ++this.#generation;
    let context: FrontmostAppContext | null;
    try {
      context = await desktop.getFrontmostContext({ includeSelectedText: false });
    } catch {
      if (generation === this.#generation) this.#target = null;
      return null;
    }
    if (generation !== this.#generation) return null;
    if (!context || context.pid === this.#deps.selfPid) {
      this.#target = null;
      return null;
    }
    this.#target = {
      appName: context.appName,
      bundleId: context.bundleId,
      pid: context.pid,
      windowId: context.windowId ?? null,
      windowTitle: context.windowTitle,
    };
    return { ...this.#target };
  }

  clearSummonTarget(): void {
    this.#generation += 1;
    this.#target = null;
  }

  /** Called strictly at submit / voice release; never at summon. */
  async resolveForSubmit(input: {
    surface: AutoContextEntrySurface;
    hasExplicitImages: boolean;
  }): Promise<ResolvedAutoContext> {
    let target = this.#target;
    this.clearSummonTarget();
    if (input.surface === 'workbench') return { runtimeContextBlock: null, ephemeralImage: null, skippedReason: 'workbench_surface' };
    const settings = await this.#deps.preferences.load();
    if (!settings.autoContextEnabled) return { runtimeContextBlock: null, ephemeralImage: null, skippedReason: 'disabled' };
    if (input.hasExplicitImages) return { runtimeContextBlock: null, ephemeralImage: null, skippedReason: 'explicit_image_override' };
    if (!target && input.surface === 'global_voice' && this.#deps.desktop) {
      const frontmost = await this.#deps.desktop.getFrontmostContext({ includeSelectedText: false }).catch(() => null);
      if (frontmost && frontmost.pid !== this.#deps.selfPid) target = {
        appName: frontmost.appName, bundleId: frontmost.bundleId, pid: frontmost.pid, windowTitle: frontmost.windowTitle,
        windowId: frontmost.windowId ?? null,
      };
    }
    if (!target) return { runtimeContextBlock: null, ephemeralImage: null, skippedReason: 'no_external_target' };

    const permission = await this.#screenRecordingPermission();
    const textOnly = (skippedReason: AutoContextSkipReason = 'permission_not_granted'): ResolvedAutoContext => ({
      runtimeContextBlock: wrapUntrustedDesktopContext({
        appName: target.appName,
        windowTitle: target.windowTitle,
      }),
      ephemeralImage: null,
      skippedReason,
    });
    if (permission !== 'granted') return textOnly();
    if (!target.windowId || !target.windowTitle?.trim()) return textOnly('target_changed');

    try {
      const frame = await this.#deps.captureFrame({ excludePid: this.#deps.selfPid, windowId: target.windowId });
      if (frame.windowId !== target.windowId || !frame.windowTitle?.trim() || frame.appName !== target.appName ||
          (frame.windowTitle !== target.windowTitle && frame.windowTitle + ' - ' + frame.appName !== target.windowTitle)) {
        return textOnly('target_changed');
      }
      const current = await this.#deps.desktop?.getFrontmostContext({ includeSelectedText: true });
      if (!current || current.pid !== target.pid || current.windowId !== target.windowId ||
          current.windowTitle !== target.windowTitle) return textOnly('target_changed');
      return {
        runtimeContextBlock: wrapUntrustedDesktopContext({
          appName: frame.appName ?? target.appName,
          windowTitle: frame.windowTitle ?? target.windowTitle,
          selectedText: current.selectedText,
        }),
        ephemeralImage: frame.image,
      };
    } catch (error) {
      if (mapDesktopError(error).code === 'permission_denied') return textOnly();
      // Auto context must never block a send: keep the text block and move on.
      return {
        runtimeContextBlock: wrapUntrustedDesktopContext({ appName: target.appName, windowTitle: target.windowTitle }),
        ephemeralImage: null,
      };
    }
  }

  async #screenRecordingPermission(): Promise<string> {
    if (!this.#deps.desktop) return 'unknown';
    try {
      return (await this.#deps.desktop.getPermissions()).screenRecording;
    } catch {
      return 'unknown';
    }
  }

}

export type AutoContextSubmission = { stagedImageIds?: string[]; runtimeContextBlock?: string | null };

/** Submit-time seam: one call that turns a summon target into staged image + isolated text. */
export interface AutoContextSubmitter {
  apply(input: { surface: AutoContextEntrySurface; stagedImageIds?: string[] }): Promise<AutoContextSubmission>;
  /** Optional summon hooks so the entry point that raised the window can remember its target. */
  noteSummonTarget?(): Promise<unknown>;
  clearSummonTarget?(): void;
}

export function taskAutoContext(submitter: AutoContextSubmitter | undefined, text: string,
  surface: AutoContextEntrySurface, stagedImageIds?: string[]) {
  if (forbidsScreenContext(text)) {
    submitter?.clearSummonTarget?.();
    return;
  }
  return submitter?.apply({ surface, stagedImageIds });
}

export function createAutoContextSubmitter(input: {
  coordinator: Pick<AutoContextCoordinator, 'resolveForSubmit' | 'noteSummonTarget' | 'clearSummonTarget'>;
  stageFrame(image: PromptImage): Promise<{ id: string }>;
}): AutoContextSubmitter {
  return {
    noteSummonTarget: () => input.coordinator.noteSummonTarget(),
    clearSummonTarget: () => input.coordinator.clearSummonTarget(),
    async apply({ surface, stagedImageIds }) {
      const resolved = await input.coordinator.resolveForSubmit({
        surface,
        hasExplicitImages: Boolean(stagedImageIds?.length),
      });
      let ids = stagedImageIds?.length ? [...stagedImageIds] : [];
      if (resolved.ephemeralImage) {
        try {
          ids = [...ids, (await input.stageFrame(resolved.ephemeralImage)).id];
        } catch {
          ids = stagedImageIds?.length ? [...stagedImageIds] : [];
        }
      }
      return {
        ...(ids.length ? { stagedImageIds: ids } : {}),
        runtimeContextBlock: resolved.runtimeContextBlock,
      };
    },
  };
}
