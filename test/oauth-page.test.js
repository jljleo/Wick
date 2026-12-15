import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, cp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

test('OAuth page installer is repeatable and refuses unreviewed dependency changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-oauth-page-'));
  try {
    for (const directory of ['scripts', 'node_modules/@earendil-works/pi-ai/dist/utils']) {
      await mkdir(join(root, directory), { recursive: true });
    }
    for (const file of ['scripts/install-oauth-page.mjs', 'scripts/oauth-page.mjs']) {
      await cp(new URL(`../${file}`, import.meta.url), join(root, file));
    }
    const target = join(root, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js');
    const manifest = join(root, 'node_modules/@earendil-works/pi-ai/package.json');
    await writeFile(manifest, JSON.stringify({ version: '1.6.0', type: 'module' }));
    await writeFile(target, '// unexpected upstream content');
    const install = () => execFileSync(process.execPath, [join(root, 'scripts/install-oauth-page.mjs')], { stdio: 'pipe' });
    assert.throws(install, /OAuth page.*changed/);
    assert.equal(await readFile(target, 'utf8'), '// unexpected upstream content');

    const page = await readFile(new URL('../scripts/oauth-page.mjs', import.meta.url), 'utf8');
    await writeFile(target, page);
    install();
    const first = await readFile(target, 'utf8');
    install();
    assert.equal(await readFile(target, 'utf8'), first);
    const tampered = first.replace('已收到授权', '被修改的页面');
    assert.notEqual(tampered, first);
    await writeFile(target, tampered);
    assert.throws(install, /OAuth page.*changed/);
    assert.equal(await readFile(target, 'utf8'), tampered, '拒绝覆盖带有标记但内容未知的修改');
    await writeFile(target, first);
    const { oauthSuccessHtml, oauthErrorHtml } = await import(pathToFileURL(target).href);
    const success = oauthSuccessHtml('ChatGPT authentication completed.');
    assert.match(success, /lang="zh-CN"/);
    assert.match(success, /已收到授权/);
    assert.match(success, /返回 Wick 查看连接结果/);
    assert.doesNotMatch(success, /<svg|class="logo"/);
    assert.doesNotMatch(success, /Authentication successful|ChatGPT authentication completed/);
    const error = oauthErrorHtml('<script>alert(1)</script>', '"<&\'');
    assert.match(error, /授权未完成/);
    assert.doesNotMatch(error, /<svg|class="logo"/);
    assert.match(error, /&lt;script&gt;/);
    assert.match(error, /&quot;&lt;&amp;&#39;/);
    assert.doesNotMatch(error, /<script>/);

    const numericError = oauthErrorHtml(12345, 678);
    assert.match(numericError, /12345/);
    assert.match(numericError, /678/);
    assert.doesNotThrow(() => oauthErrorHtml(null, undefined));
    const emptyError = oauthErrorHtml(null, undefined);
    assert.doesNotMatch(emptyError, /null|undefined/);
    const objectError = oauthErrorHtml({ toString: () => '<script>"\'&' }, { tag: 'x' });
    assert.match(objectError, /&lt;script&gt;&quot;&#39;&amp;/);
    assert.match(objectError, /\[object Object\]/);
    assert.doesNotMatch(objectError, /<script>/);
    await writeFile(manifest, JSON.stringify({ version: '1.7.0', type: 'module' }));
    assert.throws(install, /Unsupported pi-ai version/);
    assert.equal(await readFile(target, 'utf8'), first);
  } finally { await rm(root, { recursive: true, force: true }); }
});
