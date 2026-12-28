import { existsSync, writeFileSync } from 'node:fs';
import { message } from '../core/home.ts';

const prefix = 'wick-v2-failure:';

function runFromId(id: unknown) {
  if (typeof id !== 'string' || !id.startsWith(prefix)) return;
  const result = message.shape.runId.safeParse(id.slice(prefix.length));
  if (result.success) return result.data;
}

export function failureNotices(
  Notification: typeof Electron.Notification | undefined,
  reveal: (runId: string) => void,
  marker?: string,
) {
  const live = new Map<string, Electron.Notification>();
  let closed = false;
  let posted = 0;

  // Electron needs strong references for clicks, but close events are not guaranteed.
  async function syncHistory(service: typeof Electron.Notification, restore: boolean, launched?: string) {
    const older = [...live].slice(0, -32);
    try {
      const history = await service.getHistory();
      if (closed) return;
      const delivered = new Set<string>();
      for (const notice of history) {
        const id = runFromId(notice.id);
        if (!id || id === launched || (!restore && !live.has(id))) continue;
        delivered.add(id);
        track(notice, id);
      }
      for (const [id, notice] of older) {
        if (!delivered.has(id) && live.get(id) === notice) live.delete(id);
      }
    } catch {}
  }

  function track(notice: Electron.Notification, runId: string) {
    const original = live.get(runId);
    if (original === notice) return;
    if (!original) live.set(runId, notice);
    const release = () => live.get(runId) === (original ?? notice) && live.delete(runId);
    notice.once('close', release);
    notice.once('failed', release);
    notice.once('click', () => { if (release()) reveal(runId); });
  }

  return {
    show(runId: string) {
      if (closed || live.has(runId)) return;
      try {
        if (!Notification?.isSupported()) return;
        const notice = new Notification({
          id: prefix + runId, title: 'Wick', body: '回答失败，点按查看详情。', silent: true,
        });
        track(notice, runId);
        if (marker && !existsSync(marker)) notice.once('show', () => {
          try { writeFileSync(marker, '', { flag: 'wx', mode: 0o600 }); }
          catch {}
        });
        notice.show();
        if (++posted % 64 === 0 && live.size > 32) void syncHistory(Notification, false);
      } catch { live.delete(runId); }
    },
    async restore(launchId?: unknown) {
      if (closed || !marker) return;
      const launched = runFromId(launchId);
      if (launched) reveal(launched);
      // Initializing Electron's macOS notification presenter can prompt for permission.
      if (!existsSync(marker)) return;
      try {
        if (!Notification?.isSupported()) return;
        await syncHistory(Notification, true, launched);
      } catch {}
    },
    close() { closed = true; live.clear(); },
  };
}
