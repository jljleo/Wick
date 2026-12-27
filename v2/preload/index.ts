import { contextBridge, ipcRenderer } from 'electron';
import type { IslandBridge } from '../core/island.ts';
import { modelStatus } from '../core/model.ts';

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
  subscribe(layout, pointer, guide, model) {
    ipcRenderer.on('island:guide', (_, state) => {
      if (state === 'visible' || state === 'paused' || state === 'closed') guide(state);
    });
    ipcRenderer.on('island:layout', (_, value) => layout(value));
    ipcRenderer.on('island:pointer', (_, value) => pointer(value));
    ipcRenderer.on('island:model-status', (_, ...args) => {
      const result = modelStatus.safeParse(args[0]);
      if (args.length === 1 && result.success) model(result.data);
    });
  },
  release() { ipcRenderer.send('island:release'); },
  hit(value) { ipcRenderer.send('island:hit', value); },
};
contextBridge.exposeInMainWorld('island', bridge);
