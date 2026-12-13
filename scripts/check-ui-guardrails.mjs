import { lstat, readdir, readFile, stat } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const FROZEN_THEME_TOKENS = [
  '#171719', '#FAF8F4', '#D98416', '#A96007', '#948E84', '#635B50',
  '--icon-slate', '--icon-blue',
  '--danger-solid', '--danger-soft', '--danger-border',
  '--shadow-control', '--shadow-card', '--shadow-composer', '--shadow-popover',
];
const DRIFTED_COLOR_RE = /#(?:141416|E08A1A|847E75|7B756B)\b|rgba?\(\s*(?:20\s*,\s*20\s*,\s*22|224\s*,\s*138\s*,\s*26|132\s*,\s*126\s*,\s*117|123\s*,\s*117\s*,\s*107)\b/i;
const FONT_CLASS_RE = /text-\[(\d+(?:\.\d+)?)px\]/g;
const CSS_FONT_RE = /font-size:\s*(\d+(?:\.\d+)?)px/g;
const ALLOWED_FONT_SIZES = new Set([12, 14, 16, 20, 24]);
const HARDCODED_DANGER_RE = /rgba?\(\s*(?:240\s*,\s*110\s*,\s*123|255\s*,\s*(?:[01]?\d\d|2[0-3]\d)\s*,)|#(?:B82E3F|A02333)\b/i;
const HARDCODED_ICON_COLOR_RE = /#(?:8A9BB0|5B93D6)\b/i;
const LEGACY_RADIUS_RE = /rounded-(?:md|2xl)\b|border-radius:\s*[567]px\b/;
const LEGACY_WIDTH_RE = /max-w-\[(?:740|760)px\]/;
const DIALOG_POSITION_OVERRIDE_RE = /\b(relative|static|absolute|sticky)\b/;
const SETTINGS_SECTION_SPACE_Y_RE = /className\s*=\s*["'][^"']*\bsettings-section\b[^"']*\bspace-y-[\w.[\]-]+|className\s*=\s*["'][^"']*\bspace-y-[\w.[\]-]+[^"']*\bsettings-section\b/;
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
// `./../core/...` 与 `../core/...` 等价：先抹平开头的 `./`，否则换个写法就能绕过分层。
const CROSS_LAYER_DIR_RE = /^(?:\.\.?\/)*(?:\.\.\/)+(core|electron|storage|browser|screen|pi|voice|web|desktop)\//;
const ALLOWED_SHERPA_RUNTIME_FILES = new Set(['src/voice/voice-worker.ts', 'dist/electron/voice-worker.mjs']);
// 原生推理包有多个平台分包，直接写 sherpa-onnx-darwin-arm64 也能绕过运行时边界。
const SHERPA_SPECIFIER_RE = /(['"`])(sherpa-onnx-(?:node|darwin|linux|win)(?:\/[^'"`]*)?)\1/;
// MCP SDK 只允许主进程 src/mcp/ 使用：Renderer/Pi/Core 既不能解析也不能打包它。
const MCP_SDK_MODULE_RE = /^@modelcontextprotocol\/sdk(?:\/|$)/;
const MCP_SDK_ALLOWED_PREFIX = 'src/mcp/';
const CORE_GUARDRAIL_TEST_SPECS = [
  {
    file: 'test/pi-sdk-check.test.js',
    minTests: 9,
    anchors: ['checkPiSdk', 'settleCredentialWrites', 'CURRENT_SESSION_VERSION', 'oauth-page.js', 'SessionEntry', 'Direct @earendil-works/pi-* import', 'noTools'],
  },
  {
    file: 'test/ui-guardrails.test.js',
    minTests: 27,
    anchors: [
      'checkUiGuardrails', 'sherpa-onnx-node', 'VOICE_MODEL_MANIFEST', 'entitlements.mac.inherit.plist',
      '@radix-ui/', 'useEffect', 'DialogContent', 'wrapOptionsForFile', 'web', 'desktop', 'Browser Agent',
      'workspace-store.ts', 'runs.at(-1)', 'globalThis.fetch', 'native/macos-helper',
      'getUserMedia', 'dangerouslySetInnerHTML', 'app.hide',
      'powerSaveBlocker', 'src/core/', '--icon-slate', '.cursor/skills',
      '@modelcontextprotocol/sdk', 'src/mcp/',
    ],
  },
  {
    file: 'test/contracts.test.ts',
    minTests: 5,
    anchors: ['cognitionActionSchema', 'cognitionToolParameters', 'findNonStrictObjectSchemas', 'extensionMessageSchema'],
  },
  {
    file: 'test/electron-ipc-channels.test.ts',
    minTests: 2,
    anchors: ['IPC_MANIFEST', 'GoalLeadApi', 'registerIpcActions', 'IPC_EVENTS', 'debugger'],
  },
];
const RUNS_AT_LAST_RE = /\.\s*runs\s*\??\.\s*at\s*\(\s*-\s*1\s*\)/;
const RAW_WEB_FETCH_RE = /\bglobalThis\s*\.\s*fetch\b|(?<![.\w$])fetch\s*\(/;
const RENDERER_MEDIA_CAPTURE_RE = /\b(?:getUserMedia|getDisplayMedia)\s*\(/;
const RENDERER_RAW_HTML_RE = /\bdangerouslySetInnerHTML\b|\.\s*innerHTML\s*=/;
const HOST_APP_HIDE_RE = /\bapp\s*\.\s*hide\s*\(/;
const POWER_SAVE_BLOCKER_RE = /\bpowerSaveBlocker\b/;
const CORE_FORBIDDEN_LAYER_RE = /^(?:\.\.?\/)*(?:\.\.\/)+(electron|renderer)\//;
const COMMENT_OR_STRING_RE = /(['"`])(?:\\.|(?!\1)[\s\S])*\1|(?:^|\s)\/\/[^\n]*|\/\*[\s\S]*?\*\//gm;
// `export * from '...'` 不带 `as` 也必须在边界扫描里被匹配到。
const STATIC_FROM_RE = /(?:^|[;\n])\s*(?:import|export)\s+(type\s+)?(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|[A-Za-z_$][\w$]*(?:\s*,\s*\{[^}]*\})?|\{([^}]*)\})\s+from\s+(['"])([^'"]+)\3/g;
const SIDE_EFFECT_IMPORT_RE = /(?:^|[;\n])\s*import\s+(['"])([^'"]+)\1/g;
const DYNAMIC_IMPORT_RE = /\b(?:import|require)\s*\(\s*(['"])([^'"]+)\1\s*\)/g;

const REGEX_PRECEDING_CHARS = new Set(['(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '~', '^', '<', '>']);
const REGEX_PRECEDING_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'instanceof', 'new']);

// 保留字符串、清空注释与正则字面量：`/['"]/` 这类正则会让纯正则版扫描器把后面的代码当成字符串。
export function stripCommentsPreservingStrings(source) {
  const out = source.split('');
  const n = source.length;
  let i = 0;
  let prev = '';
  const blank = (from, to) => {
    for (let index = from; index < to; index += 1) {
      if (out[index] !== '\n') out[index] = ' ';
    }
  };
  while (i < n) {
    const char = source[i];
    if (char === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (char === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (char === '"' || char === "'" || char === '`') {
      let cursor = i + 1;
      while (cursor < n) {
        if (source[cursor] === '\\') { cursor += 2; continue; }
        if (source[cursor] === char) { cursor += 1; break; }
        cursor += 1;
      }
      prev = char;
      i = cursor;
      continue;
    }
    if (char === '/' && (prev === '' || REGEX_PRECEDING_CHARS.has(prev) || REGEX_PRECEDING_WORDS.has(prev))) {
      let cursor = i + 1;
      let inClass = false;
      let closed = false;
      while (cursor < n) {
        const inner = source[cursor];
        if (inner === '\\') { cursor += 2; continue; }
        if (inner === '[') inClass = true;
        else if (inner === ']') inClass = false;
        else if (inner === '/' && !inClass) { closed = true; cursor += 1; break; }
        else if (inner === '\n') break;
        cursor += 1;
      }
      if (closed) {
        while (cursor < n && /[a-z]/.test(source[cursor])) cursor += 1;
        blank(i, cursor);
        prev = '/';
        i = cursor;
        continue;
      }
    }
    if (!/\s/.test(char)) {
      prev = /[\w$]/.test(char) ? source.slice(Math.max(0, i - 20), i + 1).match(/[\w$]+$/)?.[0] ?? char : char;
    }
    i += 1;
  }
  return out.join('');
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

function checkCoreTrustBoundary(relPath, source, errors) {
  const cleaned = stripCommentsPreservingStrings(source);
  const checkSpec = spec => {
    if (ELECTRON_MODULE_RE.test(spec) || CORE_FORBIDDEN_LAYER_RE.test(spec)) {
      errors.push(`${relPath} imports "${spec}"; src/core/ must remain Electron- and Renderer-free (ADR-0005).`);
    }
  };
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) checkSpec(match[4]);
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) checkSpec(match[2]);
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) checkSpec(match[2]);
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

const REGEX_PREV_CHAR_RE = /[(\[,=:!&|?;+\-*%^~\n]/;
const REGEX_PREV_WORD_RE = /\b(?:return|case|throw|typeof|void|delete|yield|await|else|do|in|of|new)$/;

function isRegexLiteralStart(source, idx) {
  let k = idx - 1;
  while (k >= 0 && (source[k] === ' ' || source[k] === '\t' || source[k] === '\r')) k -= 1;
  if (k < 0) return true;
  const ch = source[k];
  if (ch === '<') return false;
  if (REGEX_PREV_CHAR_RE.test(ch)) {
    if ((ch === '+' || ch === '-') && k > 0 && source[k - 1] === ch) return false;
    return true;
  }
  if (/[A-Za-z_$0-9]/.test(ch)) {
    return REGEX_PREV_WORD_RE.test(source.slice(Math.max(0, k - 12), k + 1));
  }
  return false;
}

function maskJsLikeSource(source) {
  const n = source.length;
  const out = new Array(n);
  const templateBraceDepths = [];
  let braceDepth = 0;

  const consumeTemplateBody = (startIdx) => {
    let i = startIdx;
    while (i < n && source[i] !== '`') {
      if (source[i] === '\\') {
        out[i] = ' ';
        i += 1;
        if (i < n) {
          out[i] = source[i] === '\n' ? '\n' : ' ';
          i += 1;
        }
        continue;
      }
      if (source[i] === '$' && source[i + 1] === '{') {
        out[i] = ' ';
        out[i + 1] = '{';
        braceDepth += 1;
        templateBraceDepths.push(braceDepth);
        return i + 1;
      }
      out[i] = source[i] === '\n' ? '\n' : ' ';
      i += 1;
    }
    if (i < n && source[i] === '`') out[i] = ' ';
    return i;
  };

  for (let i = 0; i < n; i += 1) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/') {
      while (i < n && source[i] !== '\n') {
        out[i] = ' ';
        i += 1;
      }
      if (i < n) out[i] = '\n';
      continue;
    }
    if (ch === '/' && next === '*') {
      out[i] = ' ';
      out[i + 1] = ' ';
      i += 2;
      while (i < n && !(source[i] === '*' && source[i + 1] === '/')) {
        out[i] = source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) {
        out[i] = ' ';
        out[i + 1] = ' ';
        i += 1;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out[i] = ' ';
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === '\\') {
          out[i] = ' ';
          i += 1;
          if (i < n) {
            out[i] = source[i] === '\n' ? '\n' : ' ';
            i += 1;
          }
          continue;
        }
        out[i] = source[i] === '\n' ? '\n' : ' ';
        i += 1;
      }
      if (i < n) out[i] = ' ';
      continue;
    }
    if (ch === '`') {
      out[i] = ' ';
      i = consumeTemplateBody(i + 1);
      continue;
    }
    if (ch === '/' && next !== '/' && next !== '*' && isRegexLiteralStart(source, i)) {
      out[i] = ' ';
      i += 1;
      let inCharClass = false;
      while (i < n && source[i] !== '\n') {
        if (source[i] === '\\') {
          out[i] = ' ';
          i += 1;
          if (i < n && source[i] !== '\n') {
            out[i] = ' ';
            i += 1;
          }
          continue;
        }
        if (source[i] === '[') inCharClass = true;
        else if (source[i] === ']' && inCharClass) inCharClass = false;
        else if (source[i] === '/' && !inCharClass) {
          out[i] = ' ';
          break;
        }
        out[i] = ' ';
        i += 1;
      }
      if (i < n && source[i] === '\n') out[i] = '\n';
      continue;
    }
    if (ch === '{') {
      braceDepth += 1;
      out[i] = ch;
      continue;
    }
    if (ch === '}') {
      if (templateBraceDepths.length && templateBraceDepths[templateBraceDepths.length - 1] === braceDepth) {
        templateBraceDepths.pop();
        braceDepth -= 1;
        out[i] = '}';
        i = consumeTemplateBody(i + 1);
        continue;
      }
      braceDepth -= 1;
      out[i] = ch;
      continue;
    }
    out[i] = ch;
  }
  return out.join('');
}

function findBareEffectCalls(source) {
  const masked = maskJsLikeSource(source);
  const hits = [];
  for (const match of masked.matchAll(/\b(useEffect|useLayoutEffect)\s*\(/g)) {
    const start = match.index;
    const before = masked.slice(Math.max(0, start - 20), start);
    if (/\bfunction\s+$/.test(before)) continue;
    if (/\.\s*$/.test(before) && !/\bReact\.\s*$/.test(before)) continue;
    const openIdx = start + match[0].length - 1;
    let parens = 0;
    let brackets = 0;
    let braces = 0;
    let commas = 0;
    let hasSecondArg = false;
    let closed = false;
    for (let j = openIdx; j < masked.length; j += 1) {
      const ch = masked[j];
      if (commas > 0 && parens === 1 && brackets === 0 && braces === 0 && ch !== ')' && !/\s/.test(ch)) {
        hasSecondArg = true;
      }
      if (ch === '(') parens += 1;
      else if (ch === ')') {
        parens -= 1;
        if (parens === 0) {
          closed = true;
          break;
        }
      } else if (ch === '[') brackets += 1;
      else if (ch === ']') brackets -= 1;
      else if (ch === '{') braces += 1;
      else if (ch === '}') braces -= 1;
      else if (ch === ',' && parens === 1 && brackets === 0 && braces === 0) commas += 1;
    }
    if (closed && !hasSecondArg) {
      const line = masked.slice(0, start).split('\n').length;
      hits.push({ hook: match[1], line });
    }
  }
  return hits;
}

function hasSherpaRuntimeImport(source) {
  return SHERPA_SPECIFIER_RE.test(stripCommentsPreservingStrings(source));
}

function hasMcpSdkImport(source) {
  const cleaned = stripCommentsPreservingStrings(source);
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) {
    if (MCP_SDK_MODULE_RE.test(match[4])) return true;
  }
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) {
    if (MCP_SDK_MODULE_RE.test(match[2])) return true;
  }
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) {
    if (MCP_SDK_MODULE_RE.test(match[2])) return true;
  }
  return false;
}

function collectDeclaredPackages(pkg) {
  const runtime = new Set([
    ...Object.keys(pkg?.dependencies ?? {}),
    ...Object.keys(pkg?.optionalDependencies ?? {}),
    ...Object.keys(pkg?.peerDependencies ?? {}),
  ]);
  const dev = new Set(Object.keys(pkg?.devDependencies ?? {}));
  // Electron 运行时由宿主二进制注入，按打包约定声明在 devDependencies 中。
  if (dev.has('electron')) runtime.add('electron');
  return {
    runtime,
    dev,
    all: new Set([...runtime, ...dev]),
  };
}

function extractBarePackageName(spec) {
  if (/^(?:\.|\/|@\/|node:|file:|data:|https?:)/.test(spec) || isBuiltin(spec)) return null;
  return spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
}

function findUndeclaredBareImports(source, declaredPackages) {
  const cleaned = stripCommentsPreservingStrings(source);
  const undeclared = new Set();
  const checkSpec = spec => {
    const pkgName = extractBarePackageName(spec);
    if (pkgName && !declaredPackages.has(pkgName)) undeclared.add(pkgName);
  };
  for (const match of cleaned.matchAll(STATIC_FROM_RE)) checkSpec(match[4]);
  for (const match of cleaned.matchAll(SIDE_EFFECT_IMPORT_RE)) checkSpec(match[2]);
  for (const match of cleaned.matchAll(DYNAMIC_IMPORT_RE)) checkSpec(match[2]);
  return [...undeclared].sort();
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

function findDialogPositionOverrides(source) {
  const hits = [];
  const tagRe = /<(?:Alert)?DialogContent\b/g;
  for (const match of tagRe[Symbol.matchAll](source)) {
    let i = match.index + match[0].length;
    let braceDepth = 0;
    let quote = null;
    while (i < source.length) {
      const ch = source[i];
      if (quote) {
        if (ch === '\\') { i += 2; continue; }
        if (ch === quote) quote = null;
        i += 1;
        continue;
      }
      if (ch === '"' || ch === '\'' || ch === '`') { quote = ch; i += 1; continue; }
      if (ch === '{') { braceDepth += 1; i += 1; continue; }
      if (ch === '}') { braceDepth = Math.max(0, braceDepth - 1); i += 1; continue; }
      if (ch === '>' && braceDepth === 0) break;
      i += 1;
    }
    const openingTag = source.slice(match.index, i + 1);
    const classMatch = openingTag.match(/\bclassName\s*=\s*(?:"([^"]*)"|'([^']*)'|\{\s*`([^`]*)`\s*\})/);
    const classValue = classMatch?.[1] ?? classMatch?.[2] ?? classMatch?.[3] ?? '';
    const bad = classValue.match(DIALOG_POSITION_OVERRIDE_RE);
    if (bad) hits.push(bad[1]);
  }
  return hits;
}

function findLocalMarkdownLinks(source) {
  const withoutFences = source.replace(/```[\s\S]*?```/g, '');
  const withoutCode = withoutFences.replace(/`[^`\n]*`/g, '');
  const links = [];
  for (const match of withoutCode.matchAll(/(?<!!)\[[^\]]+\]\(([^)\s]+)\)/g)) {
    const raw = match[1];
    if (/^(?:https?:|mailto:|file:|chrome:|conversation:|#)/i.test(raw)) continue;
    links.push(raw);
  }
  return links;
}

export async function checkUiGuardrails(rootDir = process.cwd()) {
  const errors = [];

  // 1. Frozen DESIGN.md color tokens in app.css & drifted colors in src/electron/*.ts
  const cssPath = join(rootDir, 'src/renderer/styles/app.css');
  if (await pathExists(cssPath)) {
    const css = await readFile(cssPath, 'utf8');
    for (const token of FROZEN_THEME_TOKENS) {
      if (!css.toUpperCase().includes(token.toUpperCase())) {
        errors.push(`src/renderer/styles/app.css is missing frozen DESIGN.md token ${token}.`);
      }
    }
  }

  for (const file of await listFiles(join(rootDir, 'src/electron'), /\.ts$/)) {
    const source = await readFile(file, 'utf8');
    if (DRIFTED_COLOR_RE.test(source)) {
      errors.push(`${toPosixRelative(rootDir, file)} contains drifted theme color (#141416, #E08A1A, or #847E75 / rgb/rgba); use #171719 / #D98416 / #948E84.`);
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
    for (const match of source.matchAll(/<ol(?:\s[^>]*)?>/g)) {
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
    if (DRIFTED_COLOR_RE.test(source)) {
      errors.push(
        `${toPosixRelative(rootDir, file)} contains drifted theme color (#141416, #E08A1A, or #847E75 / rgb/rgba); use #171719 / #D98416 / #948E84.`,
      );
    }
    if (file !== cssPath && HARDCODED_DANGER_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} contains hardcoded danger color; use semantic danger tokens.`);
    }
    if (file !== cssPath && HARDCODED_ICON_COLOR_RE.test(source)) {
      errors.push(`${relative(rootDir, file)} contains hardcoded dark-only icon hex (#8A9BB0 / #5B93D6); use var(--icon-slate) or var(--icon-blue).`);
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

  // 13. Disallow duplicate companion CSS class definitions across sibling stylesheets
  const companionClassOwners = new Map();
  for (const file of await listFiles(join(rootDir, 'src/renderer/companion'), /\.css$/)) {
    const rel = toPosixRelative(rootDir, file);
    const cleanedCss = (await readFile(file, 'utf8')).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const match of cleanedCss.matchAll(/(?:^|\n)\s*(\.(?:island|companion)-[a-z0-9-]+)\s*(?:,|(?=\{))/g)) {
      const cls = match[1];
      if (!companionClassOwners.has(cls)) companionClassOwners.set(cls, new Set());
      companionClassOwners.get(cls).add(rel);
    }
  }
  for (const [cls, owners] of companionClassOwners) {
    if (owners.size > 1) {
      errors.push(
        `Duplicate companion CSS class "${cls}" defined across multiple stylesheets (${[...owners].sort().join(', ')}); use distinct class names to avoid bundle override.`,
      );
    }
  }

  // 14. Require explicit dependency arrays on useEffect / useLayoutEffect in src/renderer
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx?$/)) {
    const rel = toPosixRelative(rootDir, file);
    const source = await readFile(file, 'utf8');
    for (const hit of findBareEffectCalls(source)) {
      errors.push(
        `${rel}:${hit.line} calls ${hit.hook}(...) without a dependency array; pass explicit dependencies (or [] for mount-only).`,
      );
    }
  }

  // 15. Disallow overriding fixed positioning on DialogContent / AlertDialogContent
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx$/)) {
    const rel = toPosixRelative(rootDir, file);
    if (rel.startsWith('src/renderer/components/ui/')) continue;
    const source = await readFile(file, 'utf8');
    for (const pos of findDialogPositionOverrides(source)) {
      errors.push(
        `${rel} overrides DialogContent fixed positioning with "${pos}"; keep built-in fixed centering so modals cannot fall off-screen.`,
      );
    }
  }

  // 16. Disallow hardcoded personal macOS signing identity in electron-builder.yml
  const builderConfigPath = join(rootDir, 'electron-builder.yml');
  if (await pathExists(builderConfigPath)) {
    const rawBuilder = await readFile(builderConfigPath, 'utf8');
    const withoutComments = rawBuilder.replace(/#[^\n]*/g, '');
    const idMatch = withoutComments.match(/^\s*identity:\s*(.+?)\s*$/m);
    if (idMatch) {
      const value = idMatch[1].replace(/^['"]|['"]$/g, '').trim();
      if (value && value !== 'null' && value !== '~') {
        errors.push(
          `electron-builder.yml hardcodes macOS signing identity "${value}"; set "identity: null" and pass -c.mac.identity=... for signed releases.`,
        );
      }
    }
  }

  // 17. Disallow combining .settings-section with space-y-* (app.css owns vertical flex gap)
  for (const file of await listFiles(join(rootDir, 'src/renderer/settings'), /\.tsx$/)) {
    const rel = toPosixRelative(rootDir, file);
    const source = await readFile(file, 'utf8');
    if (SETTINGS_SECTION_SPACE_Y_RE.test(source)) {
      errors.push(
        `${rel} combines "settings-section" with "space-y-*"; .settings-section in app.css already owns vertical gap.`,
      );
    }
  }

  // 18. Core markdown docs, ADRs, agent docs & skills must not contain broken relative local links or broken skill symlinks
  const coreDocPaths = [
    'AGENTS.md',
    'README.md',
    'PRODUCT.md',
    'DESIGN.md',
    'GLOSSARY.md',
    'CODING_STANDARDS.md',
    'tasks/todo.md',
    'docs/bugs.md',
    'docs/requirements.md',
    'docs/architecture.md',
  ].map(rel => join(rootDir, rel));
  const adrDocPaths = await listFiles(join(rootDir, 'docs/adr'), /\.md$/);
  const designDocPaths = await listFiles(join(rootDir, 'docs/design'), /\.md$/);
  const agentDocPaths = await listFiles(join(rootDir, 'docs/agents'), /\.md$/);
  const skillDocPaths = await listFiles(join(rootDir, '.agents/skills'), /\.md$/);
  for (const file of [...coreDocPaths, ...adrDocPaths, ...designDocPaths, ...agentDocPaths, ...skillDocPaths]) {
    if (!(await pathExists(file))) continue;
    const rel = toPosixRelative(rootDir, file);
    const source = await readFile(file, 'utf8');
    for (const rawTarget of findLocalMarkdownLinks(source)) {
      const cleanTarget = rawTarget.split(/[?#]/)[0];
      if (!cleanTarget) continue;
      const resolved = resolve(dirname(file), cleanTarget);
      if (!(await pathExists(resolved))) {
        errors.push(`${rel} has broken local markdown link "${rawTarget}".`);
      }
    }
  }
  for (const relSkillDir of ['.claude/skills', '.cursor/skills']) {
    const absSkillDir = join(rootDir, relSkillDir);
    if (!(await pathExists(absSkillDir))) continue;
    const entries = await readdir(absSkillDir, { withFileTypes: true });
    for (const entry of entries) {
      const full = join(absSkillDir, entry.name);
      const linkStat = await lstat(full);
      if (linkStat.isSymbolicLink() && !(await pathExists(full))) {
        errors.push(`${toPosixRelative(rootDir, full)} is a broken skill symlink; update or remove it.`);
      }
    }
  }

  // 19. Native speech runtime isolation: only src/voice/voice-worker.ts (and its bundled entry) may reference sherpa-onnx-node
  for (const file of await listFiles(join(rootDir, 'src'), CODE_EXT_RE)) {
    const rel = toPosixRelative(rootDir, file);
    if (ALLOWED_SHERPA_RUNTIME_FILES.has(rel)) continue;
    if (hasSherpaRuntimeImport(await readFile(file, 'utf8'))) {
      errors.push(`${rel} imports "sherpa-onnx-node" at runtime; only src/voice/voice-worker.ts may load the native speech runtime.`);
    }
  }
  const distElectronDir = join(rootDir, 'dist/electron');
  if (!(await pathExists(distElectronDir))) {
    // 构建前 dist/ 还不存在：显式说明跳过，而不是静默通过。
    console.log('dist/electron 尚未构建，跳过产物级 sherpa 运行时扫描（npm run build 后会再校验）');
  } else {
    for (const file of await listFiles(distElectronDir, CODE_EXT_RE)) {
      const rel = toPosixRelative(rootDir, file);
      if (ALLOWED_SHERPA_RUNTIME_FILES.has(rel)) continue;
      if (hasSherpaRuntimeImport(await readFile(file, 'utf8'))) {
        errors.push(`${rel} imports "sherpa-onnx-node" at runtime; only src/voice/voice-worker.ts may load the native speech runtime.`);
      }
    }
  }

  // 20. Voice model download manifest integrity: require real non-placeholder SHA-256 digests and positive sizeBytes
  const voiceModelsPath = join(rootDir, 'src/voice/voice-models.ts');
  if (await pathExists(voiceModelsPath)) {
    const cleaned = stripCommentsPreservingStrings(await readFile(voiceModelsPath, 'utf8'));
    const manifestMatch = cleaned.match(/\bexport\s+const\s+VOICE_MODEL_MANIFEST[^=]*=\s*\{([\s\S]*?)\n\};/);
    const manifestBody = manifestMatch?.[1] ?? '';
    const digests = [...manifestBody.matchAll(/\bsha256\s*:\s*(['"])([^'"]*)\1/g)];
    const sizes = [...manifestBody.matchAll(/\bsizeBytes\s*:\s*([0-9_]+)/g)];
    if (!manifestBody || !digests.length || digests.length !== sizes.length) {
      errors.push('src/voice/voice-models.ts VOICE_MODEL_MANIFEST must declare matching sha256 and sizeBytes for every model.');
    }
    for (const match of digests) {
      const digest = match[2];
      if (!/^[0-9a-f]{64}$/.test(digest) || /^(.)\1{63}$/.test(digest)) {
        errors.push(`src/voice/voice-models.ts has invalid or placeholder sha256 "${digest}"; pin exact 64-char hex release digest.`);
      }
    }
    for (const match of sizes) {
      const bytes = Number(match[1].replaceAll('_', ''));
      if (!Number.isSafeInteger(bytes) || bytes <= 0) {
        errors.push(`src/voice/voice-models.ts has invalid sizeBytes "${match[1]}"; expected positive integer byte size.`);
      }
    }
  }

  // 21. macOS entitlements 权限三分：主应用/子进程/原生 helper 各自最小化，且 helper 单独签名
  // 仅在真实工程（含 Swift helper 源码）中生效，避免临时夹具目录被误判。
  const entitlementsSpec = [
    { file: 'build/entitlements.mac.plist', required: ['com.apple.security.device.audio-input', 'com.apple.security.cs.allow-jit', 'com.apple.security.cs.disable-library-validation'] },
    { file: 'build/entitlements.mac.inherit.plist', required: ['com.apple.security.cs.allow-jit', 'com.apple.security.cs.disable-library-validation'] },
    { file: 'build/entitlements.helper.plist', required: ['com.apple.security.device.audio-input'] },
  ];
  const hasNativeHelper = await pathExists(join(rootDir, 'native/macos-helper/main.swift'));
  for (const spec of hasNativeHelper ? entitlementsSpec : []) {
    const path = join(rootDir, spec.file);
    if (!(await pathExists(path))) {
      errors.push(`${spec.file} is missing; macOS packaging needs the three-way entitlements split.`);
      continue;
    }
    const source = await readFile(path, 'utf8');
    if (source.includes('com.apple.security.cs.allow-unsigned-executable-memory')) {
      errors.push(`${spec.file} grants allow-unsigned-executable-memory; the app ships hardened runtime without it.`);
    }
    const keys = [...source.matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]).sort();
    const required = [...spec.required].sort();
    if (keys.join(',') !== required.join(',')) {
      errors.push(`${spec.file} must declare exactly ${required.join(', ')}; found ${keys.join(', ') || 'none'}.`);
    }
  }
  if (hasNativeHelper && await pathExists(builderConfigPath)) {
    const rawBuilder = await readFile(builderConfigPath, 'utf8');
    const withoutComments = rawBuilder.replace(/#[^\n]*/g, '');
    if (!/^\s*entitlementsInherit:\s*build\/entitlements\.mac\.inherit\.plist\s*$/m.test(withoutComments)) {
      errors.push('electron-builder.yml must point entitlementsInherit at build/entitlements.mac.inherit.plist.');
    }
    if (!/^\s*sign:\s*\.?\/?scripts\/mac-sign\.mjs\s*$/m.test(withoutComments)) {
      errors.push('electron-builder.yml must route macOS signing through scripts/mac-sign.mjs so the native helper gets its own entitlements.');
    }
    for (const pattern of ['!dist/native/**', '!**/.DS_Store']) {
      if (!withoutComments.includes(pattern)) {
        errors.push(`electron-builder.yml files must exclude "${pattern}" from the asar payload.`);
      }
    }
  }
  if (hasNativeHelper && !(await pathExists(join(rootDir, 'scripts/mac-sign.mjs')))) {
    errors.push('scripts/mac-sign.mjs is missing; the native helper cannot be signed with its own entitlements.');
  }

  // 22. Declared dependencies: every non-builtin bare import in src/ and scripts/ must exist in package.json
  // (`src/` only allows runtime dependencies plus `electron`; `scripts/` may also use devDependencies)
  const packageJsonPath = join(rootDir, 'package.json');
  if (await pathExists(packageJsonPath)) {
    const pkg = JSON.parse(await readFile(packageJsonPath, 'utf8'));
    const declared = collectDeclaredPackages(pkg);
    const scopes = [
      { dir: 'src', allowed: declared.runtime, allowDevDeps: false },
      { dir: 'scripts', allowed: declared.all, allowDevDeps: true },
    ];
    for (const { dir, allowed, allowDevDeps } of scopes) {
      for (const file of await listFiles(join(rootDir, dir), CODE_EXT_RE)) {
        const rel = toPosixRelative(rootDir, file);
        const source = await readFile(file, 'utf8');
        for (const pkgName of findUndeclaredBareImports(source, allowed)) {
          if (!allowDevDeps && declared.dev.has(pkgName)) {
            errors.push(
              `${rel} imports devDependency "${pkgName}" in src/; move it to dependencies or keep dev tooling in scripts/ and test/.`,
            );
          } else {
            errors.push(
              `${rel} imports undeclared package "${pkgName}"; declare it in package.json or resolve through an explicit declared dependency.`,
            );
          }
        }
      }
    }
  }

  // 23. Wave 3: production prompts and storage write path must not reintroduce the retired Browser Agent identity.
  for (const dir of ['src/renderer', 'src/pi', 'src/core', 'src/electron']) {
    for (const file of await listFiles(join(rootDir, dir), CODE_EXT_RE)) {
      const source = await readFile(file, 'utf8');
      const cleaned = stripCommentsPreservingStrings(source);
      if (/Browser Agent/.test(cleaned)) {
        errors.push(`${toPosixRelative(rootDir, file)} hardcodes the retired "Browser Agent" identity; only the storage layer may read it for legacy snapshots.`);
      }
    }
  }
  const workspaceStorePath = join(rootDir, 'src/storage/workspace-store.ts');
  if (await pathExists(workspaceStorePath)) {
    const cleaned = stripCommentsPreservingStrings(await readFile(workspaceStorePath, 'utf8'));
    if (/\b(?:BROWSER_AGENT_NAME|BROWSER_AGENT_TOOL_IDS|BROWSER_AGENT_INSTRUCTIONS|BROWSER_AGENT_SKILL_IDS)\b/.test(cleaned) || /Browser Agent/.test(cleaned)) {
      errors.push('src/storage/workspace-store.ts writes retired Browser Agent identity/tools/instructions; use WALLA_AGENT_NAME, TASK_AGENT_INSTRUCTIONS, TASK_AGENT_TOOL_IDS and TASK_SKILL_IDS (keep legacy names read-only in workspace-contract.ts).');
    }
  }

  // 24. Wave 3: TaskDetail/HomeDetail runs are newest-first (ORDER BY rowid DESC); disallow .runs.at(-1).
  for (const file of await listFiles(join(rootDir, 'src'), CODE_EXT_RE)) {
    const rel = toPosixRelative(rootDir, file);
    const masked = maskJsLikeSource(await readFile(file, 'utf8'));
    if (RUNS_AT_LAST_RE.test(masked)) {
      errors.push(`${rel} reads .runs.at(-1); runs are newest-first (ORDER BY rowid DESC), so use runs[0] for the latest run.`);
    }
  }

  // 25. Wave 3: src/web/ must route outbound HTTP through the SSRF-pinned transport, never raw globalThis.fetch or bare fetch(...).
  for (const file of await listFiles(join(rootDir, 'src/web'), CODE_EXT_RE)) {
    const rel = toPosixRelative(rootDir, file);
    const masked = maskJsLikeSource(await readFile(file, 'utf8'));
    if (RAW_WEB_FETCH_RE.test(masked)) {
      errors.push(`${rel} calls raw globalThis.fetch / bare fetch(...); route outbound web requests through the SSRF-pinned transport.`);
    }
  }

  // 26. Core guardrail test-suite anti-regression lock: prevent silent deletion of contract tests or anchors
  const isFullRepo = (await pathExists(join(rootDir, 'scripts/check-ui-guardrails.mjs')))
    && (await pathExists(join(rootDir, 'scripts/check-pi-sdk.mjs')));
  for (const spec of CORE_GUARDRAIL_TEST_SPECS) {
    const fullPath = join(rootDir, spec.file);
    if (!(await pathExists(fullPath))) {
      if (isFullRepo) {
        errors.push(`${spec.file} is missing; core guardrail test suites cannot be deleted.`);
      }
      continue;
    }
    const cleaned = stripCommentsPreservingStrings(await readFile(fullPath, 'utf8'));
    const testCount = [...cleaned.matchAll(/(?:^|\n)\s*test\s*\(/g)].length;
    if (testCount < spec.minTests) {
      errors.push(
        `${spec.file} declares only ${testCount} test cases (minimum ${spec.minTests}); do not delete core guardrail tests.`,
      );
    }
    for (const anchor of spec.anchors) {
      if (!cleaned.includes(anchor)) {
        errors.push(
          `${spec.file} is missing required guardrail regression coverage for "${anchor}"; do not delete core contract assertions.`,
        );
      }
    }
  }

  // 27. Native Swift helper sources must remain pure ASCII to avoid swiftc 6.2 chained-fixups failures on non-ASCII strings/comments.
  for (const file of await listFiles(join(rootDir, 'native/macos-helper'), /\.swift$/)) {
    const rel = toPosixRelative(rootDir, file);
    const source = await readFile(file, 'utf8');
    if (/[^\x00-\x7f]/.test(source)) {
      errors.push(`${rel} contains non-ASCII characters; keep native/macos-helper/*.swift pure ASCII and localize user messages in TypeScript.`);
    }
  }

  // 28. Renderer voice/media privacy (ADR-0004): disallow getUserMedia / getDisplayMedia in src/renderer
  // 29. Renderer raw HTML ban (DESIGN.md §4.8): disallow dangerouslySetInnerHTML / innerHTML = in src/renderer
  for (const file of await listFiles(join(rootDir, 'src/renderer'), /\.tsx?$/)) {
    const rel = toPosixRelative(rootDir, file);
    const masked = maskJsLikeSource(await readFile(file, 'utf8'));
    if (RENDERER_MEDIA_CAPTURE_RE.test(masked)) {
      errors.push(`${rel} calls getUserMedia/getDisplayMedia; audio and screen capture are host-owned (ADR-0004).`);
    }
    if (RENDERER_RAW_HTML_RE.test(masked)) {
      errors.push(`${rel} uses raw HTML injection (dangerouslySetInnerHTML / innerHTML); use SafeMarkdown or structured JSX.`);
    }
  }

  // 30. Dual-window macOS focus discipline (ADR-0001): disallow app.hide() in src/electron
  for (const file of await listFiles(join(rootDir, 'src/electron'), /\.ts$/)) {
    const rel = toPosixRelative(rootDir, file);
    const masked = maskJsLikeSource(await readFile(file, 'utf8'));
    if (HOST_APP_HIDE_RE.test(masked)) {
      errors.push(`${rel} calls app.hide(); hide individual windows instead to preserve macOS dual-window focus (ADR-0001).`);
    }
  }

  // 31. Core module isolation (ADR-0005): src/core/ must never import electron, src/electron/, or src/renderer/ (runtime or type-only)
  for (const file of await listFiles(join(rootDir, 'src/core'), /\.tsx?$/)) {
    const rel = toPosixRelative(rootDir, file);
    const source = await readFile(file, 'utf8');
    checkCoreTrustBoundary(rel, source, errors);
  }

  // 32. Local-first sleep discipline (ADR-0005): disallow powerSaveBlocker anywhere in src/
  for (const file of await listFiles(join(rootDir, 'src'), CODE_EXT_RE)) {
    const rel = toPosixRelative(rootDir, file);
    const masked = maskJsLikeSource(await readFile(file, 'utf8'));
    if (POWER_SAVE_BLOCKER_RE.test(masked)) {
      errors.push(`${rel} references powerSaveBlocker; WALLA must never block macOS lid-close sleep (ADR-0005).`);
    }
  }

  // 33. MCP SDK isolation: @modelcontextprotocol/sdk may only be imported from src/mcp/ (main process)
  for (const file of await listFiles(join(rootDir, 'src'), CODE_EXT_RE)) {
    const rel = toPosixRelative(rootDir, file);
    if (rel.startsWith(MCP_SDK_ALLOWED_PREFIX)) continue;
    if (hasMcpSdkImport(await readFile(file, 'utf8'))) {
      errors.push(
        `${rel} imports "@modelcontextprotocol/sdk"; only src/mcp/ may load the MCP SDK. Renderer, Pi and Core must stay SDK-free.`,
      );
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
