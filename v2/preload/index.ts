import { contextBridge, ipcRenderer } from 'electron';
import type { IslandBridge } from '../core/island.ts';

const bridge: IslandBridge = {
  subscribe(layout, pointer) {
    ipcRenderer.on('island:layout', (_, value) => layout(value));
    ipcRenderer.on('island:pointer', (_, value) => pointer(value));
  },
  release() { ipcRenderer.send('island:release'); },
  hit(value) { ipcRenderer.send('island:hit', value); },
};
contextBridge.exposeInMainWorld('island', bridge);
