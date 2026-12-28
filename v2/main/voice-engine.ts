import { app, utilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { synthesized, type Pcm } from '../core/voice.ts';

export function createVoiceEngine(idleMs = 600_000) {
  const project = resolve(import.meta.dirname, '../../..');
  const folder = app.isPackaged ? join(process.resourcesPath, 'voice') : join(project, 'work/wick-v2-assets');
  const modules = join(app.isPackaged ? folder : project, 'node_modules');
  let running: Electron.UtilityProcess | undefined;
  let idle: NodeJS.Timeout | undefined;
  let pending: { id: string; done(audio?: Pcm): void } | undefined;

  function close() {
    clearTimeout(idle);
    const child = running;
    running = undefined;
    pending?.done();
    child?.kill();
  }

  function start() {
    if (!existsSync(join(folder, 'model/model.onnx'))) throw new Error('unavailable');
    const child = utilityProcess.fork(join(import.meta.dirname, 'voice-worker.mjs'), [folder, modules], {
      serviceName: 'Wick Voice', stdio: 'ignore', cwd: folder, env: { PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8' },
    });
    child.once('exit', () => {
      if (child !== running) return;
      clearTimeout(idle);
      running = undefined;
      pending?.done();
    });
    child.on('message', (data: unknown) => {
      if (child !== running) return;
      const reply = synthesized.safeParse(data);
      if (!reply.success || !reply.data.audio || reply.data.id !== pending?.id) { close(); return; }
      pending.done(reply.data.audio);
      idle = setTimeout(close, idleMs);
      idle.unref();
    });
    return child;
  }

  async function synthesize(text: string, signal: AbortSignal) {
    signal.throwIfAborted();
    if (pending) throw new Error('busy');
    clearTimeout(idle);
    running ??= start();
    const child = running;
    const id = randomUUID();
    const gate = Promise.withResolvers<Pcm>();
    const timeout = setTimeout(close, 30_000);
    pending = { id, done(audio) {
      pending = undefined;
      clearTimeout(timeout);
      signal.removeEventListener('abort', close);
      if (audio) gate.resolve(audio);
      else gate.reject(new Error('unavailable'));
    } };
    signal.addEventListener('abort', close, { once: true });
    try { child.postMessage({ id, text }); }
    catch { close(); }
    return gate.promise;
  }
  return { synthesize, close, folder, pid: () => running?.pid };
}
