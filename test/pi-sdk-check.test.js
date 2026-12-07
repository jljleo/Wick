import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkPiSdk } from '../scripts/check-pi-sdk.mjs';

const UPSTREAM_STUB = '// stub reviewed upstream oauth-page.js\n';
const UPSTREAM_HASH = createHash('sha256').update(UPSTREAM_STUB).digest('hex');

async function createSyntheticRepo(version = '1.6.0') {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-sdk-check-'));
  for (const dir of [
    'scripts',
    'src/pi',
    'src/renderer',
    'src/storage',
    'node_modules/@earendil-works/pi-ai/dist/utils',
    'node_modules/@earendil-works/pi-coding-agent/dist/core',
  ]) {
    await mkdir(join(root, dir), { recursive: true });
  }
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      dependencies: {
        '@earendil-works/pi-ai': version,
        '@earendil-works/pi-coding-agent': version,
      },
    }),
  );
  await writeFile(join(root, 'node_modules/@earendil-works/pi-ai/package.json'), JSON.stringify({ version }));
  await writeFile(join(root, 'node_modules/@earendil-works/pi-coding-agent/package.json'), JSON.stringify({ version }));
  await cp(new URL('../scripts/oauth-page.mjs', import.meta.url), join(root, 'scripts/oauth-page.mjs'));
  await cp(new URL('../scripts/oauth-page.mjs', import.meta.url), join(root, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js'));
  await writeFile(
    join(root, 'scripts/install-oauth-page.mjs'),
    `if (version !== '${version}') throw new Error('bad');\nif (hash !== '${UPSTREAM_HASH}' && current !== page) throw new Error('changed');\n`,
  );
  await writeFile(join(root, 'src/pi/pi-agent.ts'), "import { ModelRuntime } from '@earendil-works/pi-coding-agent';\n");
  await writeFile(
    join(root, 'node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts'),
    [
      'export interface SessionMessageEntry extends SessionEntryBase { type: "message"; }',
      'export interface CompactionEntry<T = unknown> extends SessionEntryBase { type: "compaction"; }',
      'export type SessionEntry = SessionMessageEntry | CompactionEntry;',
    ].join('\n'),
  );
  await writeFile(
    join(root, 'src/storage/saved-session-usage.ts'),
    [
      "const entry = z.discriminatedUnion('type', [",
      "  entryBase.extend({ type: z.literal('message') }),",
      "  entryBase.extend({ type: z.literal('compaction') }),",
      ']);',
    ].join('\n'),
  );
  return root;
}

test('live workspace and CLI pass Pi SDK contract check', async () => {
  const result = await checkPiSdk();
  assert.deepEqual(result, { ok: true, version: '1.6.0', errors: [] });
  const stdout = execFileSync(process.execPath, ['scripts/check-pi-sdk.mjs'], { encoding: 'utf8' });
  assert.match(stdout, /^Pi SDK check passed \(1\.6\.0\)\r?\n$/);
});

test('checkPiSdk catches pinning, version alignment, OAuth gate, boundary, and runtime contract drift', async () => {
  const root = await createSyntheticRepo();
  try {
    assert.equal((await checkPiSdk({ rootDir: root, checkRuntime: false })).ok, true);

    // 1. Non-exact semver range + mismatched declared version
    const pkgPath = join(root, 'package.json');
    await writeFile(pkgPath, JSON.stringify({
      dependencies: { '@earendil-works/pi-ai': '^1.6.0', '@earendil-works/pi-coding-agent': '1.6.0' },
    }));
    const pinFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(pinFail.ok, false);
    assert.ok(pinFail.errors.some((e) => e.includes('exact version')));
    assert.ok(pinFail.errors.some((e) => e.includes('must align')));

    // Restore clean package.json, then break installer version gate
    await writeFile(pkgPath, JSON.stringify({
      dependencies: { '@earendil-works/pi-ai': '1.6.0', '@earendil-works/pi-coding-agent': '1.6.0' },
    }));
    const installerPath = join(root, 'scripts/install-oauth-page.mjs');
    const cleanInstaller = await readFile(installerPath, 'utf8');
    await writeFile(installerPath, cleanInstaller.replace("version !== '1.6.0'", "version !== '1.5.1'"));
    const installerFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(installerFail.ok, false);
    assert.ok(installerFail.errors.some((e) => e.includes('install-oauth-page.mjs guards "1.5.1"')));
    await writeFile(installerPath, cleanInstaller);

    // 2. Uninstalled vs unreviewed oauth-page.js
    const oauthTarget = join(root, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js');
    await writeFile(oauthTarget, UPSTREAM_STUB);
    const uninstalledFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(uninstalledFail.ok, false);
    assert.ok(uninstalledFail.errors.some((e) => e.includes('not yet installed')));

    await writeFile(oauthTarget, '// unreviewed upstream mutation\n');
    const tamperedFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(tamperedFail.ok, false);
    assert.ok(tamperedFail.errors.some((e) => e.includes('Unreviewed upstream oauth-page.js') && e.includes('sha256=')));
    await cp(join(root, 'scripts/oauth-page.mjs'), oauthTarget);

    // 3. Thin adapter import boundary leak
    const leakPath = join(root, 'src/renderer/leak.ts');
    await writeFile(leakPath, "import { ModelsError } from '@earendil-works/pi-ai';\n");
    const leakFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(leakFail.ok, false);
    assert.ok(leakFail.errors.some((e) => e.includes('src/renderer/leak.ts')));
    await rm(leakPath);

    // 4. Runtime contract check (missing settleCredentialWrites + bumped session version)
    const runtimeFail = await checkPiSdk({
      rootDir: root,
      checkRuntime: true,
      loadRuntime: async () => ({
        piAi: { ModelsError() {}, getSupportedThinkingLevels() {} },
        piCodingAgent: {
          ModelRuntime: class {},
          createAgentSession() {},
          createExtensionRuntime() {},
          SessionManager: class {},
          SettingsManager: class {},
          defineTool() {},
          CURRENT_SESSION_VERSION: 4,
        },
      }),
    });
    assert.equal(runtimeFail.ok, false);
    assert.ok(runtimeFail.errors.some((e) => e.includes('settleCredentialWrites')));
    assert.ok(runtimeFail.errors.some((e) => e.includes('CURRENT_SESSION_VERSION=4') && e.includes('src/storage/saved-session-usage.ts')));

    // 5. SessionEntry schema coverage check
    const usageSchemaPath = join(root, 'src/storage/saved-session-usage.ts');
    const fullUsageSchema = await readFile(usageSchemaPath, 'utf8');
    await writeFile(usageSchemaPath, "const entry = z.discriminatedUnion('type', [entryBase.extend({ type: z.literal('message') })]);\n");
    const schemaDrift = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(schemaDrift.ok, false);
    assert.ok(schemaDrift.errors.some((e) => e.includes('compaction') && e.includes('src/storage/saved-session-usage.ts')));
    await writeFile(usageSchemaPath, fullUsageSchema);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
