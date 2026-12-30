import assert from 'node:assert/strict';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

export const app = {}, nativeTheme = {}, shell = {}, ipcMain = { handle() {} };
export const BrowserWindow = assert.fail;

async function fixture(t, failFirst = false) {
  const dir = await mkdtemp(join(tmpdir(), 'wick-settings-warm-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let imports = 0;
  const hook = registerHooks({ resolve(specifier, context, next) {
    if (context.parentURL?.endsWith('/main/settings.ts')) {
      if (specifier === 'electron') return { url: import.meta.url, shortCircuit: true };
      if (specifier === './model-host.ts') {
        imports++;
        if (failFirst && imports === 1) throw new Error('offline');
      }
    }
    return next(specifier, context);
  } });
  t.after(() => hook.deregister());
  const { createSettings } = await import('../main/settings.ts');
  const settings = createSettings(dir, () => {}, assert.fail);
  t.after(() => settings.shutdown());
  return { settings, dir, imports: () => imports };
}

test('starting the preload twice imports the module once and leaves the profile untouched until demand', async t => {
  const { settings, dir, imports } = await fixture(t);
  assert.equal(imports(), 0);
  await settings.warm();
  await settings.warm();
  assert.equal(imports(), 1);
  assert.equal(settings.model(), undefined);
  assert.deepEqual(await readdir(dir), []);
  await settings.prepare();
  assert.ok(settings.model());
  assert.equal(imports(), 1);
});

test('demand starts immediately and suppresses a later preload', async t => {
  const { settings, imports } = await fixture(t);
  const demand = settings.prepare();
  await settings.warm();
  await demand;
  assert.ok(settings.model());
  assert.equal(imports(), 1);
});

test('shutdown prevents a subsequent preload', async t => {
  const { settings, imports } = await fixture(t);
  await settings.shutdown();
  await settings.warm();
  assert.equal(imports(), 0);
});

test('a failed preload does not poison concurrent demand', async t => {
  const { settings, imports } = await fixture(t, true);
  await Promise.all([settings.warm(), settings.prepare()]);
  assert.ok(settings.model());
  assert.equal(imports(), 2);
});
