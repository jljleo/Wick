import { SYSTEM_SETTINGS_URLS } from '../../src/electron/host-permissions.ts';
import type { PrivacyId, PrivacyRow } from '../core/island.ts';

const panes = [
  { id: 'accessibility', url: SYSTEM_SETTINGS_URLS.accessibility },
  { id: 'screen', url: SYSTEM_SETTINGS_URLS.screenCapture },
  { id: 'microphone', url: SYSTEM_SETTINGS_URLS.microphone },
] as const satisfies readonly { id: PrivacyId; url: string }[];

export function privacyHandlers(
  host: Electron.WebContents,
  system: Pick<Electron.SystemPreferences, 'isTrustedAccessibilityClient' | 'getMediaAccessStatus' | 'askForMediaAccess'>,
  openExternal: (url: string) => Promise<void>,
) {
  function check(event: Electron.IpcMainInvokeEvent, valid: boolean) {
    if (!valid || event.sender !== host || !event.senderFrame || event.senderFrame !== host.mainFrame) {
      throw new Error('无效的权限请求');
    }
  }

  function read({ id }: { id: PrivacyId }): PrivacyRow {
    try {
      if (id === 'accessibility') {
        return { id, status: system.isTrustedAccessibilityClient(false) ? 'granted' : 'denied' };
      }
      return { id, status: system.getMediaAccessStatus(id) };
    } catch {
      return { id, status: 'unknown' };
    }
  }

  return {
    granted(id: PrivacyId) { return read({ id }).status === 'granted'; },
    list(event: Electron.IpcMainInvokeEvent, ...args: unknown[]) {
      check(event, args.length === 0);
      return panes.map(read);
    },
    async open(event: Electron.IpcMainInvokeEvent, ...args: unknown[]) {
      check(event, args.length === 1);
      const pane = panes.find(({ id }) => id === args[0]);
      if (!pane) throw new Error('未知的权限类型');
      const micStatus = pane.id === 'microphone' ? read(pane).status : undefined;
      if (micStatus === 'not-determined') {
        await system.askForMediaAccess('microphone');
        return;
      }
      await openExternal(pane.url);
      return { id: pane.id, restricted: micStatus === 'restricted' };
    },
  };
}
