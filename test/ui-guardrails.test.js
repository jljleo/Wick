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
    await writeFile(join(root, 'src/renderer/components/ui/bad.tsx'), 'export const Bad = () => <div className="px-2.5 text-[13px] rounded-md bg-[rgba(240,110,123,0.12)]" />;\n');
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
    assert.match(result.errors.join('\n'), /off-grid \*-2\.5 spacing/);
    assert.match(result.errors.join('\n'), /unnamed Tailwind group class/);
    assert.match(result.errors.join('\n'), /<ol> without explicit list-decimal or list-none/);
    assert.match(result.errors.join('\n'), /machine-specific absolute home path/);
    assert.match(result.errors.join('\n'), /off-ramp font size 13px/);
    assert.match(result.errors.join('\n'), /off-ramp CSS font size 13px/);
    assert.match(result.errors.join('\n'), /hardcoded danger color/);
    assert.match(result.errors.join('\n'), /legacy radius/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
