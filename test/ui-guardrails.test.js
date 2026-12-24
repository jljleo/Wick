import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUiGuardrails } from '../scripts/check-ui-guardrails.mjs';

const frozenTheme = `
:root {
  --bg-app: #101216; --accent-solid: #E7EDF7; --text-muted: #A7B0BF; --focus-ring: #91BCFF;
  --icon-slate: #ADB7C7; --icon-blue: #95B6E8;
  --danger-solid: #B82E3F; --danger-soft: rgba(1,1,1,0); --danger-border: rgba(1,1,1,0);
  --shadow-control: none; --shadow-card: none; --shadow-composer: none; --shadow-popover: none;
}
[data-theme="light"] {
  --bg-app: #F9FAFC; --accent-solid: #1C2431; --text-muted: #515D70; --focus-ring: #3366B0;
}
`;

test('灵动岛详情与急停片使用可读性主题令牌', () => {
  const css = readFileSync('src/renderer/companion/island-cards.css', 'utf8');
  assert.match(css, /\.island-card-detail\s*\{[^}]*color: var\(--text-muted\)/);
  assert.match(css, /\.island-stop-chip\s*\{[^}]*border-color: var\(--danger-border\)[^}]*background: var\(--danger-soft\)/);
});

function relativeLuminance(hex) {
  const channels = [hex.slice(1, 3), hex.slice(3, 5), hex.slice(5, 7)]
    .map(value => Number.parseInt(value, 16) / 255)
    .map(value => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foreground, background) {
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort((a, b) => b - a);
  return (lighter + 0.05) / (darker + 0.05);
}

test('浅色主题主按钮与强调文字满足 WCAG AA 4.5:1', () => {
  const css = readFileSync('src/renderer/styles/app.css', 'utf8');
  const lightBlock = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const token = name => lightBlock.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
  const foreground = token('accent-foreground');
  const background = token('bg-app');
  const solid = token('accent-solid');
  const hover = token('accent-hover');
  const text = token('accent-text');
  assert.ok(foreground && background && solid && hover && text, 'light theme accent tokens must be present');
  assert.ok(contrastRatio(solid, foreground) >= 4.5, `accent-solid ${solid} on accent-foreground ${foreground} is ${contrastRatio(solid, foreground).toFixed(2)}:1`);
  assert.ok(contrastRatio(hover, foreground) >= 4.5, `accent-hover ${hover} on accent-foreground ${foreground} is ${contrastRatio(hover, foreground).toFixed(2)}:1`);
  assert.ok(contrastRatio(text, background) >= 4.5, `accent-text ${text} on bg-app ${background} is ${contrastRatio(text, background).toFixed(2)}:1`);
});

test('设置导航图标令牌 --icon-slate / --icon-blue 在深浅双主题侧栏上满足 WCAG AA 4.5:1', () => {
  const css = readFileSync('src/renderer/styles/app.css', 'utf8');
  const darkBlock = css.match(/:root,[\s\S]*?\{([\s\S]*?)\}/)?.[1] ?? '';
  const lightBlock = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\}/)?.[1] ?? '';
  const readToken = (block, name) => block.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
  for (const [label, block] of [['dark', darkBlock], ['light', lightBlock]]) {
    const sidebar = readToken(block, 'bg-sidebar');
    const slate = readToken(block, 'icon-slate');
    const blue = readToken(block, 'icon-blue');
    assert.ok(sidebar && slate && blue, `${label} theme must define --bg-sidebar, --icon-slate, and --icon-blue`);
    assert.ok(contrastRatio(slate, sidebar) >= 4.5, `${label} --icon-slate ${slate} on ${sidebar} is ${contrastRatio(slate, sidebar).toFixed(2)}:1`);
    assert.ok(contrastRatio(blue, sidebar) >= 4.5, `${label} --icon-blue ${blue} on ${sidebar} is ${contrastRatio(blue, sidebar).toFixed(2)}:1`);
  }
});

test('深浅主题正文、状态和焦点在常用表面保持可读，主操作与焦点分色', () => {
  const css = readFileSync('src/renderer/styles/app.css', 'utf8');
  for (const [theme, block] of [
    ['dark', css.match(/:root,[\s\S]*?\{([\s\S]*?)\}/)?.[1]],
    ['light', css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\}/)?.[1]],
  ]) {
    const token = name => {
      const color = block?.match(new RegExp(`--${name}:\\s*(#[0-9A-Fa-f]{6})`))?.[1];
      assert.ok(color, `${theme} missing --${name}`);
      return color;
    };
    assert.notEqual(token('accent-solid'), token('focus-ring'));
    for (const surface of ['bg-app', 'bg-sidebar', 'bg-card', 'bg-elevated', 'bg-hover']) {
      for (const ink of ['text-primary', 'text-secondary', 'text-muted', 'accent-text', 'status-green', 'status-amber', 'status-red', 'focus-ring']) {
        const ratio = contrastRatio(token(ink), token(surface));
        assert.ok(ratio >= (ink === 'focus-ring' ? 3 : 4.5), `${theme} ${ink} on ${surface}: ${ratio.toFixed(2)}:1`);
      }
    }
    for (const fill of ['accent-solid', 'accent-hover', 'danger-solid', 'danger-hover']) {
      const foreground = fill.startsWith('accent') ? 'accent-foreground' : 'danger-foreground';
      assert.ok(contrastRatio(token(foreground), token(fill)) >= 4.5, `${theme} ${foreground} on ${fill}`);
    }
  }
});

