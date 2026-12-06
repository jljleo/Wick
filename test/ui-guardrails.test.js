import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUiGuardrails } from '../scripts/check-ui-guardrails.mjs';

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
      ':root { --bg: #141416; --light: #FAF8F4; --accent: #E08A1A; --accent-l: #C87810; font-size: 13px; }\n',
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
    assert.match(result.errors.join('\n'), /missing frozen DESIGN\.md token #171719/);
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
      ':root { --bg: #171719; --light: #FAF8F4; --accent: #D98416; --accent-l: #C87810; --muted-d: #948E84; --muted-l: #635B50; --danger-solid: #A32938; --danger-soft: rgba(1,1,1,0); --danger-border: rgba(1,1,1,0); --shadow-control: none; --shadow-card: none; --shadow-composer: none; --shadow-popover: none; }\n',
    );
    await writeFile(
      join(root, 'src/renderer/lib-ok.ts'),
      [
        "import type { GoalLeadApi } from '../electron/contract.ts';",
        "import type { ScreenSettings } from '../../screen/screen-contract.ts';",
        'import type {',
        '  TaskDetail,',
        '  TaskSummary,',
        "} from '../../storage/workspace-contract.ts';",
        'export type { GoalLeadApi, ScreenSettings, TaskDetail, TaskSummary };',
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
