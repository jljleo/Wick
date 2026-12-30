import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { expect } from 'playwright/test';
import { withSwiftModuleMap } from '../../scripts/swift-module-map.mjs';
import { voiceFixture } from './voice-fixture.mjs';

const out = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'work/verify-evidence/clip-' + Date.now());
await mkdir(out, { recursive: true });
const root = await mkdtemp(join(tmpdir(), 'wick-clip-'));
const exporter = join(root, 'export');
const f = await voiceFixture(true);
const rate = 44100;
const samplesAt = ms => Math.round(ms * rate / 1000);
const sample = process.argv.includes('--warning') ? {
  question: '链接后有什么提醒？', answer: '先确认信息来源。见 https://example.invalid/a,**不要** 付款 128 元。',
  caption: '见 链接请看文字,不要 付款 128 元。',
} : {
  question: '五千元预算，优先看什么？', answer: '预算不能超过五千元。建议先看内存，再看续航。',
  caption: '建议先看内存，再看续航。',
};

function track(parts, times, duration) {
  const bytes = samplesAt(duration) * 2;
  const result = Buffer.alloc(bytes + 44);
  result.write('RIFF', 0);
  result.writeUInt32LE(bytes + 36, 4);
  result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(rate, 24);
  result.writeUInt32LE(rate * 2, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write('data', 36);
  result.writeUInt32LE(bytes, 40);
  for (const [i, part] of parts.entries()) {
    const packed = Buffer.from(part.data, 'base64');
    const start = samplesAt(times[i]);
    assert.equal(part.part, i);
    let peak = 0;
    for (let j = 0; j < packed.length; j += 4) {
      const s = packed.readFloatLE(j);
      peak = Math.max(peak, Math.abs(s));
      result.writeInt16LE(Math.round(Math.min(1, Math.max(-1, s)) * 32767), 44 + (start + j / 4) * 2);
    }
    assert.ok(peak > 0.05);
  }
  return result;
}

let capturing = false;
let frames;
try {
  withSwiftModuleMap(flags => execFileSync(process.env.SWIFTC || 'swiftc', [...flags, '-parse-as-library',
    'v2/scripts/voice-clip.swift', '-o', exporter], { stdio: 'inherit' }));
  await f.launch();
  const panel = await f.driver.openConversation();
  const toggle = panel.getByRole('switch', { name: '回答字幕' });
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await panel.close();
  await f.driver.expand();
  await f.field().fill(sample.question);
  await f.app.evaluate((_, text) => {
    const service = globalThis.fixture;
    service.text = text;
    service.hold = 'inference';
    service.captureNext = true;
  }, sample.answer);
  const clip = await f.page.evaluate(() => ({ x: 0, y: 0, width: innerWidth, height: Math.min(innerHeight, 540) }));
  capturing = true;
  const base = Date.now();
  let n = 0;
  frames = (async () => {
    while (capturing && Date.now() - base < 20000) {
      const time = Date.now();
      const image = await f.page.screenshot({ omitBackground: true, clip });
      const ms = n++ === 0 ? 0 : Math.round((time + Date.now()) / 2) - base;
      await writeFile(join(root, String(ms).padStart(6, '0') + '.png'), image);
      await delay(Math.max(0, time + 90 - Date.now()));
    }
  })();
  await delay(650);
  await f.field().press('Enter');
  await f.wait('wire');
  await delay(650);
  await f.release();
  await f.wait('started');
  await delay(780);
  await expect(f.driver.island).toHaveAttribute('data-mode', 'hover');
  await f.driver.away();
  await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
  await expect(f.page.locator('.subtitle')).toHaveText(sample.caption);
  await expect.poll(async () => (await f.events()).filter(e => e.type === 'ended').length).toBe(2);
  await f.driver.expand();
  await delay(900);
  capturing = false;
  await frames;
  const duration = Date.now() - base;
  assert.ok(duration < 20000 && n > 30);
  const events = (await f.events()).filter(e => e.time >= base).map(e => ({ ...e, time: e.time - base }));
  const times = events.filter(e => e.type === 'started').map(e => e.time);
  assert.equal(times.length, 2);
  const parts = await f.app.evaluate((_, text) => {
    const f = globalThis.fixture;
    if (f.text !== text || !f.capture || f.count('inference') !== 1) throw new Error('unexpected test data');
    return f.pcm.map(({ part, samples }) => ({
      part, data: Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).toString('base64'),
    }));
  }, sample.answer);
  assert.equal(parts.length, 2);
  await f.verify();
  await writeFile(join(root, 'answer.wav'), track(parts, times, duration));
  execFileSync(exporter, [root, join(out, 'home-voice.mp4')], { stdio: 'inherit', timeout: 60000 });
  const result = { version: f.version, input: 'isolated window and staged PCM', frames: n, duration, events };
  await writeFile(join(out, 'clip.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ ok: true, duration, frames: n, outputMs: times }));
} finally {
  capturing = false;
  await frames?.catch(() => {});
  await f.cleanup();
  await rm(root, { recursive: true, force: true });
}
