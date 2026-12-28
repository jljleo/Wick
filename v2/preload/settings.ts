import { contextBridge, ipcRenderer } from 'electron';
import { settingsRequest, settingsResult, settingsView, type SettingsBridge } from '../core/settings.ts';

const bridge: SettingsBridge = {
  async run(...args) {
    const request = settingsRequest.safeParse(args[0]);
    if (args.length !== 1 || !request.success) return { kind: 'error', error: 'invalid' };
    const reply = await ipcRenderer.invoke('settings:run', request.data);
    const parsed = settingsResult.safeParse(reply);
    return parsed.success ? parsed.data : { kind: 'error', error: 'invalid' };
  },
  subscribe(listener, showModel) {
    const receive = (_: Electron.IpcRendererEvent, ...args: unknown[]) => {
      const parsed = settingsView.safeParse(args[0]);
      if (args.length === 1 && parsed.success) listener(parsed.data);
    };
    const reveal = (_: Electron.IpcRendererEvent, ...args: unknown[]) => {
      if (!args.length) showModel();
    };
    ipcRenderer.on('settings:view', receive);
    ipcRenderer.on('settings:show-model', reveal);
    return () => {
      ipcRenderer.removeListener('settings:view', receive);
      ipcRenderer.removeListener('settings:show-model', reveal);
    };
  },
};

if (location.protocol === 'file:' && location.pathname.endsWith('/settings.html')) {
  window.navigation.addEventListener('navigate', event => event.preventDefault());
  window.addEventListener('keydown', event => {
    if (event.isTrusted && !event.isComposing && event.metaKey && !event.altKey && !event.ctrlKey &&
        !event.shiftKey && event.key.toLowerCase() === 'q') {
      event.preventDefault();
      void bridge.run({ type: 'quit' });
    }
  });
  contextBridge.exposeInMainWorld('settings', bridge);
}
