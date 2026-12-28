import { feedback, type Pcm, type Segment, type Sound } from '../core/voice.ts';

export function createOutput(owner: Electron.WebContents, send: (command: Sound) => void) {
  let active: { ref: Segment; started: boolean; start(): void; finish(ok: boolean): void } | undefined;

  async function play(ref: Segment, audio: Pcm, signal: AbortSignal, started: () => void) {
    signal.throwIfAborted();
    if (active) throw new Error('busy');
    const result = Promise.withResolvers<void>();
    const abort = () => finish(false);
    const timer = setTimeout(abort, audio.samples.length * 1000 / audio.rate + 5000);
    function finish(ok: boolean) {
      if (active?.ref !== ref) return;
      active = undefined;
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
      if (ok) result.resolve();
      else {
        try { send({ ...ref, type: 'stop' }); } catch { /* The window closed. */ }
        result.reject(new Error('unavailable'));
      }
    }
    active = { ref, started: false, start: started, finish };
    signal.addEventListener('abort', abort, { once: true });
    try { send({ ...ref, type: 'play', audio }); }
    catch { abort(); }
    return result.promise;
  }

  function receipt(event: Electron.IpcMainEvent, ...args: unknown[]) {
    if (!active || args.length !== 1 || event.sender !== owner || !event.senderFrame || event.senderFrame !== owner.mainFrame) return;
    const result = feedback.safeParse(args[0]);
    if (!result.success) return;
    const { id, answerId, part } = active.ref;
    const ack = result.data;
    if (ack.id !== id || ack.answerId !== answerId || ack.part !== part) return;
    if (ack.event === 'failed') active.finish(false);
    else if (ack.event === 'ended' && active.started) active.finish(true);
    else if (ack.event === 'started' && !active.started) {
      active.started = true;
      active.start();
    }
  }
  return { play, receipt };
}
