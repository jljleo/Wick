import { contextBridge, ipcRenderer } from 'electron';

export type DragInfo = { name: string; id: 'accessibility' | 'screen'; png: Uint8Array<ArrayBuffer> };
const guide = {
  receive(callback: (info: DragInfo) => void) {
    ipcRenderer.once('guide:app', (_, value) => callback(value));
  },
  drag() { ipcRenderer.send('guide:action', 'drag'); },
  reveal() { ipcRenderer.send('guide:action', 'reveal'); },
  close() { ipcRenderer.send('guide:action', 'close'); },
};
export type GuideBridge = typeof guide;
contextBridge.exposeInMainWorld('guide', guide);
