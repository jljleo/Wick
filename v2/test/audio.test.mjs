import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

test('main binds each audio segment to its answer, playback, index and host frame', async () => {
  const { createOutput } = await import('../main/audio.ts');
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  const log = [];
  const output = createOutput(owner, cmd => log.push(cmd.type));
  const ref = { id: randomUUID(), answerId: randomUUID(), part: 2 };
  const audio = { rate: 44100, samples: new Float32Array([1,0,0]) };
  const stop = new AbortController();
  const task = output.play(ref, audio, stop.signal, () => log.push('started'));
  const started = { ...ref, event: 'started' };
  for (const raw of [{ ...started, answerId: randomUUID() }, { ...started, id: randomUUID() },
    { ...started, part: 1 }, { ...started, data: audio }, { ...ref, event: 'ended' }]) output.receipt(event, raw);
  output.receipt({ ...event, senderFrame: {} }, started);
  output.receipt({ ...event, sender: {} }, started);
  output.receipt(event, started, 1);
  assert.deepEqual(log, ['play']);
  output.receipt(event, started);
  output.receipt(event, started);
  assert.deepEqual(log, ['play','started']);
  output.receipt(event, { ...ref, event: 'ended' });
  await task;
  const other = output.play({ ...ref, part: 3 }, audio, stop.signal, () => log.push('started'));
  stop.abort();
  await assert.rejects(other);
  output.receipt(event, started);
  assert.deepEqual(log, ['play','started','play','stop']);
});
