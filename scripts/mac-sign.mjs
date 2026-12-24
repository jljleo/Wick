import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const helperEntitlements = fileURLToPath(new URL('../build/entitlements.helper.plist', import.meta.url));
const requireFromRepo = createRequire(import.meta.url);

export function resolveSignAsync() {
  const builderPkg = requireFromRepo.resolve('electron-builder/package.json');
  const appBuilderPkg = createRequire(builderPkg).resolve('app-builder-lib/package.json');
  const { signAsync } = createRequire(appBuilderPkg)('@electron/osx-sign');
  if (typeof signAsync !== 'function') {
    throw new Error('Unable to resolve signAsync from electron-builder -> app-builder-lib -> @electron/osx-sign.');
  }
  return signAsync;
}

/**
 * macOS 权限三分：主应用与 Electron 子进程共用 entitlements，但原生 helper 只保留麦克风。
 * helper 不在 asar 内，electron-builder 的默认 optionsForFile 只会给它继承权限。
 */
export function wrapOptionsForFile(previous, entitlementsPath = helperEntitlements) {
  return filePath => {
    const options = previous?.(filePath) ?? {};
    const segments = filePath.split('/');
    const isHelper = segments.at(-1) === 'wick-helper'
      && segments.slice(-4).join('/') === 'Contents/Resources/native/wick-helper';
    return isHelper ? { ...options, entitlements: entitlementsPath, hardenedRuntime: true } : options;
  };
}

export default async function sign(configuration) {
  const signAsync = resolveSignAsync();
  const identityOverride = process.env.WICK_MAC_SIGN_IDENTITY?.trim();
  await signAsync({
    ...configuration,
    ...(identityOverride ? { identity: identityOverride } : {}),
    optionsForFile: wrapOptionsForFile(configuration.optionsForFile),
  });
}
