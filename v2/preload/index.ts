import { contextBridge, ipcRenderer } from 'electron';
import type { IslandBridge } from '../core/island.ts';
import { modelStatus } from '../core/model.ts';
import { failureNotice, homeRequest, homeResult, type HomeBridge } from '../core/home.ts';
import { installOutput } from './audio.ts';

installOutput();

const bridge: IslandBridge = {
  permissions(...args) { return ipcRenderer.invoke('island:permissions', ...args); },
  openSettings(...args) { return ipcRenderer.invoke('island:settings', ...args); },
  async modelStatus(...args) {
    if (args.length) return 'unavailable';
    const result = modelStatus.safeParse(await ipcRenderer.invoke('island:model-status'));
    return result.success ? result.data : 'unavailable';
  },
  async openModelSettings(...args) {
    return !args.length && (await ipcRenderer.invoke('island:models')) === true;
  },
  subscribe({ layout, pointer, guide, model, dismiss, escapeUnavailable }) {
    ipcRenderer.on('island:guide', (_, state) => {
      if (state === 'visible' || state === 'paused' || state === 'closed') guide(state);
    });
    ipcRenderer.on('island:layout', (_, value) => layout(value));
    ipcRenderer.on('island:pointer', (_, value) => pointer(value));
    ipcRenderer.on('island:model-status', (_, ...args) => {
      const result = modelStatus.safeParse(args[0]);
      if (args.length === 1 && result.success) model(result.data);
    });
    ipcRenderer.on('island:escape-unavailable', (_, ...args) => {
      if (args.length === 1 && typeof args[0] === 'boolean') escapeUnavailable(args[0]);
    });
    ipcRenderer.on('island:dismiss', (_, ...args) => { if (!args.length) dismiss(); });
  },
  release() { ipcRenderer.send('island:release'); },
  hit(value) { ipcRenderer.send('island:hit', value); },
};
contextBridge.exposeInMainWorld('island', bridge);

const home: HomeBridge = {
  async run(...args) {
    const request = homeRequest.safeParse(args[0]);
    if (args.length !== 1 || !request.success) return { kind: 'error', error: 'invalid' };
    const result = homeResult.safeParse(await ipcRenderer.invoke('home:run', request.data));
    return result.success ? result.data : { kind: 'error', error: 'invalid' };
  },
  subscribe(changed, failure) {
    const receive = (_: Electron.IpcRendererEvent, ...args: unknown[]) => { if (!args.length) changed(); };
    const notify = (_: Electron.IpcRendererEvent, ...args: unknown[]) => {
      const event = failureNotice.safeParse(args[0]);
      if (args.length === 1 && event.success) failure(event.data);
    };
    ipcRenderer.on('home:changed', receive);
    ipcRenderer.on('home:failure', notify);
    return () => {
      ipcRenderer.removeListener('home:changed', receive);
      ipcRenderer.removeListener('home:failure', notify);
    };
  },
};
contextBridge.exposeInMainWorld('home', home);
