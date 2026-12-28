import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

const packaged = process.argv.includes('--packaged');
const exe = resolve('v2/release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app/Contents/MacOS/Wick V2');
delete process.env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({
  ...(packaged ? { executablePath: exe } : {}),
  args: [...(packaged ? [] : [resolve('v2/dist/main/index.mjs')]), '--wick-v2-smoke'],
  timeout: 15000,
});
let profile;
try {
  await app.firstWindow();
  profile = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.equal(dirname(profile), resolve(tmpdir()));
  assert.match(basename(profile), /^wick-v2-smoke-[A-Za-z0-9]{6}$/);
  const result = await app.evaluate(async ({ app }) => {
    const { pathToFileURL } = process.getBuiltinModule('node:url');
    const entry = (app.isPackaged ? app.getAppPath() + '/dist/main' : process.cwd() + '/v2/dist/main') + '/sdk.mjs';
    const vm = process.getBuiltinModule('node:vm');
    const load = vm.runInThisContext('url => import(url)', { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
    const sdk = await load(pathToFileURL(entry).href);
    const runtime = await sdk.createRuntime(app.getPath('userData'));
    const { openModels } = await load(pathToFileURL(entry.replace('sdk.mjs', 'models.mjs')).href);
    try {
      const host = await openModels(app.getPath('userData'));
      const oauthLoaded = [];
      for (const p of host.snapshot().providers.filter(p => p.methods.includes('oauth'))) {
        const flow = runtime.getProvider(p.id).auth.oauth;
        const value = await flow.toAuth({ type: 'oauth', access: 'fixture', refresh: '', expires: 0, gateway: 'https://radius.pi.dev' });
        if (value.apiKey === 'fixture' || value.headers?.Authorization === 'Bearer fixture') oauthLoaded.push(p.id);
      }
      if (host.snapshot().selection !== null) throw new Error('unexpected selection');
      await host.directory.login('openai', 'api_key', { prompt: async () => 'synthetic-key', notify() {} });
      await host.select({ providerId: 'openai', modelId: 'gpt-5.4', thinkingLevel: 'high' });
      const restored = (await openModels(app.getPath('userData'))).snapshot();
      return { node: process.versions.node, electron: process.versions.electron, packaged: app.isPackaged,
        ...sdk.versions, agent: (await load(sdk.versions.paths[1])).VERSION, home: await sdk.checkHomeApi(), models: runtime.getModels().length, oauthLoaded: oauthLoaded.sort(), selection: restored.selection, status: restored.status, admitted: restored.providers.length,
        providers: runtime.getProviders().length };
    } finally {
      await runtime.dispose();
    }
  });
  assert.equal(result.packaged, packaged);
  assert.equal(result.ai, '1.12.0');
  assert.equal(result.agent, '1.12.0');
  assert.equal(result.home, true);
  assert.ok(result.models > 0);
  assert.deepEqual(result.oauthLoaded, ['anthropic', 'kimi-coding', 'meta', 'openai', 'openrouter', 'radius', 'xai']);
  assert.equal(result.status, 'ready');
  assert.deepEqual(result.selection, { providerId: 'openai', modelId: 'gpt-5.4', thinkingLevel: 'high' });
  for (const path of result.paths) assert.ok(path.includes(packaged ? '/app.asar/node_modules/' : '/v2/node_modules/'), path);
  console.log(JSON.stringify({ ok: true, ...result }, null, 2));
} finally {
  await app.close();
  if (profile && dirname(profile) === resolve(tmpdir()) && /^wick-v2-smoke-[A-Za-z0-9]{6}$/.test(basename(profile))) {
    await rm(profile, { recursive: true, force: true });
  }
}
