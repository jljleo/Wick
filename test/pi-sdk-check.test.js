import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkPiSdk } from '../scripts/check-pi-sdk.mjs';

const pkg = version => JSON.stringify({
  name: 'fixture',
  version: '0.0.0',
  dependencies: { '@earendil-works/pi-ai': version, '@earendil-works/pi-coding-agent': version },
});

async function fixture({ sessionDts, files = {}, schema = '' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-sdk-'));
  await mkdir(join(root, 'src', 'storage'), { recursive: true });
  await writeFile(join(root, 'package.json'), pkg('1.6.0'));
  await writeFile(join(root, 'src', 'storage', 'saved-session-usage.ts'), schema);
  const dtsDir = join(root, 'node_modules', '@earendil-works', 'pi-coding-agent', 'dist', 'core');
  await mkdir(dtsDir, { recursive: true });
  await writeFile(join(dtsDir, 'session-manager.d.ts'), sessionDts ?? '');
  for (const [rel, content] of Object.entries(files)) {
    const full = join(root, rel);
    await mkdir(join(full, '..'), { recursive: true });
    await writeFile(full, content);
  }
  return root;
}

test('B2：内联对象变体缺少 schema 时必须报缺失，不得静默丢弃', async () => {
  const root = await fixture({
    files: { 'src/pi/pi-agent.ts': adapterStub },
    schema: schemaFor(['message']),
    sessionDts: 'export type SessionEntry = MessageEntry | { type: "branch_summary" };\nexport interface MessageEntry extends SessionEntryBase { type: "message"; }\n',
  });
  try {
    const result = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.ok(
      result.errors.some(error => error.includes('missing Pi SDK SessionEntry variants: branch_summary')),
      JSON.stringify(result.errors),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

// 适配器边界是唯一允许 import Pi 的层，fixture 里放着以免触发无关错误。
const adapterStub = "import { createAgentSession } from '@earendil-works/pi-coding-agent';\n";
const schemaFor = types => types.map(type => `  type: z.literal('${type}'),`).join('\n');

test('S10-9：动态 import 的注释与模板字面量都被适配器边界识别', async () => {
  const root = await fixture({
    files: {
      'src/pi/pi-agent.ts': adapterStub,
      'src/core/blocked-comment.ts': "export const load = () => import(/* webpackIgnore */ '@earendil-works/pi-ai');\n",
      'src/core/blocked-template.ts': 'export const load = () => import(`@earendil-works/pi-ai`);\n',
    },
    schema: schemaFor(['message']),
    sessionDts: 'export type SessionEntry = MessageEntry;\nexport interface MessageEntry extends SessionEntryBase { type: "message"; }\n',
  });
  try {
    const result = await checkPiSdk({ rootDir: root, checkRuntime: false });
    const boundaryErrors = result.errors.filter(error => error.includes('Direct @earendil-works/pi-* import'));
    assert.equal(boundaryErrors.length, 2, `expected both dynamic imports to be flagged, got ${JSON.stringify(result.errors)}`);
    assert.ok(boundaryErrors.some(error => error.includes('blocked-comment.ts')));
    assert.ok(boundaryErrors.some(error => error.includes('blocked-template.ts')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S10-9：SessionEntry 联合体在泛型/内联对象与缺 extends 时仍能逐项解析', async () => {
  const root = await fixture({
    files: { 'src/pi/pi-agent.ts': adapterStub },
    schema: schemaFor(['message', 'compaction', 'branch_summary']),
    sessionDts: [
      'export type SessionEntry = | MessageEntry<Extra> | CompactionEntry | { type: "branch_summary" };',
      'export interface MessageEntry<T> extends SessionEntryBase { type: "message"; payload: T; }',
      'export interface CompactionEntry { type: "compaction"; summary: string }',
    ].join('\n'),
  });
  try {
    const result = await checkPiSdk({ rootDir: root, checkRuntime: false });
    // fixture 只覆盖解析逻辑：其余与 SessionEntry 无关的缺失（包/ oath 页面）不在本用例范围。
    assert.deepEqual(result.errors.filter(error => error.includes('SessionEntry')), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S10-9：无法解析的变体不再静默放过，而是逐项报出名字', async () => {
  const root = await fixture({
    files: { 'src/pi/pi-agent.ts': adapterStub },
    schema: schemaFor(['message']),
    sessionDts: 'export type SessionEntry = MessageEntry | GhostEntry;\nexport interface MessageEntry extends SessionEntryBase { type: "message"; }\n',
  });
  try {
    const result = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(result.ok, false);
    assert.ok(
      result.errors.some(error => error.includes('Unable to parse Pi SDK SessionEntry variants: GhostEntry')),
      JSON.stringify(result.errors),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S10-9：schema 缺少某个变体时仍报缺失清单', async () => {
  const root = await fixture({
    files: { 'src/pi/pi-agent.ts': adapterStub },
    schema: schemaFor(['message']),
    sessionDts: 'export type SessionEntry = MessageEntry | CompactionEntry;\nexport interface MessageEntry extends SessionEntryBase { type: "message"; }\nexport interface CompactionEntry extends SessionEntryBase { type: "compaction"; }\n',
  });
  try {
    const result = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.ok(
      result.errors.some(error => error.includes('missing Pi SDK SessionEntry variants: compaction')),
      JSON.stringify(result.errors),
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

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

test('checkPiSdk recognizes all reviewed hashes in multi-hash oauth installer guard', async () => {
  const root = await createSyntheticRepo();
  try {
    const stubA = '// reviewed upstream oauth-page A\n';
    const stubB = '// reviewed upstream oauth-page B\n';
    const hashA = createHash('sha256').update(stubA).digest('hex');
    const hashB = createHash('sha256').update(stubB).digest('hex');
    await writeFile(
      join(root, 'scripts/install-oauth-page.mjs'),
      [
        "if (version !== '1.6.0') throw new Error('bad');",
        `if (hash !== '${hashA}'`,
        `    && hash !== '${hashB}'`,
        "    && current !== page) {",
        "  throw new Error('changed');",
        '}',
      ].join('\n'),
    );

    const oauthTarget = join(root, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js');
    await writeFile(oauthTarget, stubB);
    const secondHashFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(secondHashFail.ok, false);
    assert.ok(
      secondHashFail.errors.some(e => e.includes('not yet installed')),
      `expected second reviewed hash to report uninstalled, got ${JSON.stringify(secondHashFail.errors)}`,
    );
    assert.equal(secondHashFail.errors.some(e => e.includes('Unreviewed upstream')), false);

    await writeFile(oauthTarget, '// unknown third variant\n');
    const unknownFail = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(unknownFail.ok, false);
    assert.ok(unknownFail.errors.some(e => e.includes('Unreviewed upstream oauth-page.js')));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('ADR-0002：src/pi/pi-session.ts 缺少 noTools: builtin（含仅注释伪装）时必须拦截', async () => {
  const root = await createSyntheticRepo();
  try {
    const sessionPath = join(root, 'src/pi/pi-session.ts');
    await writeFile(
      sessionPath,
      [
        "import { createAgentSession } from '@earendil-works/pi-coding-agent';",
        "// noTools: 'builtin'",
        'export const open = () => createAgentSession({ sessionManager: {} as never });',
      ].join('\n'),
    );
    const missing = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.equal(missing.ok, false);
    assert.ok(
      missing.errors.some(e => e.includes("src/pi/pi-session.ts must pass noTools: 'builtin'")),
      JSON.stringify(missing.errors),
    );

    await writeFile(
      sessionPath,
      [
        "import { createAgentSession } from '@earendil-works/pi-coding-agent';",
        "export const open = () => createAgentSession({ noTools: 'builtin', sessionManager: {} as never });",
      ].join('\n'),
    );
    const valid = await checkPiSdk({ rootDir: root, checkRuntime: false });
    assert.deepEqual(valid, { ok: true, version: '1.6.0', errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
