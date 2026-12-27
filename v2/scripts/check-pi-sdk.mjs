import { readdir, readFile, realpath } from 'node:fs/promises';
import { findPackageJSON } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ai = '@earendil-works/pi-ai';
const agent = '@earendil-works/pi-coding-agent';
const json = async file => JSON.parse(await readFile(file, 'utf8'));

export async function checkPi(root = resolve(import.meta.dirname, '..')) {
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
  return { version, entries, nested };
}

if (import.meta.main) {
  console.log(JSON.stringify({ ...await checkPi(), node: process.version }));
}
