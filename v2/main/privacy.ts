import { spawnSync } from 'node:child_process';
import { SYSTEM_SETTINGS_URLS } from '../../src/electron/host-permissions.ts';
import type { PrivacyId, PrivacyRow } from '../core/island.ts';

const panes = [
  { id: 'accessibility', url: SYSTEM_SETTINGS_URLS.accessibility },
  { id: 'screen', url: SYSTEM_SETTINGS_URLS.screenCapture },
  { id: 'microphone', url: SYSTEM_SETTINGS_URLS.microphone },
] as const satisfies readonly { id: PrivacyId; url: string }[];

// Wick's running process reported a grant after macOS denied screen capture.
export function screenPreflight(executable: string): PrivacyRow['status'] {
  const { status, error, signal } = spawnSync(executable, ['--check-screen'], {
    stdio: 'ignore', timeout: 500, killSignal: 'SIGKILL',
  });
  if (error || signal) return 'unknown';
  return status === 0 ? 'granted' : status === 1 ? 'denied' : 'unknown';
}

export function privacyHandlers(
  host: Electron.WebContents,
  system: Pick<Electron.SystemPreferences, 'isTrustedAccessibilityClient' | 'getMediaAccessStatus' | 'askForMediaAccess'>,
  openExternal: (url: string) => Promise<void>,
  options?: { cacheMs?: number; now?: () => number; onDenied?(): void; preflightScreen?(): PrivacyRow['status'] },
) {
  const cacheMs = options?.cacheMs ?? 0;
  const now = options?.now ?? (() => performance.now());
  const grantedAt = new Map<PrivacyId, number>();

  function check(event: Electron.IpcMainInvokeEvent, valid: boolean) {
    if (!valid || event.sender !== host || !event.senderFrame || event.senderFrame !== host.mainFrame) {
      throw new Error('无效的权限请求');
    }
  }

  function read({ id }: { id: PrivacyId }): PrivacyRow {
    let status: PrivacyRow['status'];
    try {
      if (id === 'accessibility') status = system.isTrustedAccessibilityClient(false) ? 'granted' : 'denied';
      else if (id === 'screen' && options?.preflightScreen) status = options.preflightScreen();
      else status = system.getMediaAccessStatus(id);
    } catch {
      status = 'unknown';
    }
    if (status !== 'granted') options?.onDenied?.();
    if (cacheMs > 0) {
      if (status === 'granted') grantedAt.set(id, now());
      else grantedAt.delete(id);
    }
    return { id, status };
  }

  return {
    granted(id: PrivacyId, probe?: { fresh?: boolean }) {
      if (cacheMs > 0 && !probe?.fresh) {
        const at = grantedAt.get(id);
        if (at !== undefined && now() - at < cacheMs) return true;
      }
      return read({ id }).status === 'granted';
    },
    invalidate() { grantedAt.clear(); },
    list(event: Electron.IpcMainInvokeEvent, ...args: unknown[]) {
      check(event, args.length === 0);
      return panes.map(read);
    },
    async open(event: Electron.IpcMainInvokeEvent, ...args: unknown[]) {
      check(event, args.length === 1);
      const pane = panes.find(({ id }) => id === args[0]);
      if (!pane) throw new Error('未知的权限类型');
      const micStatus = pane.id === 'microphone' ? read(pane).status : undefined;
      grantedAt.delete(pane.id);
      if (micStatus === 'not-determined') {
        await system.askForMediaAccess('microphone');
        grantedAt.delete('microphone');
        return;
      }
      await openExternal(pane.url);
      grantedAt.delete(pane.id);
      return { id: pane.id, restricted: micStatus === 'restricted' };
    },
  };
}
