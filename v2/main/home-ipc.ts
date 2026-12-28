import { homeError, homeRequest, type HomeResult } from '../core/home.ts';
import type { HomeHost } from './home-host.ts';
import type { Speech } from './speech.ts';

function toError(error: unknown, type: string): HomeResult {
  const code = homeError.safeParse(error instanceof Error ? error.message : '');
  return { kind: 'error', error: code.success ? code.data : type === 'read' ? 'history' : 'storage' };
}

export function homeIpc(
  owner: Electron.WebContents,
  getHome: () => HomeHost | undefined,
  granted: (fresh?: boolean) => boolean,
  copy: (text: string) => void,
  speech: Speech,
  prepareModel?: () => Promise<void> | undefined,
) {
  function trusted(event: Electron.IpcMainInvokeEvent) {
    if (typeof owner.isDestroyed === 'function' && owner.isDestroyed()) return false;
    return event.sender === owner && !!event.senderFrame && event.senderFrame === owner.mainFrame;
  }

  return (event: Electron.IpcMainInvokeEvent, ...args: unknown[]): HomeResult | Promise<HomeResult> => {
    const invalid = { kind: 'error', error: 'invalid' } as const;
    if (!trusted(event) || args.length !== 1) return invalid;
    const request = homeRequest.safeParse(args[0]);
    if (!request.success) return invalid;
    const command = request.data;
    if (command.type === 'surface') {
      if (command.mode !== 'locked' && !granted(command.mode === 'hover' || command.mode === 'pinned')) {
        return { kind: 'error', error: 'permission' };
      }
      speech.surface(command.mode);
      return { kind: 'ok' };
    }
    const freshGate = command.type === 'send' || command.type === 'copy' || command.type === 'read-aloud' || command.type === 'stop';
    if (!granted(freshGate)) return { kind: 'error', error: 'permission' };
    const home = getHome();
    if (!home) return { kind: 'error', error: 'storage' };
    try {
      switch (command.type) {
        case 'read': return { kind: 'view', state: { ...home.state(), speech: speech.state() }, page: home.history(command.before) };
        case 'presented': speech.presented(command.answerId, command.id); return { kind: 'ok' };
        case 'silence': speech.stop(command.id); return { kind: 'ok' };
        case 'read-aloud': {
          const text = home.answer(command.answerId);
          if (!text) return { kind: 'error', error: 'stale' };
          speech.read(command.answerId, text);
          return { kind: 'ok' };
        }
        case 'copy': {
          const text = home.original(command.id);
          if (!text) return { kind: 'error', error: 'stale' };
          copy(text);
          return { kind: 'ok' };
        }
        case 'send': {
          const loading = prepareModel?.();
          if (!loading) return { kind: 'saved', id: home.submit({ operationId: command.operationId, text: command.text }) };
          return loading.catch(() => undefined).then((): HomeResult => {
            if (!trusted(event)) return invalid;
            if (!granted(true)) return { kind: 'error', error: 'permission' };
            const current = getHome();
            if (!current) return { kind: 'error', error: 'storage' };
            try { return { kind: 'saved', id: current.submit({ operationId: command.operationId, text: command.text }) }; }
            catch (error) { return toError(error, 'send'); }
          });
        }
        case 'stop': home.stop(command.runId); return { kind: 'ok' };
      }
    } catch (error) {
      return toError(error, command.type);
    }
  };
}
