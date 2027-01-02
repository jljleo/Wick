import assert from 'node:assert/strict';
import test from 'node:test';
import { HELPER_PROTOCOL_VERSION, helperRequestSchema } from '../../src/electron/macos-helper-contract.ts';
import { captureScreen } from '../main/voice-window.ts';

// Synthetic 64 × 32 grayscale JPEG.
const jpeg = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAAgAEABAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAj/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AJ/AAAAAAAAAAH//2Q==';
const bounds = { x: -1440, y: 120, width: 1440, height: 720 };
const display = () => ({ ...bounds });
const frame = {
  appName: 'Desktop', bundleId: null, windowTitle: null, windowId: null,
  mimeType: 'image/jpeg', dataBase64: jpeg, imageWidth: 64, imageHeight: 32,
  scaleFactor: 2, logicalBounds: bounds,
};

function desktop(...replies) {
  const calls = [];
  return {
    calls,
    getStatus: () => 'ready',
    async requestDesktop(request, schema) {
      calls.push(request);
      helperRequestSchema.parse(request);
      const reply = replies.shift();
      if (reply instanceof Error) throw reply;
      return schema.parse(await reply);
    },
  };
}

test('captures the cursor display in a single request without inspecting focus or selections', async () => {
  const helper = desktop(frame);
  const result = captureScreen(helper, () => true, display);
  assert.equal(helper.calls.length, 1);
  const [{ v, id, ...request }] = helper.calls;
  assert.equal(v, HELPER_PROTOCOL_VERSION);
  assert.deepEqual(request, {
    cmd: 'capture_screen', target: 'cursor_display', excludePid: process.pid, maxLongEdge: 1568, format: 'jpeg',
  });
  assert.equal(await result, jpeg);
});

test('a changed foreground application or window title does not invalidate a display frame', async () => {
  const helper = desktop({ ...frame, appName: 'Editor', bundleId: 'test.editor', windowTitle: 'Draft' });
  assert.equal(await captureScreen(helper, () => true, display), jpeg);
});

test('authorization must hold at request and delivery, and an unknown display never starts capture', async () => {
  for (const stop of [0, 1]) {
    const helper = desktop(frame);
    assert.equal(await captureScreen(helper, () => helper.calls.length < stop, display), undefined);
    assert.equal(helper.calls.length, stop);
  }
  for (const missing of [() => { throw new Error(); }, () => ({ ...bounds, width: 0 })]) {
    const helper = desktop(frame);
    assert.equal(await captureScreen(helper, () => true, missing), undefined);
    assert.equal(helper.calls.length, 0);
  }
});

test('locks logical bounds before requesting, and discards a frame from another display or layout', async () => {
  for (const change of [{ x: 0 }, { y: 0 }, { width: 1441 }, { height: 721 }]) {
    const pending = Promise.withResolvers();
    const helper = desktop(pending.promise);
    const current = display();
    const result = captureScreen(helper, () => true, () => {
      assert.equal(helper.calls.length, 0);
      return current;
    });
    assert.equal(helper.calls.length, 1);
    Object.assign(current, change);
    pending.resolve({ ...frame, logicalBounds: current });
    assert.equal(await result, undefined);
    assert.equal(helper.calls.length, 1);
  }
});

test('moving the pointer after capture does not invalidate the original display', async () => {
  const current = display();
  const helper = desktop(frame);
  const result = captureScreen(helper, () => true, () => current);
  current.x = 0;
  assert.equal(await result, jpeg);
});

test('permission errors, helper timeouts and malformed replies never trigger a fallback', async () => {
  for (const reply of [
    new Error('screen_recording_denied'), new Error('capture_display_missing'),
    { ...frame, unexpected: true }, new Error('macOS helper request timed out'),
  ]) {
    const helper = desktop(reply);
    assert.equal(await captureScreen(helper, () => true, display), undefined);
    assert.equal(helper.calls.length, 1);
  }
});

test('a stalled capture expires at two seconds and a late reply cannot trigger another capture', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const lookup = Promise.withResolvers();
  const helper = desktop(lookup.promise);
  const result = captureScreen(helper, () => true, display);
  t.mock.timers.tick(2_000);
  assert.equal(await Promise.race([result, new Promise(resolve => setImmediate(resolve, 'pending'))]), undefined);
  lookup.resolve(frame);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(helper.calls.length, 1);
});

test('rejects wrong format, invalid base64, truncated JPEG, excessive size and invalid dimensions', async () => {
  const oversized = jpeg.slice(0, 4) + 'A'.repeat(2 * 1024 * 1024) + jpeg.slice(4);
  for (const change of [
    { mimeType: 'image/png' }, { dataBase64: 'data:image/jpeg;base64,' + jpeg },
    { dataBase64: 'iVBORw0KGgo=' }, { dataBase64: jpeg.slice(0, -4) },
    { dataBase64: jpeg.slice(0, 8) + '!' + jpeg.slice(8) }, { dataBase64: oversized },
    { imageWidth: 1569 }, { imageHeight: 1569 }, { imageWidth: 0 },
    { imageHeight: 1.5 }, { logicalBounds: { ...frame.logicalBounds, width: 0 } },
  ]) {
    const helper = desktop({ ...frame, ...change });
    assert.equal(await captureScreen(helper, () => true, display), undefined);
  }
});

test('JPEG markers alone or dimensions that disagree with the JPEG header are insufficient', async () => {
  for (const change of [{ dataBase64: '/9j/2Q==' }, { imageWidth: 63 }, { imageHeight: 31 }]) {
    const helper = desktop({ ...frame, ...change });
    assert.equal(await captureScreen(helper, () => true, display), undefined);
  }
});

test('malformed native frames cannot log response excerpts, window titles or image bytes', async t => {
  const { logHelperFailure } = await import('../main/voice-window.ts');
  const output = [];
  for (const name of ['warn', 'error']) t.mock.method(console, name, (...args) => output.push(args));
  for (const level of ['warn', 'error']) {
    logHelperFailure({ level, message: 'broken private frame', details: { line: 'windowTitle Draft ' + jpeg } });
  }
  assert.equal(output.length, 2);
  const text = JSON.stringify(output);
  assert.doesNotMatch(text, /private|Draft|windowTitle/);
  assert.ok(!text.includes(jpeg));
});

test('a helper restart cannot queue a late desktop capture behind the handshake', async () => {
  const helper = desktop(frame);
  helper.getStatus = () => 'starting';
  assert.equal(await captureScreen(helper, () => true, display), undefined);
  assert.equal(helper.calls.length, 0);
});
