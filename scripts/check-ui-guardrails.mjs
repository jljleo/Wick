import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const FROZEN_THEME_TOKENS = [
  '#171719', '#FAF8F4', '#D98416', '#C87810', '#948E84', '#635B50',
  '--danger-solid', '--danger-soft', '--danger-border',
  '--shadow-control', '--shadow-card', '--shadow-composer', '--shadow-popover',
];
const DRIFTED_COLOR_RE = /#(?:141416|E08A1A)\b/i;
const FONT_CLASS_RE = /text-\[(\d+(?:\.\d+)?)px\]/g;
const CSS_FONT_RE = /font-size:\s*(\d+(?:\.\d+)?)px/g;
const ALLOWED_FONT_SIZES = new Set([12, 14, 16, 20, 24]);
const HARDCODED_DANGER_RE = /rgba\(240,\s*110,\s*123|#(?:B82E3F|A02333)\b/i;
const LEGACY_RADIUS_RE = /rounded-(?:md|2xl)\b|border-radius:\s*[567]px\b/;
const LEGACY_WIDTH_RE = /max-w-\[(?:740|760)px\]/;
const OFF_GRID_25_RE = /(?:^|[\s'"`])(?:p|px|py|pl|pr|pt|pb|m|mx|my|mt|mb|ml|mr|gap)-2\.5\b/;
const UNNAMED_GROUP_MODIFIER_RE = /^group-(?:hover|focus-within|focus-visible|active):/;
const PERSONAL_PATH_RE = new RegExp('(?:/' + 'Users/|/' + 'home/)');
const SCAN_EXT_RE = /\.(?:md|ya?ml|[cm]?ts|tsx|[cm]?js|css|html)$/;
const FORBIDDEN_HOST_MODULE_RE = /^(?:node:|electron(?:\/|$))/;
const ELECTRON_MODULE_RE = /^electron(?:\/|$)/;
const RADIX_UI_MODULE_RE = /^@radix-ui\//;
const ALLOWED_ELECTRON_RUNTIME_FILES = new Set([
  'src/electron/main.ts',
  'src/electron/preload.ts',
  'src/pi/pi-control-worker.ts',
  'src/pi/pi-session-worker.ts',
]);
const IMPORT_META_PATHNAME_RE = /new\s+URL\s*\([^)]*\bimport\.meta\.url\b[^)]*\)\.pathname\b/;
const CODE_EXT_RE = /\.(?:[cm]?ts|tsx|[cm]?js)$/;
const CROSS_LAYER_DIR_RE = /^(?:\.\.\/)+(core|electron|storage|browser|screen|pi)\//;
const COMMENT_OR_STRING_RE = /(['"`])(?:\\.|(?!\1)[\s\S])*\1|(?:^|\s)\/\/[^\n]*|\/\*[\s\S]*?\*\//gm;
const STATIC_FROM_RE = /(?:^|[;\n])\s*(?:import|export)\s+(type\s+)?(?:\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*(?:\s*,\s*\{[^}]*\})?|\{([^}]*)\})\s+from\s+(['"])([^'"]+)\3/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])\s*import\s+(['"])([^'"]+)\1/g;
const DYNAMIC_IMPORT_RE = /\b(?:import|require)\s*\(\s*(['"])([^'"]+)\1\s*\)/g;

function stripCommentsPreservingStrings(source) {
  return source.replace(COMMENT_OR_STRING_RE, (match, quote) => (quote ? match : '\n'));
}

function isTypeOnlyImport(typeKeyword, braceBody) {
  if (typeKeyword) return true;
  if (!braceBody) return false;
  const items = braceBody.split(',').map(s => s.trim()).filter(Boolean);
  return items.length > 0 && items.every(item => /^type\s+/.test(item));
}

function checkRendererTrustBoundary(relPath, source, errors) {
  const cleaned = stripCommentsPreservingStrings(source);
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) {
    const isTypeOnly = isTypeOnlyImport(match[1], match[2]);
    const spec = match[4];
    if (FORBIDDEN_HOST_MODULE_RE.test(spec)) {
      errors.push(`${relPath} imports restricted host/Node module "${spec}" inside Renderer.`);
      continue;
    }
    const layer = spec.match(CROSS_LAYER_DIR_RE)?.[1];
    if (!layer) continue;
    if (!isTypeOnly) {
      errors.push(`${relPath} has runtime cross-layer import "${spec}"; Renderer only allows "import type" for shared contracts.`);
    } else if (layer === 'core') {
      errors.push(`${relPath} imports core module type "${spec}"; Renderer must not depend on src/core/.`);
    }
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    const spec = match[2];
    if (FORBIDDEN_HOST_MODULE_RE.test(spec) || CROSS_LAYER_DIR_RE.test(spec)) {
      errors.push(`${relPath} has restricted side-effect import "${spec}" inside Renderer.`);
    }
  }
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    const spec = match[2];
    if (FORBIDDEN_HOST_MODULE_RE.test(spec) || CROSS_LAYER_DIR_RE.test(spec)) {
      errors.push(`${relPath} has restricted dynamic import/require "${spec}" inside Renderer.`);
    }
  }
}

function hasElectronRuntimeImport(source) {
  const cleaned = stripCommentsPreservingStrings(source);
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) {
    if (ELECTRON_MODULE_RE.test(match[4]) && !isTypeOnlyImport(match[1], match[2])) return true;
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    if (ELECTRON_MODULE_RE.test(match[2])) return true;
  }
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    if (ELECTRON_MODULE_RE.test(match[2])) return true;
  }
  return false;
}

const UI_BARREL_SPEC_RE = /(?:^|\/)(?:components\/ui|ui)(?:\/index(?:\.tsx?)?)?$/;

function isUiBarrelImport(spec) {
  return UI_BARREL_SPEC_RE.test(spec);
}

function importsUiBarrel(source) {
  const cleaned = stripCommentsPreservingStrings(source);
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) {
    if (isUiBarrelImport(match[4])) return true;
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    if (isUiBarrelImport(match[2])) return true;
  }
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    if (isUiBarrelImport(match[2])) return true;
  }
  return false;
}

