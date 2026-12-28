import assert from 'node:assert/strict';
import { arch, cpus, release } from 'node:os';
import { voiceFixture } from './voice-fixture.mjs';

const packaged = process.argv.includes('--packaged');
const rows = [];
const answer = '预算不能超过五千元。';
const n = process.argv.includes('--pairs') ? 5 : 1;
for (let pair = 1; pair <= n; pair++) {
  const f = await voiceFixture(packaged);
  try {
    await f.launch();
    for (const attempt of ['first', 'warm']) {
      const from = (await f.events()).length;
      await f.send('预算是多少？', answer);
      await f.wait('ended', from);
      const events = (await f.events()).slice(from);
      const one = name => {
        const matches = events.filter(e => e.type === name);
        assert.equal(matches.length, 1, name + ': ' + JSON.stringify(events));
        return matches[0];
      };
      const published = one('published');
      const drawn = await f.page.evaluate(() => globalThis.drawn.at(-1));
      assert.equal(drawn.text, answer);
      const reading = one('presented');
      for (const item of [drawn, reading, one('play'), one('started'), one('ended')]) {
        assert.equal(item.answerId, published.answerId);
        if (item !== drawn) assert.equal(item.id, reading.id);
      }
      assert.ok(one('play').audible);
      const start = one('submit').time;
      const row = { pair, attempt, wire: one('wire').time - start, response: one('response').time - start,
        published: published.time - start, fullText: drawn.time - start, presented: reading.time - start,
        pcm: one('play').time - start, output: one('started').time - start, ended: one('ended').time - start };
      const values = Object.values(row).slice(2);
      assert.ok(values.every((ms, i) => ms >= (values[i - 1] ?? 0)));
      assert.ok(row.ended - row.output > 300);
      rows.push(row);
      console.error(JSON.stringify(row));
    }
    assert.equal(await f.count(), 2);
    await f.verify();
  } catch (e) {
    await f.events().then(events => console.error(JSON.stringify(events))).catch(() => {});
    throw e;
  } finally { await f.cleanup(); }
}
function distribution(items) {
  const sorted = items.sort((a,b) => a - b);
  return { min: sorted[0], median: sorted[Math.floor(sorted.length / 2)], max: sorted.at(-1) };
}
function summarize(attempt) {
  const samples = rows.filter(row => row.attempt === attempt);
  const elapsed = (end, from) => distribution(samples.map(row => row[end] - row[from]));
  return { publicationToReceipt: elapsed('presented','published'), receiptToPcm: elapsed('pcm','presented'),
    publicationToOutput: elapsed('output','published'), pcmToOutput: elapsed('output','pcm') };
}
console.log(JSON.stringify({ ok: true, unit: 'ms', origin: 'main received submission', packaged, pairs: n,
  cpu: cpus()[0].model, arch: arch(), darwin: release(), rows, first: summarize('first'), warm: summarize('warm') }, null, 2));
