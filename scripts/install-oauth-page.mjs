import { readFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const root = new URL('../', import.meta.url);
const dependency = new URL('node_modules/@earendil-works/pi-ai/', root);
const { version } = JSON.parse(await readFile(new URL('package.json', dependency), 'utf8'));
if (version !== '1.6.0') throw new Error(`Unsupported pi-ai version ${version}; review the GoalLead OAuth page adapter.`);
const target = new URL('dist/utils/oauth-page.js', dependency);
const current = await readFile(target, 'utf8');
const hash = createHash('sha256').update(current).digest('hex');
const page = await readFile(new URL('scripts/oauth-page.mjs', root), 'utf8');
// Accept only the reviewed upstream version or an exact copy of our adapter.
// A matching header alone must not authorize overwriting modified dependency code.
if (hash !== '82ff736f89ccd7a5a780e97eba656aa73ee2a435eb231938b340ffd9167086c1'
    && hash !== '9b6d48c1eb80a7c8a87687b84e3b81e3c88015a7347226a7313ce32e5895fd6a'
    && current !== page) {
  throw new Error('OAuth page upstream content changed; review the GoalLead OAuth page adapter.');
}
if (current !== page) await writeFile(target, page);
