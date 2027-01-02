import { app } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { synthesis, synthesized, type Pcm } from '../core/voice.ts';

export function createVoiceEngine(idleMs = 600_000) {
  const folder = join(app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '..'), 'native');
  let running: ReturnType<typeof start> | undefined;
  let idle: NodeJS.Timeout | undefined;
  let pending: { id: string; done(audio?: Pcm): void } | undefined;

  function close() {
    clearTimeout(idle);
    const child = running;
    running = undefined;
    pending?.done();
    child?.kill('SIGKILL');
  }

  function start() {
    const child = spawn(join(folder, 'wick-voice'), [], {
      stdio: ['pipe', 'pipe', 'ignore'], env: { PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8' },
    });
    const fail = () => { if (running === child) close(); };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.stdout.on('error', fail);
    child.once('exit', fail);
    let frames = 0;
    child.stdout.on('readable', () => {
      if (child !== running) return;
      if (!pending) return close();
      // One response per request: ASCII UUID, little-endian UInt32 frame count, then mono Float32.
      if (!frames) {
        const header: Buffer | null = child.stdout.read(40);
        if (!header) return;
        if (header.length !== 40 || header.toString('utf8', 0, 36) !== pending.id) return close();
        frames = header.readUInt32LE(36);
        if (!frames || frames > 44100 * 120) return close();
      }
      const data: Buffer | null = child.stdout.read(frames * 4);
      if (!data) return;
      if (data.length !== frames * 4 || child.stdout.readableLength) return close();
      frames = 0;
      const samples = new Float32Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.length));
      let audible = false;
      for (let i = 0; i < samples.length; i++) {
        const sample = samples[i]!;
        if (!Number.isFinite(sample)) return close();
        if (Math.abs(sample) > 0.0001) audible = true;
      }
      if (!audible) return close();
      const reply = synthesized.safeParse({ id: pending.id, audio: { rate: 44100, samples } });
      if (!reply.success || !reply.data.audio) return close();
      pending.done(reply.data.audio);
      idle = setTimeout(close, idleMs);
      idle.unref();
    });
    return child;
  }

  async function synthesize(text: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (pending) throw new Error('busy');
    const request = synthesis.parse({ id: randomUUID(), text: text.replace(/[\[\]\p{Cc}]/gu, ' ').trim() });
    clearTimeout(idle);
    running ??= start();
    const gate = Promise.withResolvers<Pcm>();
    const timeout = setTimeout(close, 30_000);
    pending = { id: request.id, done(audio) {
      pending = undefined;
      clearTimeout(timeout);
      signal.removeEventListener('abort', close);
      if (audio) gate.resolve(audio);
      else gate.reject(new Error('unavailable'));
    } };
    signal.addEventListener('abort', close, { once: true });
    try { running.stdin.write(JSON.stringify(request) + '\n'); }
    catch { close(); }
    return gate.promise;
  }
  return { synthesize, close, folder, pid: () => running?.pid };
}
