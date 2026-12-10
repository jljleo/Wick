import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripCommentsPreservingStrings } from './check-ui-guardrails.mjs';

export const EXPECTED_SESSION_VERSION = 3;
export const ALLOWED_PI_IMPORT_FILES = new Set([
  'src/pi/agent-skills.ts',
  'src/pi/pi-agent.ts',
  'src/pi/pi-browser.ts',
  'src/pi/pi-session.ts',
  'src/core/task-interaction.ts',
]);

const PI_AI_PKG = '@earendil-works/pi-ai';
const PI_CODING_AGENT_PKG = '@earendil-works/pi-coding-agent';
const EXACT_SEMVER_RE = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const SOURCE_FILE_RE = /\.(?:[cm]?ts|tsx|[cm]?js|jsx)$/;
// 允许动态 import 里的注释（\`import(/* webpackIgnore */ '@earendil-works/pi-ai')\`）与整段模板字面量。
const PI_IMPORT_RE = /(?:from\s+|import\s*\(\s*(?:\/[/*][\s\S]*?\*\/\s*)?|require\s*\(\s*)['"`]@earendil-works\/pi-/;

async function readTextSafe(filePath, label, errors) {
  try {
    return await readFile(filePath, 'utf8');
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? ` (${err.code})` : '';
    errors.push(`Missing or unreadable ${label}: ${filePath}${code}.`);
    return null;
  }
}

async function readJsonSafe(filePath, label, errors) {
  const raw = await readTextSafe(filePath, label, errors);
  if (raw === null) return null;
  try {
    return JSON.parse(raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${label}: ${err instanceof Error ? err.message : String(err)}.`);
    return null;
  }
}

async function checkPackageVersions(rootDir, errors) {
  const manifest = await readJsonSafe(join(rootDir, 'package.json'), 'package.json', errors);
  const deps = manifest?.dependencies ?? {};
  const declared = {};

  for (const pkg of [PI_AI_PKG, PI_CODING_AGENT_PKG]) {
    const spec = deps[pkg];
    if (typeof spec !== 'string' || !spec) {
      errors.push(`package.json dependencies missing ${pkg}.`);
      continue;
    }
    declared[pkg] = spec;
    if (!EXACT_SEMVER_RE.test(spec)) {
      errors.push(`${pkg} in package.json must be pinned to an exact version (got "${spec}").`);
    }
    const installed = await readJsonSafe(
      join(rootDir, 'node_modules', ...pkg.split('/'), 'package.json'),
      `node_modules/${pkg}/package.json`,
      errors,
    );
    if (installed && installed.version !== spec) {
      errors.push(
        `Installed ${pkg} version "${installed.version}" does not match package.json "${spec}". Run "npm install".`,
      );
    }
  }

  const aiVer = declared[PI_AI_PKG];
  const agentVer = declared[PI_CODING_AGENT_PKG];
  if (aiVer && agentVer && aiVer !== agentVer) {
    errors.push(`Pi SDK versions must align: ${PI_AI_PKG}="${aiVer}" vs ${PI_CODING_AGENT_PKG}="${agentVer}".`);
  }

  return {
    version: aiVer && agentVer && aiVer === agentVer && EXACT_SEMVER_RE.test(aiVer) ? aiVer : null,
    declaredAi: typeof aiVer === 'string' ? aiVer : null,
  };
}

async function checkOAuthPageGate(rootDir, declaredAiVersion, errors) {
  const installer = await readTextSafe(
    join(rootDir, 'scripts/install-oauth-page.mjs'),
    'scripts/install-oauth-page.mjs',
    errors,
  );
  const adapter = await readTextSafe(join(rootDir, 'scripts/oauth-page.mjs'), 'scripts/oauth-page.mjs', errors);
  const installedPath = join(rootDir, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js');
  const installed = await readTextSafe(installedPath, 'node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js', errors);
  if (installer === null) return;

  const installerVersion = installer.match(/version\s*!==\s*['"]([^'"]+)['"]/)?.[1] ?? null;
  const reviewedHashes = [...installer.matchAll(/hash\s*!==\s*['"]([a-f0-9]{64})['"]/g)].map(match => match[1]);
  if (!installerVersion) errors.push('scripts/install-oauth-page.mjs is missing exact pi-ai version guard.');
  if (!reviewedHashes.length) errors.push('scripts/install-oauth-page.mjs is missing reviewed upstream sha256 guard.');
  if (installerVersion && declaredAiVersion && installerVersion !== declaredAiVersion) {
    errors.push(
      `scripts/install-oauth-page.mjs guards "${installerVersion}", expected "${declaredAiVersion}". Review oauth-page.js and update installer + test/oauth-page.test.js.`,
    );
  }
  if (adapter === null || installed === null || installed === adapter) return;

  const actualHash = createHash('sha256').update(installed).digest('hex');
  if (reviewedHashes.includes(actualHash)) {
    errors.push(
      'GoalLead OAuth page adapter is not yet installed in node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js; run "node scripts/install-oauth-page.mjs" or "npm run build".',
    );
  } else {
    errors.push(
      `Unreviewed upstream oauth-page.js content in node_modules/@earendil-works/pi-ai/dist/utils/oauth-page.js (sha256=${actualHash}); review upstream changes and update scripts/install-oauth-page.mjs.`,
    );
  }
}

async function walkFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await walkFiles(full)));
    } else if (entry.isFile() && SOURCE_FILE_RE.test(entry.name)) {
      files.push(full);
    }
  }
  return files;
}

async function checkAdapterBoundary(rootDir, errors) {
  let files;
  try {
    files = await walkFiles(join(rootDir, 'src'));
  } catch (err) {
    const code = err instanceof Error && 'code' in err ? ` (${err.code})` : '';
    errors.push(`Unable to scan src/ directory for Pi SDK adapter boundary${code}.`);
    return;
  }

  for (const fullPath of files.sort()) {
    const content = await readTextSafe(fullPath, relative(rootDir, fullPath), errors);
    if (content === null || !PI_IMPORT_RE.test(content)) continue;
    const rel = relative(rootDir, fullPath).split(sep).join('/');
    if (!ALLOWED_PI_IMPORT_FILES.has(rel)) {
      errors.push(
        `Direct @earendil-works/pi-* import outside adapter layer: ${rel}. Move behind Pi adapter modules or update ALLOWED_PI_IMPORT_FILES and docs/architecture.md.`,
      );
    }
  }
}

// 顶层 `|` 才算联合成员：泛型参数与内联对象里也会出现 `|`。
function splitUnionMembers(source) {
  const parts = [];
  let depth = 0;
  let current = '';
  for (const char of source) {
    if (char === '<' || char === '{' || char === '(' || char === '[') depth += 1;
    else if (char === '>' || char === '}' || char === ')' || char === ']') depth = Math.max(0, depth - 1);
    if (char === '|' && depth === 0) {
      parts.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  parts.push(current);
  // 内联对象变体（如 `{ type: "branch_summary" }`）没有名字，直接用它的 type 字面量参与覆盖检查，避免静默丢弃。
  return parts.map(raw => {
    const part = raw.trim();
    if (!part) return null;
    const name = part.replace(/<[\s\S]*$/, '').replace(/^\{|[{}]/g, '').trim();
    if (/^[A-Za-z_$][\w$]*$/.test(name)) return { name };
    const inlineType = part.match(/\btype\s*:\s*(['"])([^'"]+)\1/);
    return inlineType ? { name, inlineType: inlineType[2] } : { name };
  }).filter(Boolean);
}

async function checkSessionEntrySchemaCoverage(rootDir, errors) {
  const dtsPath = join(rootDir, 'node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts');
  const schemaPath = join(rootDir, 'src/storage/saved-session-usage.ts');
  const [dts, schemaSource] = await Promise.all([
    readTextSafe(dtsPath, 'node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts', errors),
    readTextSafe(schemaPath, 'src/storage/saved-session-usage.ts', errors),
  ]);
  if (dts === null || schemaSource === null) return;

  const unionMatch = dts.match(/export\s+type\s+SessionEntry\s*=\s*([\s\S]*?);/);
  const memberNames = unionMatch ? splitUnionMembers(unionMatch[1]) : [];
  const expectedTypes = [];
  const unparsed = [];
  for (const member of memberNames) {
    if (member.inlineType) {
      expectedTypes.push(member.inlineType);
      continue;
    }
    const name = member.name;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 变体不一定 extends SessionEntryBase，type 字面量也可能出现在对象字面量内部且不带分号。
    const ifaceRe = new RegExp(
      `export\\s+interface\\s+${escaped}(?:\\s*<[^>]*>)?(?:\\s+extends\\s+[^{]+)?\\s*\\{([\\s\\S]*?)\\}`,
    );
    const ifaceBody = dts.match(ifaceRe)?.[1] ?? '';
    const typeMatch = ifaceBody.match(/\btype\s*:\s*(['"])([^'"]+)\1/);
    if (typeMatch?.[2]) expectedTypes.push(typeMatch[2]);
    else unparsed.push(name);
  }
  if (!memberNames.length) {
    errors.push(
      'Unable to extract Pi SDK SessionEntry union variants from node_modules/@earendil-works/pi-coding-agent/dist/core/session-manager.d.ts.',
    );
    return;
  }
  if (unparsed.length) {
    errors.push(
      `Unable to parse Pi SDK SessionEntry variants: ${unparsed.join(', ')}. The .d.ts shape changed; update the session schema extractor before trusting this gate.`,
    );
  }

  const supportedTypes = new Set();
  for (const match of schemaSource.matchAll(/\btype\s*:\s*z\.literal\(\s*(['"])([^'"]+)\1\s*\)/g)) {
    supportedTypes.add(match[2]);
  }
  const missing = expectedTypes.filter(type => !supportedTypes.has(type));
  if (missing.length) {
    errors.push(
      `src/storage/saved-session-usage.ts is missing Pi SDK SessionEntry variants: ${missing.join(', ')}. Update sessionEntrySchema before enabling new SDK features.`,
    );
  }
}

async function checkSessionNoBuiltinTools(rootDir, errors) {
  const sessionPath = join(rootDir, 'src/pi/pi-session.ts');
  let source;
  try {
    source = await readFile(sessionPath, 'utf8');
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && err.code === 'ENOENT') return;
    throw err;
  }
  const cleaned = stripCommentsPreservingStrings(source);
  if (!/\bnoTools\s*:\s*(['"])builtin\1/.test(cleaned)) {
    errors.push(
      "src/pi/pi-session.ts must pass noTools: 'builtin' to createAgentSession to keep Pi workers permissionless (ADR-0002).",
    );
  }
}

async function checkRuntimeContracts(loadRuntime, errors) {
  let runtime;
  try {
    runtime = await (loadRuntime
      ? loadRuntime()
      : Promise.all([import(PI_AI_PKG), import(PI_CODING_AGENT_PKG)]).then(([piAi, piCodingAgent]) => ({
          piAi,
          piCodingAgent,
        })));
  } catch (err) {
    errors.push(`Failed to import Pi SDK runtime modules: ${err instanceof Error ? err.message : String(err)}.`);
    return;
  }

  const { piAi, piCodingAgent } = runtime ?? {};
  const checks = [
    [`${PI_AI_PKG} ModelsError`, typeof piAi?.ModelsError === 'function'],
    [`${PI_AI_PKG} getSupportedThinkingLevels`, typeof piAi?.getSupportedThinkingLevels === 'function'],
    [
      `${PI_CODING_AGENT_PKG} ModelRuntime.prototype.settleCredentialWrites`,
      typeof piCodingAgent?.ModelRuntime?.prototype?.settleCredentialWrites === 'function',
    ],
    [`${PI_CODING_AGENT_PKG} createAgentSession`, typeof piCodingAgent?.createAgentSession === 'function'],
    [`${PI_CODING_AGENT_PKG} createExtensionRuntime`, typeof piCodingAgent?.createExtensionRuntime === 'function'],
    [`${PI_CODING_AGENT_PKG} SessionManager`, typeof piCodingAgent?.SessionManager === 'function'],
    [`${PI_CODING_AGENT_PKG} SettingsManager`, typeof piCodingAgent?.SettingsManager === 'function'],
    [`${PI_CODING_AGENT_PKG} defineTool`, typeof piCodingAgent?.defineTool === 'function'],
  ];
  for (const [label, valid] of checks) {
    if (!valid) errors.push(`Missing Pi SDK runtime export: ${label}.`);
  }
  if (piCodingAgent?.CURRENT_SESSION_VERSION !== EXPECTED_SESSION_VERSION) {
    errors.push(
      `Unexpected CURRENT_SESSION_VERSION=${String(piCodingAgent?.CURRENT_SESSION_VERSION)} (expected ${EXPECTED_SESSION_VERSION}); review and update Zod session schemas in src/storage/saved-session-usage.ts.`,
    );
  }
}

/**
 * Verify GoalLead's Pi SDK version pinning, OAuth callback gate, thin adapter boundary, and runtime exports.
 * Collects all contract violations so an upgrade shows every required follow-up at once.
 */
export async function checkPiSdk({
  rootDir = fileURLToPath(new URL('../', import.meta.url)),
  checkRuntime = true,
  loadRuntime = undefined,
} = {}) {
  const errors = [];
  const { version, declaredAi } = await checkPackageVersions(rootDir, errors);
  await checkOAuthPageGate(rootDir, version ?? declaredAi, errors);
  await checkAdapterBoundary(rootDir, errors);
  await checkSessionEntrySchemaCoverage(rootDir, errors);
  await checkSessionNoBuiltinTools(rootDir, errors);
  if (checkRuntime) await checkRuntimeContracts(loadRuntime, errors);
  return { ok: errors.length === 0, version, errors };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = await checkPiSdk();
  if (result.ok) {
    console.log(`Pi SDK check passed (${result.version})`);
  } else {
    for (const error of result.errors) console.error(`- ${error}`);
    process.exitCode = 1;
  }
}
