import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkPi } from '../scripts/check-pi-sdk.mjs';

const ai = '@earendil-works/pi-ai';
const agent = '@earendil-works/pi-coding-agent';
const version = '1.12.0';

async function fixture(t, missing) {
  const parent = await mkdtemp(join(tmpdir(), 'wick-pi-check-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const root = join(parent, 'v2');
  const deps = { [ai]: version, [agent]: version };
  const packages = { '': { dependencies: deps } };
  for (const pkg of [ai, agent]) {
    packages['node_modules/' + pkg] = { version };
    for (const dir of [parent, root]) {
      const path = join(dir, 'node_modules', pkg);
      await mkdir(path, { recursive: true });
      await writeFile(join(path, 'package.json'), JSON.stringify({ name: pkg, type: 'module', version, main: 'index.js', dependencies: pkg === agent ? { [ai]: version } : {} }));
      const api = pkg === ai
        ? `export const PI_AI_VERSION = '${version}';
           export class InMemoryCredentialStore {} export class InMemoryModelsStore {} export class ModelsError {}
           export function clampThinkingLevel() {} export function getSupportedThinkingLevels() {}`
        : `export const VERSION = '${version}';
           export class ModelRuntime {
             static create() {} getAuth() {} getProvider() {} getProviders() {} getModels() {} streamSimple() {}
             refresh() {} completeSimple() {} settleCredentialWrites() {} dispose() {} login() {} logout() {}
           }`;
      await writeFile(join(path, 'index.js'), missing ? api.replace(missing, 'missing') : api);
    }
  }
  await mkdir(join(root, 'main'));
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: deps }));
  await writeFile(join(root, 'package-lock.json'), JSON.stringify({ packages }));
  return root;
}

test('V2 SDK: local installation is required even with matching parent packages', async t => {
  const root = await fixture(t);
  await checkPi(root);
  const path = join(root, 'node_modules', ai);
  await rm(path, { recursive: true });
  await assert.rejects(checkPi(root), /V2.*pi-ai/);
  await symlink(join(root, '..', 'node_modules', ai), path);
  await assert.rejects(checkPi(root), /V2.*pi-ai/);
});

test('V2 SDK: coding-agent cannot resolve another copy of pi-ai', async t => {
  const root = await fixture(t);
  const nested = join(root, 'node_modules', agent, 'node_modules', ai);
  await mkdir(join(nested, '..'), { recursive: true });
  await symlink(join(root, '..', 'node_modules', ai), nested);
  await assert.rejects(checkPi(root), /coding-agent.*pi-ai/);
});

test('V2 SDK: reject drift across exact pins, lock and installed packages', async t => {
  const root = await fixture(t);
  const path = join(root, 'node_modules', agent, 'package.json');
  await writeFile(path, JSON.stringify({ name: agent, version: '1.6.0' }));
  await assert.rejects(checkPi(root), /版本.*pi-coding-agent/);
  await writeFile(join(root, 'package.json'), JSON.stringify({ private: true, type: 'module', dependencies: { [ai]: version, [agent]: '1.6.0' } }));
  await assert.rejects(checkPi(root), /相同/);
});

test('V2 SDK: reject imports outside pi, including dynamic imports', async t => {
  const root = await fixture(t);
  for (const source of [`import '${ai}'`, `export * from '${agent}'`, `import(/* lazy */ '${ai}/oauth')`, `require('${ai}')`]) {
    await writeFile(join(root, 'main', 'illegal.ts'), source);
    await assert.rejects(checkPi(root), /main\/illegal.ts/);
  }
});

test('V2 SDK: build preflight requires streaming, credential settlement and isolated stores', async t => {
  for (const name of ['streamSimple', 'settleCredentialWrites', 'getAuth', 'InMemoryModelsStore', 'ModelsError']) {
    const root = await fixture(t, name);
    await assert.rejects(checkPi(root), /运行接口/, name);
  }
});
