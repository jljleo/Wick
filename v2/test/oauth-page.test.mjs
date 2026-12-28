import test from 'node:test';
import assert from 'node:assert/strict';
import { versions } from '../pi/sdk.ts';

test('Pi loopback pages show Wick and discard callback parameters and provider details', async () => {
  const page = await import(new URL('./utils/oauth-page.js', versions.paths[0]));
  assert.equal(typeof page.oauthPageHtml, 'function');
  assert.equal(typeof page.OAUTH_PAGE_STYLE, 'string');
  for (const [render, title] of [[page.oauthSuccessHtml, '授权成功'], [page.oauthErrorHtml, '授权未完成']]) {
    const html = render('fixture-code', 'fixture-secret');
    assert.ok(html.includes('Wick') && html.includes(title));
    assert.match(html, /color-scheme:\s*light dark/);
    assert.match(html, /prefers-color-scheme:\s*dark/);
    for (const [, r, g, b] of html.matchAll(/#([a-f0-9]{2})([a-f0-9]{2})([a-f0-9]{2})\b/gi)) {
      assert.equal(r, g);
      assert.equal(g, b);
    }
    assert.match(html, /history.replaceState/);
    assert.doesNotMatch(html, /fixture-|https?:\/\//);
  }
});
