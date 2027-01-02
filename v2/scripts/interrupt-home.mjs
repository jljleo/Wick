import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { expect } from 'playwright/test';
import { stopPlayback, voiceFixture } from './voice-fixture.mjs';

const out = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'work/verify-evidence/interrupt-' + Date.now());
await mkdir(out, { recursive: true });
const f = await voiceFixture(process.argv.includes('--packaged'));
const report = { interrupted: [], rejected: [] };
const shot = name => f.page.screenshot({ path: join(out, name + '.png'), scale: 'css', omitBackground: true });
const interrupted = () => f.page.locator('.outcome[data-status="interrupted"]');
const idle = async () => expect.poll(async () => {
  const state = await f.state();
  return [state?.running, state?.recovering, state?.blocked];
}, { timeout: 8000 }).toEqual([null, false, null]);
const active = async () => f.app.evaluate(({ app }) => app.getAppMetrics().filter(m => m.name === 'Wick Home').map(m => m.pid));
const answer = async () => {
  const from = (await f.events()).length;
  await f.send('另一个问题', '没有使用旧问题。');
  await f.wait('published', from);
  const body = await f.app.evaluate(() => globalThis.fixture.lastInput);
  assert.match(body, /中断样本 0.*本轮执行已中断.*中断样本 1.*同一补充.*同一补充.*本轮执行已中断/s);
  assert.doesNotMatch(body, /本轮应被丢弃|不应显示/);
  if (report.rejected.length) assert.match(body, /无效输出 0.*本轮执行失败/s);
  await f.wait('started', from);
  await stopPlayback(f.page, f.driver);
};
try {
  await f.launch();
  await idle();
  const [pid] = await active();
  assert.ok(pid);
  await f.app.evaluate(({ app, utilityProcess }, { profile, pid }) => {
    if (app.getPath('userData') !== profile || !app.getAppMetrics().some(m => m.name === 'Wick Home' && m.pid === pid)) {
      throw new Error('smoke Home only');
    }
    const fork = utilityProcess.fork.bind(utilityProcess);
    const f = globalThis.fixture;
    utilityProcess.fork = (file, args, options) => {
      const child = fork(file, args, options);
      if (options?.serviceName !== 'Wick Home') return child;
      const send = child.postMessage.bind(child);
      f.home = child;
      child.postMessage = cmd => {
        if (f.breakAt !== cmd.type) return send(cmd);
        f.breakAt = null;
        child.kill();
      };
      return child;
    };
    process.kill(pid, 'SIGKILL');
  }, { profile: f.owned.userData, pid });
  await expect.poll(active).toEqual([expect.any(Number)]);
  await expect.poll(async () => (await active())[0]).not.toBe(pid);
  await idle();
  for (const [i, point] of ['start', 'request', 'prepare'].entries()) {
    const old = await active();
    if (point === 'prepare') await answer();
    const before = await f.count();
    const first = (await f.events()).length;
    if (point !== 'request') await f.app.evaluate((_, point) => { globalThis.fixture.breakAt = point; }, point);
    await f.send('中断样本 ' + i, '本轮应被丢弃。', point === 'request');
    if (point === 'request') {
      await f.wait('wire', first);
      for (let j = 0; j < 2; j++) {
        await f.field().fill('同一补充');
        await f.field().press('Enter');
        await expect(f.field()).toHaveValue('');
      }
      await f.app.evaluate(() => globalThis.fixture.home.kill());
    }
    await expect(interrupted()).toHaveCount(i + 1);
    await idle();
    await expect(f.button('重新发送')).toHaveCount(0);
    if (point === 'request') await f.release();
    assert.equal(await f.count(), before + Number(point === 'request'));
    assert.ok(!(await f.events()).slice(first).some(e => ['published','play','started'].includes(e.type)));
    assert.equal((await active()).length, 1);
    assert.notDeepEqual(await active(), old);
    report.interrupted.push(point);
    await shot('0' + (i + 1) + '-' + point);
  }
  for (let i = 0; i < 2; i++) {
    await f.restart();
    await idle();
    await expect(interrupted()).toHaveCount(3);
    await expect(f.page.getByText('同一补充', { exact: true })).toHaveCount(2);
    assert.equal(await f.count(), 0);
  }
  await answer();
  const invalid = ['truncated','empty','thinking-only','incomplete','commentary','failed-with-usage',
    'in_progress','queued','incomplete-message','incomplete-item'];
  for (const [i, fault] of invalid.entries()) {
    const before = await f.count();
    const first = (await f.events()).length;
    await f.app.evaluate((_, fault) => { globalThis.fixture.fault.inference = fault; }, fault);
    await f.send('无效输出 ' + i, '不应显示。');
    await expect(f.page.locator('.outcome[data-status="failed"]')).toHaveCount(i + 1);
    await idle();
    assert.equal(await f.count(), before + 1);
    assert.ok(!(await f.events()).slice(first).some(e => ['published','play','started'].includes(e.type)));
    report.rejected.push(fault);
  }
  await shot('04-rejected');
  await f.app.evaluate(() => { delete globalThis.fixture.fault.inference; });
  const history = () => f.page.evaluate(async () => (await window.home.run({ type: 'read' })).page.items);
  const failed = (await history()).at(-1);
  assert.equal(failed.text, '无效输出 ' + (invalid.length - 1));
  assert.equal(failed.status, 'failed');
  const resend = f.button('重新发送');
  await expect(resend).toHaveCount(1);
  await expect(f.page.locator('[data-message="' + failed.id + '"] .outcome')).toContainText('重新发送');
  const draft = '未发送的草稿';
  await f.field().fill(draft);
  await f.page.keyboard.press('Shift+Tab');
  await expect(resend).toBeFocused();
  await shot('05-resend-focus');
  const before = await f.count();
  const first = (await f.events()).length;
  await f.app.evaluate(() => {
    globalThis.fixture.text = '重新发送成功。';
    globalThis.fixture.hold = 'inference';
  });
  await resend.click();
  await f.wait('wire', first);
  await expect(resend).toHaveCount(0);
  await expect(f.field()).toHaveValue(draft);
  const attempt = (await history()).at(-1);
  assert.equal(attempt.status, 'running');
  assert.equal(attempt.text, failed.text);
  assert.notEqual(attempt.runId, failed.runId);
  assert.notEqual(attempt.id, failed.id);
  await f.release();
  await f.wait('published', first);
  await f.wait('started', first);
  await expect(f.page.locator('[data-role="assistant"] .bubble').last()).toHaveText('重新发送成功。');
  await expect(resend).toHaveCount(0);
  await expect(f.field()).toHaveValue(draft);
  await expect(f.page.locator('.outcome[data-status="failed"]')).toHaveCount(invalid.length);
  assert.deepEqual((await history()).find(m => m.id === failed.id), failed);
  const submissions = (await f.events()).slice(first).filter(e => e.type === 'submit');
  assert.deepEqual(submissions.map(e => e.command), ['resend']);
  assert.equal(await f.count(), before + 1);
  await shot('06-resent');
  await stopPlayback(f.page, f.driver);
  report.resent = { requests: 1, draftPreserved: true, originalPreserved: true };
  await answer();
  await f.verify();
  report.ok = true;
  console.log(JSON.stringify(report));
} catch (error) {
  await shot('failed').catch(() => {});
  throw error;
} finally {
  await writeFile(join(out, 'result.json'), JSON.stringify(report, null, 2));
  await f.cleanup();
}
