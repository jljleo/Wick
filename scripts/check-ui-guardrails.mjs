import { readdir, readFile, stat } from 'node:fs/promises';
import { join, relative, resolve } from 'node:path';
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
const CROSS_LAYER_DIR_RE = /^(?:\.\.\/)+(core|electron|storage|browser|pi)\//;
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

  // 1. Frozen DESIGN.md color tokens & zero drift in app.css / main.ts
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

  const mainTsPath = join(rootDir, 'src/electron/main.ts');
  if (await pathExists(mainTsPath)) {
    const mainTs = await readFile(mainTsPath, 'utf8');
    if (DRIFTED_COLOR_RE.test(mainTs)) {
      errors.push('src/electron/main.ts contains drifted theme color (#141416 or #E08A1A); use #171719 / #D98416.');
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
    checkRendererTrustBoundary(relative(rootDir, file), source, errors);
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
