import { isDeepStrictEqual } from 'node:util';
import { activeDictation, type DictationState } from '../core/dictation.ts';
import { escapeTarget, homeError, homeRequest, type HomeRequest, type HomeResult } from '../core/home.ts';
import type { HomeHost } from './home-host.ts';
import type { Speech } from './speech.ts';

type Send = Extract<HomeRequest, { type: 'send' | 'resend' }>;

function failedText(home: HomeHost, id: string) {
  const last = home.history(undefined, 1).items.at(-1);
  if (last?.id !== id || last.role !== 'user' || last.status !== 'failed') throw new Error('stale');
  return last.text;
}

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
  dictation?: { state(): DictationState | null; cancel(id: string): void; surface(locked: boolean): void },
) {
  const pending = new Map<string, { home: HomeHost; command: Send; result: Promise<HomeResult> }>();

  function trusted(event: Electron.IpcMainInvokeEvent) {
    if (typeof owner.isDestroyed === 'function' && owner.isDestroyed()) return false;
    return event.sender === owner && !!event.senderFrame && event.senderFrame === owner.mainFrame;
  }

  function send(event: Electron.IpcMainInvokeEvent, home: HomeHost, command: Send): HomeResult | Promise<HomeResult> {
    const { operationId } = command;
    const active = pending.get(operationId);
    if (active) {
      if (active.home !== home) return { kind: 'error', error: 'stale' };
      if (!isDeepStrictEqual(active.command, command)) return { kind: 'error', error: 'invalid' };
      return active.result;
    }
    const text = command.type === 'send' ? command.text : failedText(home, command.id);
    const saved = home.received(operationId, text);
    if (saved) return { kind: 'saved', id: saved };

    const token = command.type === 'send' ? home.beginCapture() : undefined;
    const submit = (): HomeResult => ({
      kind: 'saved', id: home.submit({ operationId, text }, command.type === 'send' ? 'text' : 'resend', token),
    });
    const failed = (error: unknown) => {
      if (token !== undefined) home.discardCapture(token);
      return toError(error, command.type);
    };
    try {
      const loading = prepareModel?.();
      if (!loading) return submit();
      const result = loading.then(() => {
        if (!trusted(event)) throw new Error('invalid');
        if (!granted(true)) throw new Error('permission');
        const current = getHome();
        if (current !== home) throw new Error(current ? 'stale' : 'storage');
        if (command.type === 'resend') failedText(home, command.id);
        return submit();
      }).catch(failed).finally(() => pending.delete(operationId));
      pending.set(operationId, { home, command, result });
      return result;
    } catch (error) { return failed(error); }
  }

  return (event: Electron.IpcMainInvokeEvent, ...args: unknown[]): HomeResult | Promise<HomeResult> => {
    const invalid = { kind: 'error', error: 'invalid' } as const;
    if (!trusted(event) || args.length !== 1) return invalid;
    const request = homeRequest.safeParse(args[0]);
    if (!request.success) return invalid;
    const command = request.data;
    if (command.type === 'escape') {
      const input = dictation?.state();
      const home = getHome();
      const current = escapeTarget({ dictation: input, speech: speech.state(), running: home?.running ?? null });
      if (!current) return { kind: 'idle' };
      const seen = command.observed;
      if (seen && seen.kind === current.kind && seen.id !== current.id) return { kind: 'error', error: 'stale' };
      try {
        if (current.kind === 'dictation') dictation?.cancel(current.id);
        else if (current.kind === 'playback') speech.stop(current.id);
        else {
          if (!granted(true)) return { kind: 'error', error: 'permission' };
          if (!home) return { kind: 'error', error: 'stale' };
          home.stop(current.id);
        }
        return { kind: 'ok' };
      } catch (error) { return toError(error, 'stop'); }
    }
    if (command.type === 'cancel-dictation') {
      if (!dictation || activeDictation(dictation.state())?.id !== command.id) return { kind: 'error', error: 'stale' };
      dictation.cancel(command.id);
      return { kind: 'ok' };
    }
    if (command.type === 'surface') {
      if (command.mode !== 'locked' && !granted(command.mode === 'hover' || command.mode === 'pinned')) {
        return { kind: 'error', error: 'permission' };
      }
      speech.surface(command.mode);
      dictation?.surface(command.mode === 'locked');
      return { kind: 'ok' };
    }
    const freshGate = command.type === 'send' || command.type === 'resend' || command.type === 'copy' ||
      command.type === 'read-aloud' || command.type === 'stop';
    if (!granted(freshGate)) return { kind: 'error', error: 'permission' };
    const home = getHome();
    if (!home) return { kind: 'error', error: 'storage' };
    try {
      switch (command.type) {
        case 'read': return { kind: 'view', state: { ...home.state(), speech: speech.state(), dictation: dictation?.state() ?? null }, page: home.history(command.before) };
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
        case 'send':
        case 'resend': return send(event, home, command);
        case 'stop': home.stop(command.runId); return { kind: 'ok' };
      }
    } catch (error) {
      return toError(error, command.type);
    }
  };
}