test('UI 护栏不能把其他用途的冷蓝误认为焦点令牌', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-theme-'));
  try {
    await mkdir(join(root, 'src/renderer/styles'), { recursive: true });
    await writeFile(join(root, 'src/renderer/styles/app.css'), frozenTheme.replace('--focus-ring:', '--other:'));
    const result = await checkUiGuardrails(root);
    assert.match(result.errors.join('\n'), /missing frozen theme token --focus-ring: #91BCFF/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('当前仓库通过 UI 护栏与可移植性检查', async () => {
  const result = await checkUiGuardrails(process.cwd());
  assert.deepEqual(result, { ok: true, errors: [] });
});

test('UI 护栏脚本拦截色值漂移、非 4px 栅格、未命名 group、缺序号列表与个人路径', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-ui-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/styles'), { recursive: true });
    await mkdir(join(root, 'src/renderer/components/ui'), { recursive: true });
    await mkdir(join(root, 'src/renderer/components/ai-elements'), { recursive: true });
    await mkdir(join(root, 'src/electron'), { recursive: true });

    await writeFile(
      join(root, 'src/renderer/styles/app.css'),
      ':root { --bg: #141416; --light: #F9FAFC; --accent: #E08A1A; --accent-l: #1C2431; font-size: 13px; }\n',
    );
    await writeFile(join(root, 'src/electron/main.ts'), 'const bg = "#141416";\n');
    await writeFile(join(root, 'src/electron/host-app.ts'), 'const accent = "#E08A1A";\n');
    await writeFile(join(root, 'src/renderer/components/ui/bad.tsx'), 'export const Bad = () => <div className="px-2.5 text-[13px] rounded-md max-w-[760px] bg-[rgba(240,110,123,0.12)]" />;\n');
    await writeFile(
      join(root, 'src/renderer/components/ai-elements/bad-card.tsx'),
      'export const Card = () => <div className="group"><button className="group-hover:opacity-100" /></div>;\n',
    );
    await writeFile(
      join(root, 'src/renderer/ListView.tsx'),
      'export const List = () => <ol className="m-0 pl-5"><li>a</li></ol>;\n',
    );
    await writeFile(join(root, 'AGENTS.md'), 'See /Users/alice/home-repo/DESIGN.md\n');

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    assert.match(result.errors.join('\n'), /missing frozen theme token --bg-app: #101216/);
    assert.match(result.errors.join('\n'), /app\.css contains drifted theme color/);
    assert.match(result.errors.join('\n'), /main\.ts contains drifted theme color/);
    assert.match(result.errors.join('\n'), /host-app\.ts contains drifted theme color/);
    assert.match(result.errors.join('\n'), /off-grid \*-2\.5 spacing/);
    assert.match(result.errors.join('\n'), /unnamed Tailwind group class/);
    assert.match(result.errors.join('\n'), /<ol> without explicit list-decimal or list-none/);
    assert.match(result.errors.join('\n'), /machine-specific absolute home path/);
    assert.match(result.errors.join('\n'), /off-ramp font size 13px/);
    assert.match(result.errors.join('\n'), /off-ramp CSS font size 13px/);
    assert.match(result.errors.join('\n'), /hardcoded danger color/);
    assert.match(result.errors.join('\n'), /legacy radius/);
    assert.match(result.errors.join('\n'), /legacy 740\/760px content width/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本放行共享契约 import type 并拦截 Renderer 越界导入', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-renderer-boundary-'));
  try {
    await mkdir(join(root, 'src/renderer/styles'), { recursive: true });
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/styles/app.css'),
      frozenTheme,
    );
    await writeFile(
      join(root, 'src/renderer/lib-ok.ts'),
      [
        "import type { WickApi } from '../electron/contract.ts';",
        "import type { ScreenSettings } from '../../screen/screen-contract.ts';",
        'import type {',
        '  TaskDetail,',
        '  TaskSummary,',
        "} from '../../storage/workspace-contract.ts';",
        'export type { WickApi, ScreenSettings, TaskDetail, TaskSummary };',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/renderer/workbench/bad-imports.tsx'),
      [
        "import fs from 'node:fs';",
        "import { ipcRenderer } from 'electron';",
        "import type { Workbench } from '../../core/workbench.ts';",
        "import { Store } from '../../storage/store.ts';",
        "import { ScreenCapability } from '../../screen/screen-capability.ts';",
        "import { DesktopCapability } from '../../desktop/desktop-capability.ts';",
        "export async function loadPi() { return import('../../pi/pi-host.ts'); }",
      ].join('\n'),
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    assert.equal(result.errors.some(e => e.includes('lib-ok.ts')), false, `unexpected error for valid type imports: ${result.errors.join('\n')}`);
    const joined = result.errors.join('\n');
    assert.match(joined, /restricted host\/Node module "node:fs"/);
    assert.match(joined, /restricted host\/Node module "electron"/);
    assert.match(joined, /imports core module type "\.\.\/\.\.\/core\/workbench\.ts"/);
    assert.match(joined, /runtime cross-layer import "\.\.\/\.\.\/storage\/store\.ts"/);
    assert.match(joined, /runtime cross-layer import "\.\.\/\.\.\/screen\/screen-capability\.ts"/);
    assert.match(joined, /restricted dynamic import\/require "\.\.\/\.\.\/pi\/pi-host\.ts"/);
    assert.match(joined, /runtime cross-layer import "\.\.\/\.\.\/desktop\/desktop-capability\.ts"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本隔离 Electron 运行时导入并拦截 import.meta.url.pathname', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-host-guardrails-'));
  try {
    await mkdir(join(root, 'src/electron'), { recursive: true });
    await mkdir(join(root, 'src/pi'), { recursive: true });
    await mkdir(join(root, 'src/core'), { recursive: true });
    await mkdir(join(root, 'scripts'), { recursive: true });
    await writeFile(
      join(root, 'src/electron/main.ts'),
      [
        "import { app } from 'electron';",
        "import { fileURLToPath } from 'node:url';",
        "export const workerPath = fileURLToPath(new URL('./worker.mjs', import.meta.url));",
        'void app;',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/preload.ts'),
      "import { contextBridge } from 'electron';\nvoid contextBridge;\n",
    );
    await writeFile(
      join(root, 'src/pi/pi-control-worker.ts'),
      "import { net } from 'electron';\nvoid net;\n",
    );
    await writeFile(
      join(root, 'src/electron/host-app.ts'),
      [
        "import type { IpcMainInvokeEvent } from 'electron';",
        "import { shell } from 'electron';",
        'export type EventAlias = IpcMainInvokeEvent;',
        'void shell;',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/host-type-only.ts'),
      "import type { IpcMainInvokeEvent } from 'electron';\nexport type OnlyType = IpcMainInvokeEvent;\n",
    );
    await writeFile(
      join(root, 'src/core/bad-electron.ts'),
      "export async function probe() { return import('electron'); }\n",
    );
    await writeFile(
      join(root, 'scripts/bad-url.mjs'),
      "export const p = new URL('./pi-worker.mjs', import.meta.url).pathname;\n",
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.equal(result.errors.some(e => e.includes('main.ts')), false, joined);
    assert.equal(result.errors.some(e => e.includes('preload.ts')), false, joined);
    assert.equal(result.errors.some(e => e.includes('pi-control-worker.ts')), false, joined);
    assert.equal(result.errors.some(e => e.includes('host-type-only.ts')), false, joined);
    assert.match(joined, /src\/electron\/host-app\.ts has runtime import of "electron"/);
    assert.match(joined, /src\/core\/bad-electron\.ts has runtime import of "electron"/);
    assert.match(joined, /scripts\/bad-url\.mjs reads \.pathname on URL\(import\.meta\.url\)/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本仅允许 src/renderer/components/ui/ 直接导入 @radix-ui/*', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-radix-boundary-'));
  try {
    await mkdir(join(root, 'src/renderer/components/ui'), { recursive: true });
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/components/ui/popover.tsx'),
      "import * as PopoverPrimitive from '@radix-ui/react-popover';\nexport const Popover = PopoverPrimitive.Root;\n",
    );
    await writeFile(
      join(root, 'src/renderer/workbench/bad-radix.tsx'),
      "import * as Popover from '@radix-ui/react-popover';\nexport const Bad = Popover.Root;\n",
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.equal(result.errors.some(e => e.includes('components/ui/popover.tsx')), false, joined);
    assert.match(joined, /src\/renderer\/workbench\/bad-radix\.tsx directly imports "@radix-ui\/\*"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本拦截遗漏非预览设置页烟测与无用 ui/index 导出桶', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-smoke-barrel-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/settings'), { recursive: true });
    await mkdir(join(root, 'src/renderer/components/ui'), { recursive: true });
    await mkdir(join(root, 'scripts'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/settings/SettingsView.tsx'),
      [
        "const groups = [{ title: '基础', items: [{ id: 'screen', label: '按需看屏' }] }];",
        "export function SettingsView(section: string) { return section === 'screen' ? null : null; }",
      ].join('\n'),
    );
    await writeFile(
      join(root, 'scripts/ui-smoke.mjs'),
      "export const items = [['模型与用量', 'settings-models']];\n",
    );
    await writeFile(
      join(root, 'src/renderer/components/ui/index.ts'),
      "export * from './button.tsx';\n",
    );

    const missing = await checkUiGuardrails(root);
    assert.equal(missing.ok, false);
    const joined = missing.errors.join('\n');
    assert.match(joined, /scripts\/ui-smoke\.mjs is missing settings smoke coverage for active section "按需看屏" \(screen\)/);
    assert.match(joined, /src\/renderer\/components\/ui\/index\.ts is an unused UI barrel file/);

    await writeFile(
      join(root, 'scripts/ui-smoke.mjs'),
      "export const items = [['按需看屏', 'settings-screen']];\n",
    );
    await rm(join(root, 'src/renderer/components/ui/index.ts'));
    const fixed = await checkUiGuardrails(root);
    assert.deepEqual(fixed, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本拦截全 Renderer 色值漂移、伴侣 CSS 重名类与无依赖数组 Effect', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-wave1-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/companion'), { recursive: true });
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await writeFile(join(root, 'src/renderer/companion/a.css'), '.island-icon-button { width: 28px; }\n');
    await writeFile(join(root, 'src/renderer/companion/b.css'), '.island-icon-button { width: 24px; color: #847E75; }\n');
    await writeFile(
      join(root, 'src/renderer/workbench/bad-effects.tsx'),
      [
        "import { useEffect, useLayoutEffect } from 'react';",
        'export function Bad({ value }: { value: string }) {',
        "  useEffect(() => { const re = /['\"`(]/; void re; });",
        '  useLayoutEffect(() => { const slash = /\\//; void slash; });',
        '  useEffect(() => { const fence = /```[^\\n]*\\n?/g; void fence; }, []);',
        '  useEffect(() => { void value; }, [value]);',
        '  return <div className="bg-[#141416]">{value}</div>;',
        '}',
      ].join('\n'),
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /src\/renderer\/companion\/b\.css contains drifted theme color/);
    assert.match(joined, /src\/renderer\/workbench\/bad-effects\.tsx contains drifted theme color/);
    assert.match(joined, /Duplicate companion CSS class "\.island-icon-button" defined across multiple stylesheets/);
    assert.match(joined, /src\/renderer\/workbench\/bad-effects\.tsx:3 calls useEffect\(\.\.\.\) without a dependency array/);
    assert.match(joined, /src\/renderer\/workbench\/bad-effects\.tsx:4 calls useLayoutEffect\(\.\.\.\) without a dependency array/);
    assert.doesNotMatch(joined, /bad-effects\.tsx:5/);
    assert.doesNotMatch(joined, /bad-effects\.tsx:6/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本拦截 Dialog 定位覆盖、硬编码签名证书、设置页重复 space-y 与核心文档死链', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-retro-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/settings'), { recursive: true });
    await mkdir(join(root, 'docs'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/App.tsx'),
      'export function App() { return <DialogContent className="relative h-80" onEscapeKeyDown={e => e.preventDefault()} />; }\n',
    );
    await writeFile(
      join(root, 'src/renderer/settings/BadSection.tsx'),
      'export function BadSection() { return <section className="settings-section space-y-8"><h1 className="m-0">设置</h1></section>; }\n',
    );
    await writeFile(
      join(root, 'electron-builder.yml'),
      'mac:\n  identity: B5255F8173CB8F16E46BE173A0F783B6E473E9A6\n',
    );
    await writeFile(
      join(root, 'docs/requirements.md'),
      '参见 [不存在的文档](./missing-doc.md) 与 [外链](https://example.com)。\n',
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/renderer\/App\.tsx overrides DialogContent fixed positioning with "relative"/);
    assert.match(joined, /electron-builder\.yml hardcodes macOS signing identity/);
    assert.match(joined, /src\/renderer\/settings\/BadSection\.tsx combines "settings-section" with "space-y-\*"/);
    assert.match(joined, /docs\/requirements\.md has broken local markdown link "\.\/missing-doc\.md"/);

    await writeFile(
      join(root, 'src/renderer/App.tsx'),
      'export function App() { return <DialogContent className="h-80 w-96" onEscapeKeyDown={e => e.preventDefault()} />; }\n',
    );
    await writeFile(
      join(root, 'src/renderer/settings/BadSection.tsx'),
      'export function BadSection() { return <section className="settings-section"><h1 className="m-0">设置</h1></section>; }\n',
    );
    await writeFile(join(root, 'electron-builder.yml'), 'mac:\n  identity: null\n');
    await writeFile(join(root, 'docs/existing.md'), '# ok\n');
    await writeFile(join(root, 'docs/requirements.md'), '参见 [有效文档](./existing.md#section)。\n');

    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本允许 Renderer 仅以 import type 引用 voice 契约并拦截运行时越界', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-renderer-voice-boundary-'));
  try {
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/workbench/bad-voice-imports.tsx'),
      [
        "import type { VoiceStateSnapshot } from '../../voice/voice-contract.ts';",
        "import { VoicePreferences } from '../../voice/voice-preferences.ts';",
        "export async function loadVoice() { return import('../../voice/voice-service.ts'); }",
        'export type Snapshot = VoiceStateSnapshot;',
        'void VoicePreferences;',
      ].join('\n'),
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.equal(
      result.errors.some(error => error.includes('voice-contract.ts')),
      false,
      `type-only voice contract import must be allowed: ${joined}`,
    );
    assert.match(joined, /runtime cross-layer import "\.\.\/\.\.\/voice\/voice-preferences\.ts"/);
    assert.match(joined, /restricted dynamic import\/require "\.\.\/\.\.\/voice\/voice-service\.ts"/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本仅允许 voice-worker 加载 sherpa-onnx-node 原生运行时', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-sherpa-isolation-'));
  try {
    await mkdir(join(root, 'src/electron'), { recursive: true });
    await mkdir(join(root, 'src/core'), { recursive: true });
    await mkdir(join(root, 'src/voice'), { recursive: true });
    await mkdir(join(root, 'src/screen'), { recursive: true });
    await mkdir(join(root, 'dist/electron'), { recursive: true });
    await writeFile(
      join(root, 'src/voice/voice-worker.ts'),
      "const runtime = requireNative('sherpa-onnx-node');\n",
    );
    await writeFile(
      join(root, 'src/core/bad-voice.ts'),
      "const runtime = require('sherpa-onnx-node');\nvoid runtime;\n",
    );
    await writeFile(
      join(root, 'src/electron/bad-voice.ts'),
      "export async function loadRuntime() { return import('sherpa-onnx-node'); }\n",
    );
    await writeFile(
      join(root, 'src/voice/voice-service.ts'),
      "import sherpa from 'sherpa-onnx-node';\nvoid sherpa;\n",
    );
    await writeFile(
      join(root, 'src/screen/bad-screen.ts'),
      "const mod = require('sherpa-onnx-node');\nvoid mod;\n",
    );
    await writeFile(
      join(root, 'dist/electron/main.mjs'),
      "import { createRequire } from 'node:module';\ncreateRequire(import.meta.url)('sherpa-onnx-node');\n",
    );
    await writeFile(
      join(root, 'dist/electron/voice-worker.mjs'),
      "const runtime = requireNative('sherpa-onnx-node');\n",
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.equal(result.errors.some(error => error.startsWith('src/voice/voice-worker.ts')), false, joined);
    assert.equal(result.errors.some(error => error.startsWith('dist/electron/voice-worker.mjs')), false, joined);
    assert.match(joined, /src\/core\/bad-voice\.ts imports "sherpa-onnx-node" at runtime/);
    assert.match(joined, /src\/electron\/bad-voice\.ts imports "sherpa-onnx-node" at runtime/);
    assert.match(joined, /src\/voice\/voice-service\.ts imports "sherpa-onnx-node" at runtime/);
    assert.match(joined, /src\/screen\/bad-screen\.ts imports "sherpa-onnx-node" at runtime/);
    assert.match(joined, /dist\/electron\/main\.mjs imports "sherpa-onnx-node" at runtime/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本拦截语音模型清单占位 sha256 或零字节大小', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-voice-manifest-guard-'));
  try {
    await mkdir(join(root, 'src/voice'), { recursive: true });
    await writeFile(
      join(root, 'src/voice/voice-models.ts'),
      [
        'export const VOICE_MODEL_MANIFEST = {',
        "  'vad-silero': {",
        "    id: 'vad-silero',",
        '    sizeBytes: 0,',
        "    sha256: 'placeholder-sha256',",
        '  },',
        "  'stt-sensevoice-int8': {",
        "    id: 'stt-sensevoice-int8',",
        '    sizeBytes: 123_456,',
        `    sha256: '${'0'.repeat(64)}',`,
        '  },',
        '};',
      ].join('\n'),
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /placeholder sha256 "placeholder-sha256"/);
    assert.match(joined, /placeholder sha256 "0{64}"/);
    assert.match(joined, /invalid sizeBytes "0"/);

    await writeFile(
      join(root, 'src/voice/voice-models.ts'),
      [
        'export const VOICE_MODEL_MANIFEST = {',
        "  'vad-silero': {",
        "    id: 'vad-silero',",
        '    sizeBytes: 643_854,',
        "    sha256: '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6',",
        '  },',
        '};',
      ].join('\n'),
    );
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('S10-2 & S10-6：macOS 权限三分、helper 单独签名与 asar 去重', async () => {
  const { readFile } = await import('node:fs/promises');
  const plistKeys = async file => [...(await readFile(join(process.cwd(), file), 'utf8')).matchAll(/<key>([^<]+)<\/key>/g)].map(match => match[1]);
  assert.deepEqual(await plistKeys('build/entitlements.mac.plist'), [
    'com.apple.security.device.audio-input',
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.disable-library-validation',
  ]);
  assert.deepEqual(await plistKeys('build/entitlements.mac.inherit.plist'), [
    'com.apple.security.cs.allow-jit',
    'com.apple.security.cs.disable-library-validation',
  ]);
  assert.deepEqual(await plistKeys('build/entitlements.helper.plist'), ['com.apple.security.device.audio-input']);

  const builder = await readFile(join(process.cwd(), 'electron-builder.yml'), 'utf8');
  assert.match(builder, /entitlements: build\/entitlements\.mac\.plist/);
  assert.match(builder, /entitlementsInherit: build\/entitlements\.mac\.inherit\.plist/);
  assert.match(builder, /sign: \.\/scripts\/mac-sign\.mjs/);
  assert.match(builder, /identity: null/);
  assert.match(builder, /!dist\/native\/\*\*/);
  assert.match(builder, /!\*\*\/\.DS_Store/);
});

test('S10-2：wrapOptionsForFile 只为原生 helper 注入麦克风权限', async () => {
  const { wrapOptionsForFile } = await import('../scripts/mac-sign.mjs');
  const optionsForFile = wrapOptionsForFile(filePath => ({ entitlements: `base:${filePath}` }), '/tmp/helper.plist');
  const app = 'release/mac-arm64/Wick.app/Contents/MacOS/Wick';
  const framework = 'release/mac-arm64/Wick.app/Contents/Frameworks/Electron Framework.framework/Electron Framework';
  const helper = 'release/mac-arm64/Wick.app/Contents/Resources/native/wick-helper';
  assert.deepEqual(optionsForFile(app), { entitlements: `base:${app}` });
  assert.deepEqual(optionsForFile(framework), { entitlements: `base:${framework}` });
  assert.deepEqual(optionsForFile(helper), { entitlements: '/tmp/helper.plist', hardenedRuntime: true });
  const withHelper = wrapOptionsForFile(undefined, '/tmp/helper.plist')(helper);
  assert.deepEqual(withHelper, { entitlements: '/tmp/helper.plist', hardenedRuntime: true });
});

test('D4：mac-sign 从显式声明依赖解析 signAsync 且不依赖隐式顶层 import', async () => {
  const { resolveSignAsync } = await import('../scripts/mac-sign.mjs');
  assert.equal(typeof resolveSignAsync, 'function');
  assert.equal(typeof resolveSignAsync(), 'function');
});

test('Rule 22：UI 护栏拦截 src/ 与 scripts/ 中未在 package.json 声明的裸包导入', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-undeclared-import-'));
  try {
    await mkdir(join(root, 'src/electron'), { recursive: true });
    await mkdir(join(root, 'scripts'), { recursive: true });
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        name: 'fixture',
        dependencies: { zod: '^4.0.0' },
        devDependencies: { electron: '^44.0.0', vitest: '^5.0.0' },
      }),
    );
    await writeFile(
      join(root, 'src/ok.ts'),
      [
        "import { z } from 'zod';",
        "import { readFile } from 'node:fs/promises';",
        "import { join } from 'path';",
        "import { local } from './local.ts';",
        "import { alias } from '@/foo';",
        'export const ok = [z, readFile, join, local, alias];',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/main.ts'),
      "import { app } from 'electron';\nexport { app };\n",
    );
    await writeFile(
      join(root, 'scripts/ok-dev.mjs'),
      "import { defineConfig } from 'vitest/config';\nexport { defineConfig };\n",
    );
    await writeFile(
      join(root, 'scripts/bad.mjs'),
      "import { signAsync } from '@electron/osx-sign';\nexport { signAsync };\n",
    );
    await writeFile(
      join(root, 'src/bad.ts'),
      "export const loadGhost = () => import('ghost-pkg/subpath');\n",
    );
    await writeFile(
      join(root, 'src/bad-dev.ts'),
      "import { describe } from 'vitest';\nexport { describe };\n",
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /scripts\/bad\.mjs imports undeclared package "@electron\/osx-sign"/);
    assert.match(joined, /src\/bad\.ts imports undeclared package "ghost-pkg"/);
    assert.match(joined, /src\/bad-dev\.ts imports devDependency "vitest" in src\//);
    assert.doesNotMatch(joined, /src\/ok\.ts/);
    assert.doesNotMatch(joined, /src\/electron\/main\.ts/);
    assert.doesNotMatch(joined, /scripts\/ok-dev\.mjs/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('UI 护栏脚本拦截 rgb/rgba 形式漂移色值并放行冻结令牌与 --accent-soft', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-drifted-rgba-'));
  try {
    await mkdir(join(root, 'src/renderer/settings'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/settings/BadColor.tsx'),
      'export const Bad = () => <div className="bg-[rgba(224,138,26,0.16)] text-[rgb(20, 20, 22)]" />;\n',
    );
    await writeFile(
      join(root, 'src/renderer/settings/GoodColor.tsx'),
      'export const Good = () => <div className="bg-[var(--accent-soft)] border-[rgba(217,132,22,0.16)]" />;\n',
    );

    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /BadColor\.tsx contains drifted theme color/);
    assert.doesNotMatch(joined, /GoodColor\.tsx/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Wave 3：Renderer 不得运行时导入 web 能力并不得硬编码 Browser Agent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-wave3-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/styles'), { recursive: true });
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await mkdir(join(root, 'src/pi'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/styles/app.css'),
      frozenTheme,
    );
    await writeFile(join(root, 'src/renderer/workbench/bad.ts'), "import { WebFetchCapability } from '../../web/web-fetch-capability.ts';\nexport const x = WebFetchCapability;\n");
    await writeFile(join(root, 'src/renderer/workbench/bad-prompt.ts'), "export const prompt = 'You are Browser Agent.';\n");
    const result = await checkUiGuardrails(root);
    assert.equal(result.ok, false);
    const joined = result.errors.join('\n');
    assert.match(joined, /runtime cross-layer import "\.\.\/\.\.\/web\/web-fetch-capability\.ts"/);
    assert.match(joined, /hardcodes the retired "Browser Agent" identity/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('A1 / Rule 23：UI 护栏防止核心护栏测试套件被删改或通过注释绕过锚点', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-guardrail-test-lock-'));
  try {
    await mkdir(join(root, 'test'), { recursive: true });
    await writeFile(
      join(root, 'test/pi-sdk-check.test.js'),
      [
        "import { test } from 'node:test';",
        '// settleCredentialWrites CURRENT_SESSION_VERSION',
        "test('one', () => {});",
        "test('two', () => {});",
      ].join('\n'),
    );

    const truncated = await checkUiGuardrails(root);
    assert.equal(truncated.ok, false);
    const joined = truncated.errors.join('\n');
    assert.match(joined, /test\/pi-sdk-check\.test\.js declares only 2 test cases \(minimum 9\)/);
    assert.match(joined, /missing required guardrail regression coverage for "settleCredentialWrites"/);
    assert.match(joined, /missing required guardrail regression coverage for "CURRENT_SESSION_VERSION"/);

    // 完整仓库布局下，整个核心护栏测试文件被删也必须报错。
    await rm(join(root, 'test/pi-sdk-check.test.js'));
    await mkdir(join(root, 'scripts'), { recursive: true });
    await writeFile(join(root, 'scripts/check-ui-guardrails.mjs'), 'export {};\n');
    await writeFile(join(root, 'scripts/check-pi-sdk.mjs'), 'export {};\n');
    const missingSuite = await checkUiGuardrails(root);
    assert.equal(missingSuite.ok, false);
    assert.match(missingSuite.errors.join('\n'), /test\/pi-sdk-check\.test\.js is missing; core guardrail test suites cannot be deleted/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Rule 23 扩展：拦截 workspace-store.ts 写入已退役 Browser Agent 身份/工具表，放行 workspace-contract.ts 宽读层', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-storage-write-guard-'));
  try {
    await mkdir(join(root, 'src/storage'), { recursive: true });
    await writeFile(
      join(root, 'src/storage/workspace-contract.ts'),
      "export const BROWSER_AGENT_NAME = 'Browser Agent';\nexport const BROWSER_AGENT_TOOL_IDS = ['list_tabs'];\n",
    );
    await writeFile(
      join(root, 'src/storage/workspace-store.ts'),
      [
        "import { BROWSER_AGENT_NAME, BROWSER_AGENT_TOOL_IDS } from './workspace-contract.ts';",
        'export const snapshot = { name: BROWSER_AGENT_NAME, toolIds: BROWSER_AGENT_TOOL_IDS };',
      ].join('\n'),
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/storage\/workspace-store\.ts writes retired Browser Agent identity\/tools/);
    assert.equal(bad.errors.some(error => error.startsWith('src/storage/workspace-contract.ts')), false, joined);

    await writeFile(
      join(root, 'src/storage/workspace-store.ts'),
      "import { WALLA_AGENT_NAME, TASK_AGENT_TOOL_IDS } from './workspace-contract.ts';\nexport const snapshot = { name: WALLA_AGENT_NAME, toolIds: TASK_AGENT_TOOL_IDS };\n",
    );
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Rule 24 & 25：拦截 .runs.at(-1) 倒序误读与 src/web/ 裸 fetch / globalThis.fetch', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-runs-and-fetch-guard-'));
  try {
    await mkdir(join(root, 'src/renderer/workbench'), { recursive: true });
    await mkdir(join(root, 'src/web'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/workbench/bad-runs.tsx'),
      [
        '// 注释里的 detail.runs.at(-1) 不应误报',
        'export const latest = (detail: { runs: Array<{ id: string }> }) => detail?.runs.at(-1)?.id ?? null;',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/web/bad-fetch.ts'),
      [
        'export const a = (url: string) => globalThis.fetch(url);',
        'export const b = (url: string) => fetch(url);',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/web/good-fetch.ts'),
      'export const ok = (transport: { fetch: (u: string) => Promise<Response> }, u: string) => transport.fetch(u);\n',
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/renderer\/workbench\/bad-runs\.tsx reads \.runs\.at\(-1\)/);
    assert.match(joined, /src\/web\/bad-fetch\.ts calls raw globalThis\.fetch \/ bare fetch/);
    assert.doesNotMatch(joined, /good-fetch\.ts/);

    await writeFile(
      join(root, 'src/renderer/workbench/bad-runs.tsx'),
      'export const latest = (detail: { runs: Array<{ id: string }> }) => detail.runs[0]?.id ?? null;\n',
    );
    await rm(join(root, 'src/web/bad-fetch.ts'));
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Wave 4：拦截 Renderer 越界导入 desktop、岛硬编码红橙危险色/低对比灰字与非 ASCII Swift 源码', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-wave4-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/companion'), { recursive: true });
    await mkdir(join(root, 'native/macos-helper'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/companion/bad-desktop.tsx'),
      "import { DesktopCapability } from '../../desktop/desktop-capability.ts';\nexport const x = DesktopCapability;\n",
    );
    await writeFile(
      join(root, 'src/renderer/companion/good-desktop-type.tsx'),
      "import type { DesktopPermissions } from '../../desktop/desktop-contract.ts';\nexport type P = DesktopPermissions;\n",
    );
    await writeFile(
      join(root, 'src/renderer/companion/bad-colors.css'),
      '.island-detail { color: #7B756B; background: rgba(255, 92, 64, 0.18); border-color: rgba(255, 255, 255, 0.12); }\n',
    );
    await writeFile(
      join(root, 'native/macos-helper/Bad.swift'),
      '// 中文注释会触发本地 swiftc 6.2 异常\nlet ok = true\n',
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/renderer\/companion\/bad-desktop\.tsx has runtime cross-layer import "\.\.\/\.\.\/desktop\/desktop-capability\.ts"/);
    assert.doesNotMatch(joined, /good-desktop-type\.tsx/);
    assert.match(joined, /src\/renderer\/companion\/bad-colors\.css contains drifted theme color/);
    assert.match(joined, /src\/renderer\/companion\/bad-colors\.css contains hardcoded danger color/);
    assert.match(joined, /native\/macos-helper\/Bad\.swift contains non-ASCII characters/);

    await rm(join(root, 'src/renderer/companion/bad-desktop.tsx'));
    await writeFile(
      join(root, 'src/renderer/companion/bad-colors.css'),
      '.island-detail { color: var(--text-muted); background: var(--danger-soft); border-color: rgba(255, 255, 255, 0.12); }\n',
    );
    await writeFile(
      join(root, 'native/macos-helper/Bad.swift'),
      '// Pure ASCII comment\nlet ok = true\n',
    );
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Bucket-2 安全边界：拦截 Renderer getUserMedia/原始 HTML 注入与主进程 app.hide()，忽略注释与字面量', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-bucket2-guardrails-'));
  try {
    await mkdir(join(root, 'src/renderer/components'), { recursive: true });
    await mkdir(join(root, 'src/electron'), { recursive: true });
    await writeFile(
      join(root, 'src/renderer/components/bad-media-html.tsx'),
      [
        'export async function bad(el: HTMLElement) {',
        '  await navigator.mediaDevices.getUserMedia({ audio: true });',
        '  await navigator.mediaDevices.getDisplayMedia({ video: true });',
        '  el.innerHTML = "<b>x</b>";',
        '  return <div dangerouslySetInnerHTML={{ __html: "x" }} />;',
        '}',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/bad-hide.ts'),
      'export function hideAll(app: { hide: () => void }) { app.hide(); }\n',
    );
    await writeFile(
      join(root, 'src/renderer/components/safe-comments.tsx'),
      [
        '// getUserMedia() dangerouslySetInnerHTML el.innerHTML = "x"',
        "export const msg = 'do not call getDisplayMedia() or dangerouslySetInnerHTML';",
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/safe-comments.ts'),
      "// Never call app.hide() on macOS\nexport const note = 'app.hide() is forbidden';\n",
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /bad-media-html\.tsx calls getUserMedia\/getDisplayMedia/);
    assert.match(joined, /bad-media-html\.tsx uses raw HTML injection \(dangerouslySetInnerHTML \/ innerHTML\)/);
    assert.match(joined, /bad-hide\.ts calls app\.hide\(\)/);
    assert.doesNotMatch(joined, /safe-comments/);

    await rm(join(root, 'src/renderer/components/bad-media-html.tsx'));
    await rm(join(root, 'src/electron/bad-hide.ts'));
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Bucket-2 阶段 A 与指针护栏：拦截 src/core/ 依赖 Electron/Renderer、powerSaveBlocker、硬编码图标色与断链/断符号链接', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-prune-guardrails-'));
  try {
    await mkdir(join(root, 'src/core'), { recursive: true });
    await mkdir(join(root, 'src/electron'), { recursive: true });
    await mkdir(join(root, 'src/renderer/settings'), { recursive: true });
    await mkdir(join(root, 'src/renderer/styles'), { recursive: true });
    await mkdir(join(root, 'docs/agents'), { recursive: true });
    await mkdir(join(root, '.agents/playbooks'), { recursive: true });
    await mkdir(join(root, '.agents/skills/demo'), { recursive: true });
    await mkdir(join(root, '.cursor/skills'), { recursive: true });
    await mkdir(join(root, '.pi/skills'), { recursive: true });

    await writeFile(
      join(root, 'src/renderer/styles/app.css'),
      frozenTheme,
    );
    await writeFile(
      join(root, 'src/core/bad-core.ts'),
      [
        "import type { BrowserWindow } from 'electron';",
        "import type { HostApp } from '../electron/host-app.ts';",
        "import type { View } from '../renderer/App.tsx';",
        'export type Bad = [BrowserWindow, HostApp, View];',
      ].join('\n'),
    );
    await writeFile(
      join(root, 'src/electron/bad-power.ts'),
      'export function keepAwake(api: { powerSaveBlocker: { start: () => number } }) { return api.powerSaveBlocker.start(); }\n',
    );
    await writeFile(
      join(root, 'src/electron/safe-power-comment.ts'),
      "// Never fight macOS lid-close sleep with powerSaveBlocker.\nexport const doc = 'powerSaveBlocker is banned';\n",
    );
    await writeFile(
      join(root, 'src/renderer/settings/bad-icon.tsx'),
      'export const Icon = () => <span className="text-[#8A9BB0] border-[#5B93D6]" />;\n',
    );
    await writeFile(join(root, 'docs/agents/domain.md'), 'See [missing](./missing.md).\n');
    await writeFile(join(root, '.agents/playbooks/wick.md'), 'See [verify](../skills/verify/SKILL.md) in /Users/alice/Wick.\n');
    await writeFile(join(root, '.agents/skills/demo/SKILL.md'), 'See [missing-feature](./features/none.md).\n');
    await symlink('../../.agents/skills/nonexistent', join(root, '.cursor/skills/broken-link'));
    await symlink('../../.agents/skills/nonexistent', join(root, '.pi/skills/broken-link'));

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/core\/bad-core\.ts imports "electron"; src\/core\/ must remain Electron- and Renderer-free/);
    assert.match(joined, /src\/core\/bad-core\.ts imports "\.\.\/electron\/host-app\.ts"/);
    assert.match(joined, /src\/core\/bad-core\.ts imports "\.\.\/renderer\/App\.tsx"/);
    assert.match(joined, /src\/electron\/bad-power\.ts references powerSaveBlocker/);
    assert.doesNotMatch(joined, /safe-power-comment\.ts/);
    assert.match(joined, /bad-icon\.tsx contains hardcoded dark-only icon hex/);
    assert.match(joined, /docs\/agents\/domain\.md has broken local markdown link "\.\/missing\.md"/);
    assert.match(joined, /\.agents\/playbooks\/wick\.md has broken local markdown link "\.\.\/skills\/verify\/SKILL\.md"/);
    assert.match(joined, /\.agents\/playbooks\/wick\.md contains a machine-specific absolute home path/);
    assert.match(joined, /\.agents\/skills\/demo\/SKILL\.md has broken local markdown link "\.\/features\/none\.md"/);
    assert.match(joined, /\.cursor\/skills\/broken-link is a broken skill symlink/);
    assert.match(joined, /\.pi\/skills\/broken-link is a broken skill symlink/);

    await rm(join(root, 'src/core/bad-core.ts'));
    await rm(join(root, 'src/electron/bad-power.ts'));
    await writeFile(
      join(root, 'src/renderer/settings/bad-icon.tsx'),
      'export const Icon = () => <span className="text-[var(--icon-slate)]" />;\n',
    );
    await writeFile(join(root, 'docs/agents/domain.md'), '# Domain\n');
    await writeFile(join(root, '.agents/playbooks/wick.md'), 'See [demo](../skills/demo/SKILL.md).\n');
    await writeFile(join(root, '.agents/skills/demo/SKILL.md'), '# Demo\n');
    await rm(join(root, '.cursor/skills/broken-link'));
    await rm(join(root, '.pi/skills/broken-link'));
    await symlink('../../.agents/skills/demo', join(root, '.cursor/skills/demo'));
    await symlink('../../.agents/skills/demo', join(root, '.pi/skills/demo'));

    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('Rule 33：@modelcontextprotocol/sdk 仅允许 src/mcp/，拦截 Renderer/Pi/Core 的静态、副作用与动态导入', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-sdk-guardrails-'));
  try {
    for (const dir of ['src/renderer', 'src/pi', 'src/core', 'src/mcp']) {
      await mkdir(join(root, dir), { recursive: true });
    }
    await writeFile(
      join(root, 'src/renderer/bad-mcp.tsx'),
      "import { Client } from '@modelcontextprotocol/sdk/client/index.js';\nexport const client = Client;\n",
    );
    await writeFile(
      join(root, 'src/pi/bad-mcp.ts'),
      "export const load = () => import('@modelcontextprotocol/sdk/client/index.js');\n",
    );
    await writeFile(
      join(root, 'src/core/bad-mcp.ts'),
      "import '@modelcontextprotocol/sdk/types.js';\n",
    );
    await writeFile(
      join(root, 'src/renderer/safe-mcp-comment.tsx'),
      "// Never import @modelcontextprotocol/sdk in the Renderer.\nexport const note = '@modelcontextprotocol/sdk stays in src/mcp/';\n",
    );
    await writeFile(
      join(root, 'src/mcp/pool.ts'),
      "import { Client } from '@modelcontextprotocol/sdk/client/index.js';\nexport const client = Client;\n",
    );

    const bad = await checkUiGuardrails(root);
    assert.equal(bad.ok, false);
    const joined = bad.errors.join('\n');
    assert.match(joined, /src\/renderer\/bad-mcp\.tsx imports "@modelcontextprotocol\/sdk"; only src\/mcp\/ may load the MCP SDK/);
    assert.match(joined, /src\/pi\/bad-mcp\.ts imports "@modelcontextprotocol\/sdk"/);
    assert.match(joined, /src\/core\/bad-mcp\.ts imports "@modelcontextprotocol\/sdk"/);
    assert.doesNotMatch(joined, /safe-mcp-comment/);
    assert.doesNotMatch(joined, /src\/mcp\/pool\.ts/);

    await rm(join(root, 'src/renderer/bad-mcp.tsx'));
    await rm(join(root, 'src/pi/bad-mcp.ts'));
    await rm(join(root, 'src/core/bad-mcp.ts'));
    const good = await checkUiGuardrails(root);
    assert.deepEqual(good, { ok: true, errors: [] });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
