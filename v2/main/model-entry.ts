import { lstatSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { modelStatus, type ModelStatus } from '../core/model.ts';

export function smokeProfile(temp: string, id?: string) {
  if (id === undefined) return mkdtempSync(join(temp, 'wick-v2-smoke-'));
  if (!/^[a-f0-9]{32}$/.test(id)) throw new Error('无效的测试资料编号');
  const dir = join(temp, 'wick-v2-smoke-' + id);
  const marker = join(dir, '.isolated');
  const info = lstatSync(dir);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || (info.mode & 0o077) ||
      !lstatSync(marker).isFile() || readFileSync(marker, 'utf8') !== id) throw new Error('需要隔离测试资料');
  return dir;
}

export function modelEntry(owner: Electron.WebContents,
  settings: { open(): Promise<boolean>; status(): Promise<ModelStatus> }) {
  function trusted(event: Electron.IpcMainInvokeEvent, args: unknown[]) {
    return !args.length && event.sender === owner && !!event.senderFrame &&
      event.senderFrame === owner.mainFrame;
  }
  return {
    async open(event: Electron.IpcMainInvokeEvent, ...args: unknown[]) {
      return trusted(event, args) && await settings.open();
    },
    async status(event: Electron.IpcMainInvokeEvent, ...args: unknown[]): Promise<ModelStatus> {
      if (!trusted(event, args)) return 'setup';
      const status = modelStatus.safeParse(await settings.status());
      return status.success ? status.data : 'unavailable';
    },
  };
}

export function finishOnQuit(
  drain: () => Promise<{ storageFailure: boolean }>, warn: () => Promise<void>, quit: () => void,
) {
  let phase: 'open' | 'draining' | 'done' = 'open';
  return async (event: { preventDefault(): void }) => {
    if (phase === 'done') return;
    event.preventDefault();
    if (phase === 'draining') return;
    phase = 'draining';
    const result = await drain().catch(() => ({ storageFailure: true }));
    if (result.storageFailure) await warn();
    phase = 'done';
    quit();
  };
}
