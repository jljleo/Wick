import { existsSync } from 'node:fs';
import { mkdtemp, readdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { checkSessionApi, runtimeModule } from '../pi/capabilities.ts';
import { methods as allowedMethods } from '../pi/admission.ts';

const ai = '@earendil-works/pi-ai';
const agent = '@earendil-works/pi-coding-agent';
const json = async file => JSON.parse(await readFile(file, 'utf8'));
let importSeq = 0;

async function buildBuiltinCatalog(sdk, runtime) {
  const scratch = await mkdtemp(join(tmpdir(), 'wick-pi-index-'));
  try {
    const live = await runtime.ModelRuntime.create({
      authPath: join(scratch, 'auth.json'), credentials: new sdk.InMemoryCredentialStore(),
      modelsStore: new sdk.InMemoryModelsStore(), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false,
    });
    const expected = {};
    try {
      for (const provider of live.getProviders().sort((a, b) => a.id.localeCompare(b.id))) {
        const allowed = allowedMethods(provider);
        const models = live.getModels(provider.id).filter(m => m.input.includes('image'));
        if (!models.length || !allowed.length) continue;
        const map = {};
        for (const m of models.sort((a, b) => a.id.localeCompare(b.id))) map[m.id] = [m.api, m.baseUrl];
        expected[provider.id] = { methods: allowed, models: map };
      }
    } finally { await live.dispose(); }
    return expected;
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

function renderBuiltinCatalog(catalog) {
  return [
    "import type { AuthMethod } from '../core/model.ts';",
    '',
    'export type BuiltinCatalog = Record<string, {',
    '  readonly methods: readonly AuthMethod[];',
    '  readonly models: Record<string, readonly [api: string, baseUrl: string]>;',
    '}>;',
    '',
    'export const builtinModels: BuiltinCatalog = JSON.parse(' + JSON.stringify(JSON.stringify(catalog)) + ') as BuiltinCatalog;',
    '',
  ].join('\n');
}

export async function checkPi(root = resolve(import.meta.dirname, '..'), { checkIndex = true, updateIndex = false } = {}) {
  root = await realpath(root);
  const manifest = await json(join(root, 'package.json'));
  const lock = await json(join(root, 'package-lock.json'));
  const version = manifest.dependencies?.[ai];
  if (!manifest.private || manifest.type !== 'module' || !/^\d+\.\d+\.\d+$/.test(version) || version !== manifest.dependencies[agent]) {
    throw new Error('V2 需要私有 ESM 包和两个相同的精确 Pi 版本');
  }
  const entries = {};
  for (const pkg of [ai, agent]) {
    const key = 'node_modules/' + pkg;
    const file = join(root, key, 'package.json');
    if (await realpath(file).catch(() => null) !== file ||
        findPackageJSON(pkg, join(root, 'pi', 'sdk.ts')) !== file) {
      throw new Error(`V2 缺少独立安装的 ${pkg}，请执行 npm --prefix v2 ci`);
    }
    const installed = await json(file);
    if (installed.name !== pkg || installed.version !== version || lock.packages[''].dependencies[pkg] !== version ||
        lock.packages[key]?.version !== version || (pkg === agent && installed.dependencies?.[ai] !== version)) {
      throw new Error(`清单、锁文件与实际版本不一致：${pkg}`);
    }
    entries[pkg] = await realpath(join(dirname(file), installed.main));
    if (!entries[pkg].startsWith(dirname(file) + '/')) throw new Error(`V2 入口越界：${pkg}`);
  }
  const nested = findPackageJSON(ai, entries[agent]);
  if (!nested || await realpath(nested) !== join(root, 'node_modules', ai, 'package.json')) {
    throw new Error('pi-coding-agent 未使用 V2 的同一份 pi-ai');
  }
  for (const dir of ['main', 'preload', 'core', 'renderer']) {
    const base = join(root, dir);
    const files = await readdir(base, { recursive: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    for (const name of files.filter(name => /\.[cm]?[tj]sx?$/.test(name))) {
      const source = await readFile(join(base, name), 'utf8');
      if (/['"`][^'"`\n]*@earendil-works\/pi-/.test(source) || (dir !== 'main' && /['"`][.\/]+pi\//.test(source))) {
        throw new Error(`仅限 v2/pi 引入 Pi SDK，越界文件 ${dir}/${name}`);
      }
    }
  }
  const [sdk, runtime] = await Promise.all([ai, agent].map(pkg => import(pathToFileURL(entries[pkg]).href)));
  const methods = ['getProvider', 'getProviders', 'getModels', 'getAuth', 'streamSimple', 'completeSimple',
    'refresh', 'settleCredentialWrites', 'dispose', 'login', 'logout'];
  const api = ['InMemoryCredentialStore', 'InMemoryModelsStore', 'ModelsError', 'getSupportedThinkingLevels', 'clampThinkingLevel'];
  if (runtime.VERSION !== version || sdk.PI_AI_VERSION !== version || typeof runtime.ModelRuntime?.create !== 'function' ||
      !methods.every(name => typeof runtime.ModelRuntime.prototype?.[name] === 'function') ||
      !api.every(name => typeof sdk[name] === 'function')) {
    throw new Error('Pi SDK 版本导出或运行接口不符合要求');
  }
  const light = await runtimeModule(pathToFileURL(entries[agent]).href).catch(() => null);
  if (light?.ModelRuntime !== runtime.ModelRuntime) throw new Error('Pi ModelRuntime 模块路径或导出变化，请核对模型加载入口');
  const page = await import(new URL('./utils/oauth-page.js', pathToFileURL(entries[ai])).href).catch(() => null);
  if (typeof page?.OAUTH_PAGE_STYLE !== 'string' ||
      !['oauthPageHtml', 'oauthSuccessHtml', 'oauthErrorHtml'].every(name => typeof page[name] === 'function')) {
    throw new Error('Pi OAuth 回调页接口变化，请核对 Wick 登录页适配');
  }
  const indexPath = join(root, 'pi', 'builtin-models.ts');
  if (checkIndex) {
    const expected = await buildBuiltinCatalog(sdk, runtime);
    if (updateIndex) {
      await writeFile(indexPath, renderBuiltinCatalog(expected));
    } else {
      if (!existsSync(indexPath)) {
        throw new Error('缺少静态内置模型索引，请运行 node v2/scripts/check-pi-sdk.mjs --update-builtin-models');
      }
      const { builtinModels } = await import(pathToFileURL(indexPath).href + '?v=' + ++importSeq);
      if (!isDeepStrictEqual(builtinModels, expected)) {
        throw new Error('静态内置模型索引与 Pi 目录不一致，请运行 node v2/scripts/check-pi-sdk.mjs --update-builtin-models');
      }
    }
  }
  return { version, entries, nested, home: checkSessionApi(sdk, runtime) };
}

if (import.meta.main) {
  const updateIndex = process.argv.includes('--update-builtin-models');
  console.log(JSON.stringify({ ...await checkPi(undefined, { updateIndex }), node: process.version }));
}
