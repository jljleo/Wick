import assert from 'node:assert/strict';
import { isolated, control } from './controlled-electron.mjs';

const packaged = process.argv.includes('--packaged');
const owned = await isolated();
let app;
try {
  app = await owned.launch(packaged);
  await app.firstWindow();
  const version = await control(app);
  const result = await app.evaluate(async ({ app }) => {
    const { createVoiceEngine } = await globalThis.fixture.load('voice-engine');
    const engine = createVoiceEngine(150);
    const base = process.getBuiltinModule('node:path').join(process.resourcesPath, 'native');
    const exited = pid => {
      try { process.kill(pid, 0); return false; }
      catch (error) { return error.code === 'ESRCH'; }
    };
    const synth = (value, signal = new AbortController().signal) => engine.synthesize(value, signal);
    const wait = async test => {
      for (let i = 0; i < 200 && !test(); i++) await new Promise(r => setTimeout(r, 20));
      if (!test()) throw new Error('idle resource');
    };
    try {
      const untouched = engine.pid() === undefined;
      const first = await synth('今天有两个选择，预算不能超过五千元。');
      const worker = engine.pid();
      const second = await synth('第一项是 MacBook，价格为 4999 元。');
      const reused = worker === engine.pid();
      const valid = [first, second].every(value => value.rate === 44100 &&
        value.samples.length > 44100 && value.samples.some(s => Math.abs(s) > 0.05) && value.samples.every(Number.isFinite));
      const stop = new AbortController();
      const late = synth('这段音频应当丢弃。'.repeat(7), stop.signal);
      stop.abort();
      const cancelled = (await Promise.allSettled([late]))[0].status === 'rejected';
      await synth('接着说。');
      const restarted = engine.pid() !== worker;
      const last = engine.pid();
      await wait(() => !engine.pid() && exited(worker) && exited(last));
      return { untouched, separate: !!worker && worker !== process.pid, reused, valid, cancelled, restarted,
        idleReleased: !engine.pid(), insideBundle: app.isPackaged && engine.folder === base,
        frames: [first.samples.length, second.samples.length], sampleRate: first.rate };
    } finally { engine.close(); }
  });
  for (const [key, value] of Object.entries(result)) if (typeof value === 'boolean') {
    assert.equal(value, key === 'insideBundle' ? packaged : true, key);
  }
  await owned.verify();
  console.log(JSON.stringify({ ok: true, version, ...result, outbound: owned.escaped() }));
} finally {
  await app?.close();
  await owned.cleanup();
}
