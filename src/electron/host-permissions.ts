import { UserError } from '../storage/domain.ts';
import type { ScreenPermissionStatus } from '../screen/screen-contract.ts';

/**
 * Every macOS privacy probe and system-settings deep link lives here, behind injected ports.
 * `src/electron/main.ts` is the only place that binds these to Electron's `systemPreferences`,
 * `shell` and `desktopCapturer`; host modules never import Electron runtime modules.
 */
export const SYSTEM_SETTINGS_URLS = {
  screenCapture: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture',
  accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility',
  microphone: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone',
  speechRecognition: 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition',
} as const;

export type VoicePermissionKind = 'microphone' | 'speechRecognition';

export type NativePermissionPort = {
  platform: NodeJS.Platform;
  getScreenAccessStatus(): ScreenPermissionStatus;
  requestMicrophoneAccess(): Promise<boolean>;
  /** Lightweight capture query that registers the app in TCC and can surface the macOS prompt. */
  triggerScreenRegistration(): Promise<void>;
  openExternal(url: string): Promise<void>;
};

export type ScreenPermissionProbe = {
  getPermissionStatus(): ScreenPermissionStatus;
  assertPermission(): Promise<void>;
  openPermissionSettings(): Promise<void>;
};

export type VoicePermissionProbe = {
  requestMicrophonePermission(): Promise<'granted' | 'denied' | 'unknown'>;
  openPermissionSettings(kind: VoicePermissionKind): Promise<void>;
};

export function createScreenPermissionProbe(port: NativePermissionPort): ScreenPermissionProbe {
  const getPermissionStatus = () => port.platform === 'darwin' ? port.getScreenAccessStatus() : 'unknown';
  return {
    getPermissionStatus,
    async assertPermission() {
      if (port.platform !== 'darwin') return;
      const status = port.getScreenAccessStatus();
      if (status === 'granted') return;
      if (status === 'restricted') {
        throw new UserError('系统策略限制了屏幕录制权限，请检查设备管理设置后重试。', 403);
      }
      // On macOS, CGPreflightScreenCaptureAccess maps both unprompted and denied to 'denied';
      // trigger a lightweight capture query once so macOS can prompt or register the app in TCC.
      await port.triggerScreenRegistration();
      if (port.getScreenAccessStatus() !== 'granted') {
        throw new UserError(
          '需要屏幕录制权限。请在 macOS「系统设置 → 隐私与安全性 → 录屏与系统录音」中允许本应用（开发模式请允许启动终端或 Electron），然后重启 WALLA 重试。',
          403,
        );
      }
    },
    async openPermissionSettings() {
      if (port.platform !== 'darwin') return;
      if (port.getScreenAccessStatus() !== 'granted') await port.triggerScreenRegistration();
      await port.openExternal(SYSTEM_SETTINGS_URLS.screenCapture);
    },
  };
}

export function createVoicePermissionProbe(port: NativePermissionPort): VoicePermissionProbe {
  return {
    async requestMicrophonePermission() {
      if (port.platform !== 'darwin') return 'granted';
      return (await port.requestMicrophoneAccess()) ? 'granted' : 'denied';
    },
    async openPermissionSettings(kind) {
      if (port.platform !== 'darwin') return;
      await port.openExternal(kind === 'microphone'
        ? SYSTEM_SETTINGS_URLS.microphone
        : SYSTEM_SETTINGS_URLS.speechRecognition);
    },
  };
}

export const NATIVE_DIALOG_PROPERTIES = ['openFile', 'openDirectory', 'multiSelections'] as const;
export type NativeDialogProperty = (typeof NATIVE_DIALOG_PROPERTIES)[number];
export type NativeOpenDialogOptions = { title?: string; properties: NativeDialogProperty[] };
export type NativeDialogPort = {
  showOpenDialog(options: NativeOpenDialogOptions): Promise<{ canceled: boolean; filePaths: string[] }>;
};

const NATIVE_DIALOG_PROPERTY_SET = new Set<string>(NATIVE_DIALOG_PROPERTIES);

/**
 * File/folder selection gate: only the three supported properties cross into Electron and the
 * caller always receives a flat path list, never Electron's `{ canceled, filePaths }` envelope.
 */
export async function showNativeOpenDialog(port: NativeDialogPort, options: NativeOpenDialogOptions): Promise<string[]> {
  const invalid = options.properties.find(property => !NATIVE_DIALOG_PROPERTY_SET.has(property));
  if (invalid) throw new UserError(`不支持的目录选择参数：${invalid}。`, 400);
  if (!options.properties.length) throw new UserError('目录选择至少需要一种模式。', 400);
  const title = options.title?.trim();
  const result = await port.showOpenDialog({
    ...(title ? { title: title.slice(0, 200) } : {}),
    properties: options.properties,
  });
  return result.canceled ? [] : [...result.filePaths];
}
