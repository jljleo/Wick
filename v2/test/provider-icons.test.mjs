import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { openModels } from '../main/models.ts';

registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith('.svg?no-inline')) return { format: 'module', source: `export default ${JSON.stringify(url.split('?')[0])}`, shortCircuit: true };
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { format: 'module', source: code, shortCircuit: true };
} });
const { Logo } = await import('../renderer/settings-common.tsx');
const logo = id => JSDOM.fragment(renderToStaticMarkup(createElement(Logo, { id }))).firstElementChild;

test('every visible Pi provider resolves to local artwork except Radius, which has an initial', async t => {
  const profile = await mkdtemp(join(tmpdir(), 'wick-provider-icons-'));
  t.after(() => rm(profile, { recursive: true, force: true }));
  const { providers } = (await openModels(profile)).snapshot();
  const file = new URL('../renderer/settings-logos.svg', import.meta.url);
  const sprite = new JSDOM(readFileSync(file, 'utf8'), { contentType: 'image/svg+xml' }).window.document;
  const missing = [];
  for (const { id } of providers) {
    const mark = logo(id);
    assert.equal(mark.getAttribute('aria-hidden'), 'true');
    if (id === 'radius' && mark.textContent === 'R') continue;
    const href = mark.querySelector('use')?.getAttribute('href');
    const [path, symbol] = href?.split('#') ?? [];
    if (path !== file.href || !sprite.getElementById(symbol)?.querySelector('path[d]')) missing.push(id);
  }
  assert.deepEqual(missing, []);
});

test('MiniMax, Mistral and Moonshot use distinct symbols and share them with regional variants', () => {
  for (const id of ['minimax', 'mistral', 'moonshotai']) {
    assert.ok(logo(id).querySelector('use')?.getAttribute('href').endsWith('#' + id), id);
  }
  for (const id of ['minimax', 'moonshotai']) assert.equal(logo(id + '-cn').outerHTML, logo(id).outerHTML);
  assert.equal(logo('future-provider').textContent, 'F');
});
