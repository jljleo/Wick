import { ipcRenderer } from 'electron';
import { sound, type Feedback, type Segment } from '../core/voice.ts';

export function installOutput() {
  let context: AudioContext | undefined;
  let idle: number | undefined;
  let active: { ref: Segment; source?: AudioBufferSourceNode; poll?: number } | undefined;

  function close() {
    window.clearTimeout(idle);
    idle = undefined;
    void context?.close().catch(() => {});
    context = undefined;
  }

  function report(ref: Segment, event: Feedback['event']) {
    ipcRenderer.send('voice:receipt', { ...ref, event });
  }

  function stop(scheduleIdle = true) {
    const item = active;
    if (!item) return;
    active = undefined;
    window.clearInterval(item.poll);
    if (item.source) {
      item.source.onended = null;
      try { item.source.stop(); } catch { /* It never started. */ }
      item.source.disconnect();
    }
    window.clearTimeout(idle);
    idle = scheduleIdle ? window.setTimeout(close, 60_000) : undefined;
  }

  ipcRenderer.on('voice:out', async (_, ...args: unknown[]) => {
    const parsed = sound.safeParse(args[0]);
    if (args.length !== 1 || !parsed.success) return;
    const command = parsed.data;
    const { id, answerId, part } = command;
    if (command.type === 'stop') {
      if (active?.ref.id === id && active.ref.answerId === answerId && active.ref.part === part) stop();
      return;
    }
    stop(false);
    window.clearTimeout(idle);
    idle = undefined;
    const ref = { id, answerId, part };
    active = { ref };
    try {
      const audio = context ??= new AudioContext({ latencyHint: 'interactive' });
      if (audio.state !== 'running') await audio.resume();
      if (active?.ref !== ref) return;
      const buffer = audio.createBuffer(1, command.audio.samples.length, command.audio.rate);
      buffer.getChannelData(0).set(command.audio.samples);
      const source = active.source = audio.createBufferSource();
      source.buffer = buffer;
      source.connect(audio.destination);
      const start = audio.currentTime;
      let playing = false;
      function progress() {
        if (!playing && active?.ref === ref && (audio.getOutputTimestamp().contextTime ?? 0) > start) {
          playing = true;
          window.clearInterval(active.poll);
          report(ref, 'started');
        }
      }
      source.onended = () => {
        if (active?.ref !== ref) return;
        progress();
        stop();
        report(ref, playing ? 'ended' : 'failed');
      };
      active.poll = window.setInterval(progress, 10);
      source.start(start);
    } catch {
      if (active?.ref !== ref) return;
      stop(false);
      close();
      report(ref, 'failed');
    }
  });
  window.addEventListener('pagehide', () => { stop(false); close(); });
}
