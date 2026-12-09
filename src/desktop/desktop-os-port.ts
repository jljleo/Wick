import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import {
  HELPER_PROTOCOL_VERSION,
  type HelperRequest,
} from '../electron/macos-helper-contract.ts';
import type { MacosHelperSupervisor } from '../electron/macos-helper.ts';
import { UserError } from '../storage/domain.ts';
import {
  desktopAbortResultSchema,
  desktopAxObservationSchema,
  desktopCaptureResultSchema,
  desktopFrontmostContextDataSchema,
  desktopOpenResultSchema,
  desktopPerformedResultSchema,
  desktopPermissionsSchema,
  desktopTakeoverSentinelResultSchema,
  desktopTypeResultSchema,
  type DesktopAxAction,
  type DesktopAxObservation,
  type DesktopCaptureRequest,
  type DesktopCaptureResult,
  type DesktopClickRequest,
  type DesktopModifier,
  type DesktopOpenRequest,
  type DesktopPermissions,
  type DesktopScrollRequest,
  type DesktopTakeoverReason,
  type DesktopTypeRequest,
  type FrontmostAppContext,
} from './desktop-contract.ts';

export type DesktopPortErrorCode =
  | 'helper_unavailable'
  | 'unsupported_os'
  | 'permission_denied'
  | 'helper_takeover_unavailable'
  | 'desktop_failed';

const STATUS_BY_CODE: Record<DesktopPortErrorCode, number> = {
  helper_unavailable: 503,
  unsupported_os: 501,
  permission_denied: 403,
  helper_takeover_unavailable: 503,
  desktop_failed: 502,
};

/** A desktop failure the UI can act on: retry, ask for permission, or fall back. */
export class DesktopPortError extends UserError {
  readonly code: DesktopPortErrorCode;

  constructor(code: DesktopPortErrorCode, message: string) {
    super(message, STATUS_BY_CODE[code]);
    this.code = code;
  }
}

export interface DesktopOsPort {
  getPermissions(): Promise<DesktopPermissions>;
  openAccessibilitySettings(): Promise<void>;
  getFrontmostContext(options?: { includeSelectedText?: boolean }): Promise<FrontmostAppContext | null>;
  captureScreen(input: DesktopCaptureRequest): Promise<DesktopCaptureResult>;
  observeAx(input: { pid?: number; windowId?: number }): Promise<DesktopAxObservation>;
  openTarget(input: DesktopOpenRequest): Promise<{ opened: boolean; appName?: string }>;
  performAxAction(input: { pid: number; ref: string; action: DesktopAxAction; value?: string }): Promise<void>;
  click(input: DesktopClickRequest): Promise<void>;
  type(input: DesktopTypeRequest): Promise<{ method: 'cgevent' | 'clipboard_paste' }>;
  scroll(input: DesktopScrollRequest): Promise<void>;
  setTakeoverSentinel(active: boolean): Promise<void>;
  abortControl(): Promise<void>;
  onUserTakeover(listener: (event: { reason: DesktopTakeoverReason; ts: number }) => void): () => void;
}

const PERMISSION_DENIED = new Set(['screen_recording_denied', 'accessibility_denied', 'permission_denied']);
const UNSUPPORTED = new Set(['unsupported_os', 'screen_capture_unavailable', 'unsupported']);

/** Maps helper failures onto stable, user-facing codes for the capability layer. */
export function mapDesktopError(error: unknown): DesktopPortError {
  if (error instanceof DesktopPortError) return error;
  const message = error instanceof Error ? error.message : String(error);
  const helperCode = /^([a-z_]+):/.exec(message)?.[1] ?? '';
  if (PERMISSION_DENIED.has(helperCode)) return new DesktopPortError('permission_denied', message);
  if (UNSUPPORTED.has(helperCode)) return new DesktopPortError('unsupported_os', message);
  if (helperCode === 'sentinel_unavailable') {
    return new DesktopPortError('helper_takeover_unavailable', '接管保护不可用：无法安装系统输入事件监听（需辅助功能权限）');
  }
  if (message.includes('macOS helper is unavailable') || message.includes('macOS helper is degraded')) {
    return new DesktopPortError('helper_unavailable', message);
  }
  return new DesktopPortError('desktop_failed', message);
}