function hasRadixUiImport(source) {
  const cleaned = stripCommentsPreservingStrings(source);
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) {
    if (RADIX_UI_MODULE_RE.test(match[4])) return true;
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    if (RADIX_UI_MODULE_RE.test(match[2])) return true;
  }
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    if (RADIX_UI_MODULE_RE.test(match[2])) return true;
  }
  return false;
}

function toPosixRelative(rootDir, file) {
  return relative(rootDir, file).split(sep).join('/');
}

async function pathExists(target) {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function listFiles(dir, extRe) {
  if (!(await pathExists(dir))) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(full, extRe)));
    else if (!extRe || extRe.test(entry.name)) files.push(full);
  }
  return files;
}

function collectClassLiterals(source) {
  const tokens = [];
  const attrRe = /className\s*=\s*(?:"([^"]*)"|'([^']*)'|\{([\s\S]*?)\})/g;
  for (const match of source.matchAll(attrRe)) {
    const plain = match[1] ?? match[2];
    if (plain !== undefined) {
      tokens.push(...plain.split(/\s+/).filter(Boolean));
      continue;
    }
    const expr = match[3] ?? '';
    for (const str of expr.matchAll(/(['"`])((?:\\.|(?!\1)[\s\S])*)\1/g)) {
      tokens.push(...(str[2] ?? '').split(/\s+/).filter(Boolean));
    }
  }
  return tokens;
}

export async function checkUiGuardrails(rootDir = process.cwd()) {
  const errors = [];

  // 1. Frozen DESIGN.md color tokens & zero drift in app.css / src/electron/*.ts
  const cssPath = join(rootDir, 'src/renderer/styles/app.css');
  if (await pathExists(cssPath)) {
    const css = await readFile(cssPath, 'utf8');
    for (const token of FROZEN_THEME_TOKENS) {
      if (!css.toUpperCase().includes(token.toUpperCase())) {
        errors.push(`src/renderer/styles/app.css is missing frozen DESIGN.md token ${token}.`);
      }
    }
    if (DRIFTED_COLOR_RE.test(css)) {
      errors.push('src/renderer/styles/app.css contains drifted theme color (#141416 or #E08A1A); use #171719 / #D98416.');
    }
  }

  for (const file of await listFiles(join(rootDir, 'src/electron'), /\.ts$/)) {
    const source = await readFile(file, 'utf8');
    if (DRIFTED_COLOR_RE.test(source)) {
      errors.push(`${toPosixRelative(rootDir, file)} contains drifted theme color (#141416 or #E08A1A); use #171719 / #D98416.`);
    }
  }

  // 2. 4px spacing grid in ui/ primitives (disallow *-2.5)
  const uiFiles = await listFiles(join(rootDir, 'src/renderer/components/ui'), /\.tsx$/);
  for (const file of uiFiles) {
    const source = await readFile(file, 'utf8');
    if (OFF_GRID_25_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} uses off-grid *-2.5 spacing; use 4px grid multiples (2 or 3).`);
    }
  }

  // 3. Embeddable ai-elements must use named Tailwind groups (group/<name>)
  const elementFiles = await listFiles(join(rootDir, 'src/renderer/components/ai-elements'), /\.tsx$/);
  for (const file of elementFiles) {
    const source = await readFile(file, 'utf8');
    const tokens = collectClassLiterals(source);
    const bad = tokens.find(token => token === 'group' || UNNAMED_GROUP_MODIFIER_RE.test(token));
    if (bad) {
      errors.push(
        `${relative(rootDir, file)} uses unnamed Tailwind group class "${bad}"; scope with group/<name> to avoid outer hover bleed.`,
      );
    }
  }

  // 4. <ol> in Tailwind v4 renderer components must explicitly set list-decimal or list-none
  const rendererFiles = await listFiles(join(rootDir, 'src/renderer'), /\.tsx$/);
  for (const file of rendererFiles) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(/<ol\b[^>]*>/g)) {
      const tag = match[0];
      if (!/\blist-(?:decimal|none|disc|\[)/.test(tag)) {
        errors.push(`${relative(rootDir, file)} has <ol> without explicit list-decimal or list-none (stripped by Tailwind v4 Preflight).`);
      }
    }
  }

  // 5. Renderer typography, semantic danger colors, radii and content-width invariants
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.(?:tsx|css)$/)) {
    const source = await readFile(file, 'utf8');
    for (const match of source.matchAll(FONT_CLASS_RE)) {
      if (!ALLOWED_FONT_SIZES.has(Number(match[1]))) {
        errors.push(`${relative(rootDir, file)} uses off-ramp font size ${match[1]}px; use 12/14/16/20/24.`);
      }
    }
    for (const match of source.matchAll(CSS_FONT_RE)) {
      if (!ALLOWED_FONT_SIZES.has(Number(match[1]))) {
        errors.push(`${relative(rootDir, file)} uses off-ramp CSS font size ${match[1]}px; use 12/14/16/20/24.`);
      }
    }
    if (file !== cssPath && HARDCODED_DANGER_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} contains hardcoded danger color; use semantic danger tokens.`);
    }
    if (LEGACY_RADIUS_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} uses legacy radius; use rounded-lg/rounded-xl/rounded-full or radius tokens.`);
    }
    if (LEGACY_WIDTH_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} uses legacy 740/760px content width; use max-w-[768px].`);
    }
  }

  // 6. Repo-portable files must not hardcode personal home absolute paths
  const docCandidates = ['AGENTS.md', 'DESIGN.md', 'README.md', 'CODING_STANDARDS.md']
    .map(name => join(rootDir, name));
  const portabilityFiles = [
    ...(await Promise.all(docCandidates.map(async p => ((await pathExists(p)) ? [p] : [])))).flat(),
    ...(await listFiles(join(rootDir, '.github'), SCAN_EXT_RE)),
    ...(await listFiles(join(rootDir, 'scripts'), SCAN_EXT_RE)),
    ...(await listFiles(join(rootDir, 'src'), SCAN_EXT_RE)),
  ];
  for (const file of portabilityFiles) {
    const source = await readFile(file, 'utf8');
    if (PERSONAL_PATH_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} contains a machine-specific absolute home path; keep repo paths relative.`);
    }
  }

  // 7. Renderer trust boundary: disallow Node/Electron and non-type or core cross-layer imports
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx?$/)) {
    const source = await readFile(file, 'utf8');
    checkRendererTrustBoundary(toPosixRelative(rootDir, file), source, errors);
  }

  // 8. Electron runtime isolation: only the 4 Electron process entrypoints may import 'electron' at runtime
  for (const file of await listFiles(join(rootDir, 'src'), /\.tsx?$/)) {
    const rel = toPosixRelative(rootDir, file);
    if (rel.startsWith('src/renderer/') || ALLOWED_ELECTRON_RUNTIME_FILES.has(rel)) continue;
    const source = await readFile(file, 'utf8');
    if (hasElectronRuntimeImport(source)) {
      errors.push(`${rel} has runtime import of "electron"; keep Electron runtime primitives in Electron process entrypoints (use "import type" elsewhere).`);
    }
  }

  // 9. File URL portability: disallow .pathname on URL constructed from import.meta.url
  for (const dir of ['src', 'scripts']) {
    for (const file of await listFiles(join(rootDir, dir), CODE_EXT_RE)) {
      const source = await readFile(file, 'utf8');
      if (IMPORT_META_PATHNAME_RE.test(stripCommentsPreservingStrings(source))) {
        errors.push(`${toPosixRelative(rootDir, file)} reads .pathname on URL(import.meta.url); use fileURLToPath(...) instead.`);
      }
    }
  }

  // 10. UI primitive boundary: only src/renderer/components/ui/** may import @radix-ui/*
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx?$/)) {
    const rel = toPosixRelative(rootDir, file);
    if (rel.startsWith('src/renderer/components/ui/')) continue;
    const source = await readFile(file, 'utf8');
    if (hasRadixUiImport(source)) {
      errors.push(`${rel} directly imports "@radix-ui/*"; wrap primitives in src/renderer/components/ui/ and import from there.`);
    }
  }

  // 11. Active settings sections in SettingsView.tsx must be covered by scripts/ui-smoke.mjs
  const settingsViewPath = join(rootDir, 'src/renderer/settings/SettingsView.tsx');
  const smokeScriptPath = join(rootDir, 'scripts/ui-smoke.mjs');
  if ((await pathExists(settingsViewPath)) && (await pathExists(smokeScriptPath))) {
    const [settingsSource, smokeSource] = await Promise.all([
      readFile(settingsViewPath, 'utf8'),
      readFile(smokeScriptPath, 'utf8'),
    ]);
    const idToLabel = new Map();
    for (const match of settingsSource.matchAll(/\{\s*id:\s*['"]([^'"]+)['"]\s*,\s*label:\s*['"]([^'"]+)['"]/g)) {
      idToLabel.set(match[1], match[2]);
    }
    const activeIds = new Set();
    for (const match of settingsSource.matchAll(/\bsection\s*===\s*['"]([^'"]+)['"]/g)) {
      activeIds.add(match[1]);
    }
    for (const id of activeIds) {
      const label = idToLabel.get(id);
      if (!label) continue;
      if (!smokeSource.includes(`'${label}'`) && !smokeSource.includes(`"${label}"`)) {
        errors.push(`scripts/ui-smoke.mjs is missing settings smoke coverage for active section "${label}" (${id}) from SettingsView.tsx.`);
      }
    }
  }

  // 12. Disallow unused src/renderer/components/ui/index.{ts,tsx} barrel file
  for (const relBarrel of ['src/renderer/components/ui/index.ts', 'src/renderer/components/ui/index.tsx']) {
    if (!(await pathExists(join(rootDir, relBarrel)))) continue;
    let referenced = false;
    for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx?$/)) {
      const rel = toPosixRelative(rootDir, file);
      if (rel === relBarrel) continue;
      if (importsUiBarrel(await readFile(file, 'utf8'))) {
        referenced = true;
        break;
      }
    }
    if (!referenced) {
      errors.push(`${relBarrel} is an unused UI barrel file; remove it or import from concrete component files.`);
    }
  }

  return { ok: errors.length === 0, errors };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const result = await checkUiGuardrails(process.cwd());
  if (!result.ok) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    process.exit(1);
  }
  console.log('UI guardrails check passed');
}
