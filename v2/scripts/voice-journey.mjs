import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { expect } from 'playwright/test';
import { replayLast, stopCompact, voiceFixture } from './voice-fixture.mjs';
import { focusEditor } from './controlled-electron.mjs';
import { speechParts } from '../core/voice.ts';

const packaged = process.argv.includes('--packaged');
const out = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'work/verify-evidence/voice-' + Date.now());
await mkdir(out, { recursive: true });
const root = packaged ? await mkdtemp(join(tmpdir(), 'wick-detached-')) : null;
const copy = root && join(root, 'Wick V2.app');
const f = await voiceFixture(packaged, copy && join(copy, 'Contents/MacOS/Wick V2'));
const report = { detached: !!root, combinations: [], exits: [], checks: [] };
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const check = name => { console.error(name); report.checks.push(name); };
const mark = async () => (await f.events()).length;
const events = async from => (await f.events()).slice(from);
const noAudio = async from => assert.ok(!(await events(from)).some(e => e.type === 'play' || e.type === 'started'));
const patch = data => f.app.evaluate((_, data) => Object.assign(globalThis.fixture, data) && true, data);
const releaseAck = () => f.app.evaluate(() => globalThis.fixture.releaseAck());
const playback = async () => (await f.state())?.speech.playback;
const stopped = async () => expect.poll(playback, { timeout: 4000 }).toBeNull();
const shot = async name => {
  await f.page.waitForFunction(() => !document.getAnimations().length);
  await f.page.screenshot({ path: join(out, name + '.png'), omitBackground: true, scale: 'css' });
};
async function collapse() {
  await f.driver.away();
  await f.page.keyboard.press('Escape');
  await expect(f.page.locator('section')).toHaveAttribute('inert', '');
}
async function preferences(voice, captions) {
  await f.driver.expand();
  const panel = await f.driver.openConversation();
  for (const [name, value] of [['语音回答', voice], ['回答字幕', captions]]) {
    const toggle = panel.getByRole('switch', { name });
    if (await toggle.getAttribute('aria-checked') !== String(value)) await toggle.click();
    await expect(toggle).toHaveAttribute('aria-checked', String(value));
  }
  await panel.close();
  await f.driver.expand();
  assert.deepEqual((await f.state()).preferences, { voice, captions });
}
const visibleAnswer = text => expect(f.page.locator('[data-role="assistant"] .bubble').last()).toHaveText(text);
const stop = () => stopCompact(f.page, f.driver);
const pin = async () => {
  await f.driver.expand();
  await f.field().click();
  await f.driver.away();
  await expect(f.driver.island).toHaveAttribute('data-mode', 'pinned');
};
const hold = async (input, text) => {
  const from = await mark();
  await f.send(input, text, true);
  await f.wait('wire', from);
  return from;
};
async function run() {
  if (copy) {
    execFileSync('/bin/cp', ['-Rc', resolve(f.owned.exe, '../../..'), copy]);
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', copy]);
  }
  await f.launch();
  report.version = f.version;
  assert.deepEqual((await f.state()).preferences, { voice: true, captions: false });
  const long = '不能超过 4999 元，建议选 16 GB 内存。' +
    '比较型号时先核对屏幕尺寸，再确认重量和续航。'.repeat(5) + '最后还要保留退货凭证。';
  assert.ok(long.length > 120);
  const began = await mark();
  await f.send('列一下选购注意事项', long);
  await f.wait('presented', began);
  await visibleAnswer(long);
  const voicePid = () => f.app.evaluate(({ app }) => app.getAppMetrics().find(m => m.name === 'Wick Voice')?.pid);
  const before = Date.now();
  await f.field().fill('合成期间编辑');
  await expect(f.field()).toHaveValue('合成期间编辑');
  await f.field().fill('');
  report.editLatencyMs = Date.now() - before;
  const pid = await voicePid();
  assert.ok(pid && pid !== f.app.process().pid);
  const samples = [];
  while (samples.length < 50 && !(await events(began)).some(e => e.type === 'play')) {
    samples.push(execFileSync('/bin/ps', ['-p', String(pid), '-o', '%cpu=,rss='], { encoding: 'utf8' }).trim().split(/\s+/).map(Number));
    await delay(75);
  }
  assert.ok(samples.length > 0);
  report.profile = { samples, columns: ['process cpu percent', 'rss KiB'] };
  const first = await f.wait('started', began);
  const flow = await events(began);
  assert.ok(flow.find(e => e.type === 'presented').time <= flow.find(e => e.type === 'play').time);
  await shot('01-playing');
  assert.equal((await playback()).phase, 'playing');
  await stop();
  const killed = await f.wait('stop', began);
  assert.equal(killed.id, first.id);
  await visibleAnswer(long);
  const afterStop = await mark();
  await delay(150);
  await noAudio(afterStop);
  check('expanded text, editable during inference, compact stop');
  for (const captions of [true, false]) {
    await preferences(true, captions);
    await pin();
    await patch({ fault: { inference: 'incomplete' } });
    const start = await hold('朗读旧回答时新请求失败', '未完成');
    await replayLast(f.page);
    await collapse();
    await f.wait('started', start);
    await f.release();
    const failure = f.page.locator('[role="status"][data-marker="failed"]');
    await expect(failure).toHaveText(/^回答失败.+。$/, { timeout: 2600 });
    await expect(failure).toBeVisible();
    await expect(f.button('停止播报')).toBeVisible();
    if (captions) await expect(f.page.locator('#trigger .subtitle')).not.toHaveText('');
    await shot('01-failure-' + (captions ? 'caption' : 'voice'));
    await expect(f.page.locator('#trigger')).toContainText('旧回答');
    const areas = await Promise.all([f.driver.island.boundingBox(), failure.boundingBox(), f.button('停止播报').boundingBox()]);
    const [island, result, mute] = areas;
    assert.equal(result.y, island.y + island.height);
    assert.ok(mute.y + mute.height <= result.y);
    await stop();
    await expect(failure).toBeVisible();
    await expect(f.page.locator('#trigger')).not.toContainText('旧回答');
    await f.driver.expand();
    await patch({ fault: {} });
    check('failure remains visible during replay, captions=' + captions);
  }
  await pin();
  let from = await mark();
  await f.send('再补充一条', '不建议买八个吉的版本。不要漏掉后一句。');
  const previous = await f.wait('started', from);
  from = await hold('补充操作系统', '新的回答要看系统版本。');
  const aborted = await f.wait('stop', from);
  assert.equal(aborted.id, previous.id);
  await f.release();
  const next = await f.wait('started', from);
  assert.notEqual(next.id, previous.id);
  assert.equal((await events(from)).filter(e => e.type === 'play' && e.id === previous.id).length, 0);
  await stop();
  check('new input aborts old output, only the next answer starts');

  from = await hold('回到编辑器', '可以继续编辑。');
  await collapse();
  const other = await focusEditor(f.owned.dir);
  try {
    await expect.poll(other.cursor).toEqual([true,2]);
    await f.release();
    await f.wait('started', from);
    assert.deepEqual(await other.cursor(), [true,2]);
    await f.wait('ended', from);
    await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
    assert.deepEqual(await other.cursor(), [true,2]);
    assert.equal(f.app.windows().length, 1);
    await f.driver.expand();
    await visibleAnswer('可以继续编辑。');
    assert.deepEqual(await other.cursor(), [true,2]);
    check('default playback leaves the editor focused and island closed, hover preserves caret');
  } finally { await other.close(); }

  for (const voice of [false, true]) for (const captions of [false, true]) {
    await preferences(voice, captions);
    const text = '预算不能超过五千元。先看内存。';
    from = await hold('预算与重点', text);
    await collapse();
    if (captions) {
      await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
      await f.page.waitForFunction(() => !document.getAnimations().length);
      assert.equal(await f.page.evaluate(() => !!document.elementFromPoint(Math.round(innerWidth / 2) - 200, 36)?.closest('main')), false);
      await patch({ point: 'caption' });
      await delay(160);
      await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
    }
    const wasClosed = await mark();
    await f.release();
    await f.wait('published', from);
    if (voice) await f.wait('started', from);
    else if (captions) await expect.poll(async () => (await playback())?.phase).toBe('captions');
    else await expect(f.page.locator('#trigger')).toHaveText('已回答');
    if (captions) await expect(f.page.locator('#trigger .subtitle')).toHaveText('预算不能超过五千元。');
    else await expect(f.page.locator('#trigger .subtitle')).toHaveCount(0);
    await shot('02-closed-' + Number(voice) + Number(captions));
    if (captions) {
      await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
      assert.ok(await f.page.evaluate(() => !!document.elementFromPoint(Math.round(innerWidth / 2) - 200, 36)?.closest('#trigger')));
      assert.ok(!(await events(wasClosed)).some(e => e.type === 'hover' || e.type === 'pinned'));
      const layout = await f.page.locator('#trigger .subtitle').evaluate(node => {
        const main = node.closest('main');
        const top = parseFloat(getComputedStyle(main).getPropertyValue('--top'));
        return { spare: main.clientHeight - top - node.offsetHeight, clipped: node.scrollHeight > node.clientHeight };
      });
      assert.ok(layout.spare >= 12 && layout.spare <= 32 && !layout.clipped, JSON.stringify(layout));
    }
    if (captions && voice) await expect(f.page.locator('#trigger .subtitle')).toHaveText('先看内存。');
    if (!voice) await noAudio(from);
    assert.ok(!(await events(from)).some(e => e.type === 'presented'));
    if (voice && !captions) {
      const area = await f.button('停止播报').boundingBox();
      assert.ok(area);
      await patch({ point: { x: Math.round(area.x + area.width / 2), y: Math.round(area.y + area.height / 2) } });
      await delay(160);
      await expect(f.driver.island).toHaveAttribute('data-mode', 'idle');
      await stop();
      check('compact playback stop remains clickable without expanding');
    }
    await f.driver.expand();
    await visibleAnswer(text);
    if (voice) await stopped();
    else {
      await stopped();
      if (!captions) {
        const replay = await mark();
        await replayLast(f.page);
        await f.wait('started', replay);
        await stop();
      }
    }
    report.combinations.push({ voice, captions });
    check('collapsed voice=' + voice + ' captions=' + captions);
  }

  for (const [name, warning, caption] of [
    ['phrase', 'See https://example.org/a?bill=123,**NEVER pay** 128 yuan.', 'See 链接请看文字,NEVER pay 128 yuan.'],
    ['link-warning', '见 https://example.invalid/a,**不要** 付款 128 元。', '见 链接请看文字,不要 付款 128 元。'],
    ['idn', '见 https://例子.中国/download?token=ABC123，不要付款。', '见 链接请看文字，不要付款。'],
    ['english-warning', "See https://example.org/a,**Don't** pay 128 yuan.", "See 链接请看文字,Don't pay 128 yuan."],
    ['adjacent', '见 https://example.org/a,**不要**去www.example.org/pay?bill=123 付款 128 元。', '见 链接请看文字,不要去链接请看文字 付款 128 元。'],
    ['domain-warning', '见 https://example.org.切勿 付款 128 元。', '见 链接请看文字.切勿 付款 128 元。'],
    ['rate', '见 https://example.org/a,请不要付500元/年。', '见 链接请看文字,请不要付500元/年。'],
    ['sentence', 'See https://example.org/a.NEVER pay 128 yuan.', 'See 链接请看文字.NEVER pay 128 yuan.'],
    ['parameter', '见 https://example.org/download?token=prefix:TEST_ONLY_128，不要付款。', '见 链接请看文字，不要付款。'],
    ['list', '见 https://abc.org/a?scope=alpha,beta,gamma 继续操作。', '见 链接请看文字 继续操作。'],
    ['mixed', '见 https://example.org/a?bill=123,VIP用户不要 付款 128 元。', '见 链接请看文字,VIP用户不要 付款 128 元。'],
    ['opaque', '见 https://example.org/download?token=prefix._TEST_ONLY_128，不要付款。', '见 链接请看文字，不要付款。'],
  ]) {
    from = await hold('链接后有什么提醒', warning);
    await collapse();
    await f.release();
    const sounding = await f.wait('started', from);
    await shot('02-' + name);
    await expect(f.page.locator('#trigger .subtitle')).toHaveText(caption);
    assert.equal((await f.wait('ended', from)).id, sounding.id);
    assert.ok((await events(from)).some(e => e.type === 'play' && e.id === sounding.id && e.audible));
    await f.driver.expand();
    await visibleAnswer(warning);
    check(name + ' retains the warning in the closed caption and the original answer');
  }

  await pin();
  await patch({ holdAck: true });
  from = await mark();
  await f.send('仍然展开', '先有文字，再读给你听。');
  await f.wait('presented', from);
  await visibleAnswer('先有文字，再读给你听。');
  await delay(350);
  await noAudio(from);
  assert.equal((await playback()).phase, 'waiting');
  await expect(f.driver.island).toHaveAttribute('data-mode', 'pinned');
  await releaseAck();
  await f.wait('started', from);
  await stop();
  check('pinned, pointer away, delayed receipt');

  await patch({ holdAck: true });
  from = await mark();
  await f.send('改为收起', '收起后继续朗读。');
  await f.wait('presented', from);
  await collapse();
  await f.wait('started', from);
  await releaseAck();
  await f.driver.expand();
  await stop();
  assert.equal((await events(from)).filter(e => e.type === 'started').length, 1);
  check('collapse releases wait, stale receipt ignored');

  await pin();
  await patch({ holdAck: true });
  from = await mark();
  await f.send('回执超时', '超时不能再读。');
  await f.wait('presented', from);
  await stopped();
  await releaseAck();
  await delay(300);
  await noAudio(from);
  check('expired receipt cannot start');

  from = await mark();
  await f.send('撤权时停止', '撤权时没有读完的内容不会继续。');
  await f.wait('started', from);
  await f.driver.permission('denied');
  await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(f.driver.island).toHaveAttribute('data-locked', 'true');
  await f.wait('stop', from);
  await expect(f.page.locator('#thread')).toHaveCount(0);
  await f.driver.permission('granted');
  await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await f.driver.expand();
  await stopped();
  await visibleAnswer('撤权时没有读完的内容不会继续。');
  assert.equal((await events(from)).filter(e => e.type === 'started').length, 1);
  check('permission loss stops, regrant keeps history silent');

  await f.restart();
  await pin();
  from = await mark();
  await f.send('合成中取消', long);
  await f.wait('worker', from);
  assert.equal((await playback()).phase, 'synthesizing');
  await stop();
  await expect.poll(voicePid).toBeUndefined();
  await noAudio(from);
  await visibleAnswer(long);
  check('stop before PCM exits worker');

  for (const fault of ['missing', 'failLoad', 'failOutput']) {
    const count = await f.count();
    await patch({ [fault]: true });
    from = await mark();
    await f.send('语音故障', '故障期间仍要显示全文。');
    await f.wait('published', from);
    await expect(f.page.getByText('语音不可用，仍可阅读文字。')).toBeVisible({ timeout: 8000 });
    await visibleAnswer('故障期间仍要显示全文。');
    await expect(f.field()).toBeEnabled();
    assert.equal(await f.count(), count + 1);
    assert.equal((await events(from)).filter(e => e.type === 'started').length, 0);
    await shot('03-' + fault);
    await patch({ [fault]: false });
    check(fault + ' keeps successful message without retries');
  }

  for (const boundary of ['before-draw','waiting','playing']) {
    await pin();
    const text = '本次重启编号为 ' + (report.exits.length + 1) + '，请记住我叫小王。';
    from = await hold('我是小王', text);
    if (boundary === 'before-draw') await patch({ blockView: true });
    if (boundary === 'waiting') await patch({ holdAck: true });
    await f.release();
    const published = await f.wait('published', from);
    if (boundary === 'before-draw') {
      assert.equal(await f.page.locator('[data-message="' + published.answerId + '"]').count(), 0);
      await noAudio(from);
    } else if (boundary === 'waiting') {
      await f.wait('presented', from);
      assert.equal((await playback()).phase, 'waiting');
      await noAudio(from);
    } else await f.wait('started', from);
    await f.restart();
    await visibleAnswer(text);
    assert.equal(await f.page.locator('[data-message="' + published.answerId + '"]').count(), 1);
    await stopped();
    await noAudio(0);
    assert.equal(await f.count(), 0);
    assert.equal(await f.page.getByText(/重试回答|重新发送/).count(), 0);
    report.exits.push(boundary);
    check('restart after ' + boundary);
  }
  await f.send('我叫什么？', '你叫小王。');
  await f.wait('started');
  await visibleAnswer('你叫小王。');
  assert.ok(await f.app.evaluate(() => globalThis.fixture.lastInput.includes('我是小王')));
  await stopped();
  check('follow-up after restart speaks only the new answer');

  const prose = '这台 Mac 的价格是 4999 元，没有超过预算。' +
    '建议选择十六个吉的内存，如果平时需要同时打开多个项目，内存会比外观颜色更重要。' +
    '下单前先确认屏幕尺寸、重量和续航，再检查保修期限以及退换货的条件。' +
    '还要记得留出配件的费用，不要把每一分钱都用在机器上。';
  assert.ok(prose.length > 120);
  from = await mark();
  await f.send('请给出完整建议', prose);
  await f.wait('started', from);
  await visibleAnswer(prose);
  await expect.poll(playback, { timeout: 90000, intervals: [300] }).toBeNull();
  const played = (await events(from)).filter(e => e.type === 'ended');
  assert.deepEqual(played.map(e => e.part), speechParts(prose).map((_, i) => i));
  assert.ok((await events(from)).filter(e => e.type === 'play').every(e => e.audible));
  report.long = { characters: prose.length, segments: played.length };
  check('long mixed answer, every segment completed');

  from = await mark();
  const reminder = '先核对金额！！不要付款 128 元。';
  await f.send('还有什么提醒', reminder);
  await f.wait('started', from);
  await visibleAnswer(reminder);
  await expect.poll(playback, { timeout: 15000 }).toBeNull();
  const completed = (await events(from)).filter(e => e.type === 'ended');
  assert.deepEqual(completed.map(e => e.part), [0, 1]);
  assert.equal((await f.state()).speech.unavailable, false);
  check('repeated punctuation does not silence the next sentence');
  await f.verify();
  report.outbound = f.owned.escaped();
  report.ok = true;
}
try {
  await run();
  console.log(JSON.stringify(report));
} catch (e) {
  await f.events().then(events => console.error(JSON.stringify(events.slice(-9)))).catch(() => {});
  await f.page?.screenshot({ path: join(out, 'failure.png'), omitBackground: true, scale: 'css' }).catch(() => {});
  throw e;
} finally {
  await writeFile(join(out, 'result.json'), JSON.stringify(report, null, 2));
  await f.cleanup();
  if (root) await rm(root, { recursive: true, force: true });
}