type WithoutEnvelope<T> = T extends unknown ? Omit<T, 'v' | 'id'> : never;
export type HelperRequestWithoutEnvelope = WithoutEnvelope<HelperRequest>;

export class MacosHelperDesktopOsPort implements DesktopOsPort {
  readonly #supervisor: MacosHelperSupervisor;

  constructor(supervisor: MacosHelperSupervisor) {
    this.#supervisor = supervisor;
  }

  async getPermissions(): Promise<DesktopPermissions> {
    return this.#call<DesktopPermissions>(
      { cmd: 'get_desktop_permissions' },
      desktopPermissionsSchema,
    );
  }

  async openAccessibilitySettings(): Promise<void> {
    await this.openTarget({
      url: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
    });
  }

  async getFrontmostContext(options: { includeSelectedText?: boolean } = {}): Promise<FrontmostAppContext | null> {
    return this.#call<FrontmostAppContext | null>(
      { cmd: 'get_frontmost_context', ...options },
      desktopFrontmostContextDataSchema,
    );
  }

  async captureScreen(input: DesktopCaptureRequest): Promise<DesktopCaptureResult> {
    const status = await this.#supervisor.start();
    if (status !== 'ready') {
      throw new DesktopPortError('helper_unavailable', `macOS helper is ${status}`);
    }
    if (!this.#supervisor.getCapabilities().includes('screen_capture')) {
      throw new DesktopPortError('unsupported_os', 'screen_capture_unavailable: macOS 14 or newer is required');
    }
    return this.#call<DesktopCaptureResult>({ cmd: 'capture_screen', ...input }, desktopCaptureResultSchema);
  }

  async observeAx(input: { pid?: number; windowId?: number }): Promise<DesktopAxObservation> {
    return this.#call<DesktopAxObservation>({ cmd: 'observe_ax', ...input }, desktopAxObservationSchema);
  }

  async openTarget(input: DesktopOpenRequest): Promise<{ opened: boolean; appName?: string }> {
    return this.#call<{ opened: boolean; appName?: string }>({ cmd: 'desktop_open', ...input }, desktopOpenResultSchema);
  }

  async performAxAction(input: {
    pid: number;
    ref: string;
    action: DesktopAxAction;
    value?: string;
  }): Promise<void> {
    await this.#call({ cmd: 'desktop_ax_action', ...input }, desktopPerformedResultSchema);
  }

  async click(input: DesktopClickRequest): Promise<void> {
    await this.#call({ cmd: 'desktop_click', ...input }, desktopPerformedResultSchema);
  }

  async type(input: DesktopTypeRequest): Promise<{ method: 'cgevent' | 'clipboard_paste' }> {
    return this.#call<{ method: 'cgevent' | 'clipboard_paste' }>(
      { cmd: 'desktop_type', ...input },
      desktopTypeResultSchema,
    );
  }

  async scroll(input: DesktopScrollRequest): Promise<void> {
    await this.#call({ cmd: 'desktop_scroll', ...input }, desktopPerformedResultSchema);
  }

  async setTakeoverSentinel(active: boolean): Promise<void> {
    const result = await this.#call({ cmd: 'set_takeover_sentinel', active }, desktopTakeoverSentinelResultSchema);
    if (active && result.active !== true) {
      throw new DesktopPortError('helper_takeover_unavailable', '接管保护不可用：无法安装系统输入事件监听');
    }
  }

  async abortControl(): Promise<void> {
    await this.#call({ cmd: 'abort_desktop_control' }, desktopAbortResultSchema);
  }

  onUserTakeover(listener: (event: { reason: DesktopTakeoverReason; ts: number }) => void): () => void {
    return this.#supervisor.onUserTakeover(listener);
  }

  async #call<T>(request: HelperRequestWithoutEnvelope, schema: z.ZodType<T>): Promise<T> {
    try {
      return await this.#supervisor.requestDesktop(
        { v: HELPER_PROTOCOL_VERSION, id: randomUUID(), ...request } as HelperRequest,
        schema,
      );
    } catch (error) {
      throw mapDesktopError(error);
    }
  }
}

export type { DesktopModifier };
