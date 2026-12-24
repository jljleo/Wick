/**
 * Isolated Electron UI smoke & screenshot harness for Wick.
 * WARNING: Never copy a real host `data/pi/auth.json` into temporary smoke profiles;
 * OAuth refresh tokens are single-use and consuming them here invalidates host login state.
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { expect } from 'playwright/test';
import { assertIslandBlack } from './assert-island-black.mjs';
import { randomUUID } from 'node:crypto';
import { access, cp, rename, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { smokeMaterials, smokeMaterialRestart, smokeCodexMaterial } from './ui-smoke-materials.mjs';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(join(rootDir, 'package.json'));
const { _electron: electron } = require('playwright');
const electronPath = String(require('electron'));
const { Store, TASK_DATABASE } = await import(join(rootDir, 'src/storage/store.ts'));
const { LocalCapabilitiesPreferences } = await import(join(rootDir, 'src/local/local-preferences.ts'));
const { McpConfigStore } = await import(join(rootDir, 'src/mcp/mcp-store.ts'));

function parseArgs(argv) {
  const opts = { preset: 'all', width: 960, height: 640, theme: 'both', outDir: '' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];
    if (arg === '--preset' && next && ['workbench', 'settings', 'onboarding', 'cognition', 'codex', 'materials', 'all'].includes(next)) {
      opts.preset = next;
      i++;
    } else if (arg === '--size' && next && /^\d+x\d+$/.test(next)) {
      const [w, h] = next.split('x').map(Number);
      opts.width = w;
      opts.height = h;
      i++;
    } else if (arg === '--theme' && next && ['dark', 'light', 'both'].includes(next)) {
      opts.theme = next;
      i++;
    } else if (arg === '--out' && next) {
      opts.outDir = resolve(next);
      i++;
    }
  }
  if (!opts.outDir) opts.outDir = join(tmpdir(), `wick-ui-smoke-${Date.now()}`);
  return opts;
}

function makeChartPng(width = 120, height = 80) {
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 4);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 4;
      let r = 34, g = 36, b = 44;
      if (y < 14) { r = 46; g = 49; b = 60; }
      else if (x >= 16 && x < 34 && y >= 42 && y < 68) { r = 217; g = 132; b = 22; }
      else if (x >= 44 && x < 62 && y >= 26 && y < 68) { r = 60; g = 197; b = 135; }
      else if (x >= 72 && x < 90 && y >= 34 && y < 68) { r = 91; g = 147; b = 214; }
      raw[px] = r; raw[px + 1] = g; raw[px + 2] = b; raw[px + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[n] = c >>> 0;
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const body = Buffer.concat([t, data]);
    let crc = 0xffffffff;
    for (const byte of body) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
    const c = Buffer.alloc(4); c.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 0);
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function readReplyJson(file, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      return JSON.parse(await readFile(file, 'utf8'));
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
}

async function pasteImages(page, label, images) {
  await page.getByLabel(label).evaluate((textarea, attachments) => {
    const transfer = new DataTransfer();
    for (const image of attachments) {
      transfer.items.add(new File([Uint8Array.from(atob(image.base64), char => char.charCodeAt(0))], image.name, {
        type: image.type,
      }));
    }
    textarea.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true, cancelable: true }));
  }, images);
}

async function checkImageTiles(input, count) {
  const tiles = await input.evaluate(async el => {
    const box = el.closest('form, .island-composer-row');
    const previews = [...box.querySelectorAll('button[aria-label^="预览图片 "]')];
    await Promise.all(previews.map(button => button.querySelector('img').decode()));
    const bounds = box.getBoundingClientRect();
    const hit = (button, rect) => button.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    return previews.map(button => {
      const remove = button.parentElement.querySelector('button[aria-label^="移除图片 "]');
      const tile = button.getBoundingClientRect();
      const close = remove.getBoundingClientRect();
      return {
        top: tile.top, size: tile.width, square: tile.width === tile.height,
        compact: box.classList.contains('island-composer-row'),
        inside: tile.top >= bounds.top && tile.bottom <= el.getBoundingClientRect().top
          && tile.left >= bounds.left && tile.right <= bounds.right,
        corner: close.width >= 24 && close.height >= 24 && close.top >= tile.top && close.right <= tile.right
          && close.top - tile.top <= 8 && tile.right - close.right <= 8,
        clickable: hit(button, tile) && hit(remove, close),
      };
    });
  });
  assert.equal(tiles.length, count, '所有待发图片都应在输入框内');
  for (const tile of tiles) {
    if (tile.compact) assert.ok(tile.size <= 60, '灵动岛缩略图应比工作台更紧凑');
    assert.ok(tile.square && tile.size >= 56 && tile.top === tiles[0].top && tile.inside && tile.corner && tile.clickable,
      '缩略图应在正文上方同排显示，图片和右上角移除按钮均可点击 ' + JSON.stringify(tile));
  }
}

async function checkFileTile(input) {
  const layout = await input.evaluate(el => {
    const box = el.closest('form, .island-composer-row');
    const remove = box.querySelector('button[aria-label="移除文件 file-context-demo.md"]');
    if (!remove) return null;
    const tile = remove.parentElement.getBoundingClientRect();
    const close = remove.getBoundingClientRect();
    const bounds = box.getBoundingClientRect();
    const image = box.querySelector('button[aria-label^="预览图片 "]')?.getBoundingClientRect();
    return {
      square: tile.width >= 44 && tile.width <= 68 && Math.abs(tile.width - tile.height) <= 1,
      inside: tile.top >= bounds.top && tile.bottom <= el.getBoundingClientRect().top
        && tile.left >= bounds.left && tile.right <= bounds.right,
      corner: close.width >= 24 && close.height >= 24 && Math.abs(close.top - tile.top) <= 8 && Math.abs(tile.right - close.right) <= 8,
      clickable: remove.contains(document.elementFromPoint(close.left + close.width / 2, close.top + close.height / 2)),
      sameRow: !image || Math.abs(tile.top + tile.height / 2 - image.top - image.height / 2) <= 1,
    };
  });
  assert.deepEqual(layout, { square: true, inside: true, corner: true, clickable: true, sameRow: true },
    '文件要在输入框内、文字上方，与图片并排，右上角移除键可点');
}

async function checkFileName(page, remove) {
  await remove.focus();
  const hint = page.getByRole('tooltip').filter({ hasText: 'file-context-demo.md · 只读' });
  await hint.waitFor({ state: 'visible', timeout: 3000 });
  assert.ok(await hint.evaluate(el => {
    const bounds = document.querySelector('.island-shell')?.getBoundingClientRect()
      ?? { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const rect = el.getBoundingClientRect();
    return rect.width > 80 && rect.left >= bounds.left && rect.right <= bounds.right
      && rect.top >= bounds.top && rect.bottom <= bounds.bottom;
  }), '键盘聚焦时，文件名和只读提示应完整显示在窗口内');
}

async function checkIslandComposer(input, ready) {
  const layout = await input.evaluate(el => {
    const rect = label => document.querySelector('button[aria-label="' + label + '"]')?.getBoundingClientRect();
    const field = el.closest('.island-composer-row').getBoundingClientRect();
    const mic = rect('语音输入');
    const expand = rect('在工作台展开');
    const add = rect('添加文件');
    const speaker = rect('语音播报');
    const send = rect('发送');
    const text = el.getBoundingClientRect();
    return {
      left: mic?.right <= field.left && mic?.width >= 40,
      right: expand?.left >= field.right && expand?.right <= innerWidth,
      inside: field.left <= add?.left && add?.right <= text.left && text.right <= speaker?.left
        && speaker?.right <= send?.left && send?.right <= field.right,
      ready: document.querySelector('button[aria-label="发送"]')?.matches(':enabled'),
    };
  });
  assert.deepEqual(layout, { left: true, right: true, inside: true, ready }, '语音和展开分列输入框两侧，框内保留附件、文字、播报和发送');
}

async function checkTabDraft(input, expected) {
  await input.focus();
  assert.equal(await input.inputValue(), '');
  await input.press('Tab');
  assert.equal(await input.inputValue(), expected, 'Tab 应将当前建议填入草稿');
  assert.ok(await input.evaluate(el => el === document.activeElement
    && el.selectionStart === el.value.length && el.selectionEnd === el.value.length), '采纳后应可在末尾继续输入');
  await input.press('Tab');
  assert.equal(await input.inputValue(), expected);
  assert.ok(await input.evaluate(el => el !== document.activeElement), '已有草稿时 Tab 应正常切换焦点');
  await input.fill('');
}

async function checkDeliveryCollapse(page) {
  const card = page.getByTestId('island-delivery-card');
  const state = () => page.evaluate(() => window.wick.getCompanionState());
  const before = await state();
  const focus = before.projection.focusCard;
  assert.equal(focus.kind, 'delivery');
  await card.getByRole('button', { name: '收起', exact: true }).click();
  await card.waitFor({ state: 'hidden', timeout: 3000 });
  const folded = await state();
  assert.deepEqual(folded.unreadTaskIds, before.unreadTaskIds);
  assert.deepEqual(folded.projection.groupedQueue.deliveries, before.projection.groupedQueue.deliveries);
  await page.getByRole('button', { name: `还有 ${before.projection.pendingCount} 项待看`, exact: true }).click({ timeout: 3000 });
  await page.getByRole('button', { name: `查看结果 · ${focus.title}`, exact: true }).click({ timeout: 3000 });
  await card.waitFor({ timeout: 3000 });
  assert.deepEqual((await state()).projection.focusCard, focus);
}

async function ensureCompanionDrawer(page, context) {
  await page.bringToFront();
  let state = await page.evaluate(() => window.wick.getCompanionState());
  if (!state.drawerOpen) {
    await page.evaluate(() => window.wick.setCompanionSurface({
      action: 'open_drawer', tab: 'chat', focus: true,
    }));
    state = await page.evaluate(() => window.wick.getCompanionState());
  }
  if (!state.drawerOpen || state.surface !== 'input') {
    throw new Error(`${context}：灵动岛抽屉未保持打开（surface=${state.surface}, drawerOpen=${state.drawerOpen}）`);
  }
  await page.bringToFront();
  await page.locator('.island-drawer').focus().catch(() => {});
  await page.getByRole('region', { name: 'Wick 灵动岛抽屉' }).waitFor({ state: 'visible', timeout: 3000 });
  state = await page.evaluate(() => window.wick.getCompanionState());
  if (!state.drawerOpen || state.surface !== 'input') {
    throw new Error(`${context}：聚焦后灵动岛抽屉被收起（surface=${state.surface}, drawerOpen=${state.drawerOpen}）`);
  }
}

async function assertVisibleInViewport(page, selector, label, { minWidth = 1, minHeight = 1 } = {}) {
  const metrics = await page.evaluate(sel => {
    const rect = document.querySelector(sel)?.getBoundingClientRect();
    return {
      innerWidth: window.innerWidth,
      innerHeight: window.innerHeight,
      left: rect?.left ?? -1,
      right: rect?.right ?? Infinity,
      top: rect?.top ?? -1,
      bottom: rect?.bottom ?? Infinity,
      width: rect?.width ?? 0,
      height: rect?.height ?? 0,
    };
  }, selector);
  assert.ok(
    metrics.left >= 0 && metrics.right <= metrics.innerWidth
      && metrics.top >= 0 && metrics.bottom <= metrics.innerHeight
      && metrics.width >= minWidth && metrics.height >= minHeight,
    `${label} 必须完整位于视口内且尺寸合理: ${JSON.stringify(metrics)}`,
  );
  return metrics;
}

const opts = parseArgs(process.argv.slice(2));
if (opts.preset === 'codex' && opts.theme === 'both') {
  // Approvals, unread briefs and follow-ups outlive a theme switch. Start each pass with a fresh profile.
  const themes = ['dark', 'light'];
  const reports = themes.map(theme => JSON.parse(execFileSync(process.execPath, [
    process.argv[1], '--preset', opts.preset, '--theme', theme, '--size', `${opts.width}x${opts.height}`, '--out', opts.outDir,
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })));
  for (const report of reports) {
    assert.ok(report.ok);
    assert.equal(report.shots.length, 26);
  }
  writeFileSync(1, JSON.stringify({ ...reports[0], themes, shots: reports.flatMap(report => report.shots) }, null, 2) + '\n');
  process.exit(0);
}

const model = { provider: 'openai', model: 'gpt-5.4-mini', thinkingLevel: 'medium' };
try {
  await access(join(rootDir, 'dist/electron/main.mjs'));
} catch {
  throw new Error('Built Electron output missing; run "npm run build" before "npm run smoke:ui".');
}

await mkdir(opts.outDir, { recursive: true });
const workRoot = await mkdtemp(join(tmpdir(), 'wick-smoke-work-'));
const appDir = join(workRoot, 'app');
const profile = join(workRoot, 'profile');
const dataDir = join(profile, 'data');
const piDir = join(dataDir, 'pi');
await mkdir(join(appDir, 'dist'), { recursive: true });
await mkdir(piDir, { recursive: true });

await writeFile(join(piDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-fixture-only' } }));
await writeFile(join(piDir, 'settings.json'), JSON.stringify({ version: 3, agent: model, timeoutMinutes: 5, maxTurns: 16 }));

const store = new Store(join(dataDir, TASK_DATABASE));
const home = store.workspace.createTask({ title: 'Wick 常驻对话', model });
const longTask = store.workspace.createTask({ title: '双代码块长回复卡', model });
const shotDir = join(dataDir, 'browser-tasks', longTask.session.id);
await mkdir(shotDir, { recursive: true });
await writeFile(join(shotDir, 'browser-00000000-0000-4000-8000-000000000001.png'), makeChartPng());
const longRun = store.agents.startTurn(longTask.session.id, '整理双代码块方案与截图', null, randomUUID());
store.agents.event(longTask.session.id, longRun.id, {
  kind: 'status',
  exitCode: null,
  text: '完成截图采集',
  browserAction: {
    name: 'observe', browserId: 'fixture-browser', tabId: 1, outcome: 'completed',
    summary: '已采集任务页截图', screenshot: 'browser-00000000-0000-4000-8000-000000000001.png',
  },
});
store.agents.finishTurn(
  longTask.session.id,
  longRun.id,
  'succeeded',
  '结果如下：\n\n```ts\nexport const a = 1;\n```\n\n```js\nexport const b = 2;\n```',
  null,
);
store.workspace.recordUsage(longTask.session.id, longRun.id, {
  entryId: randomUUID(),
  timestamp: new Date().toISOString(),
  provider: 'openai',
  model: 'gpt-5.4-mini',
  input: 1200,
  output: 400,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 1600,
});
store.workspace.createTask({ title: '极短待命卡', model });

const traceTask = store.workspace.createTask({ title: '整理购物清单', model });
const sortedItems = '文具：铅笔、直尺、橡皮\n水果：苹果、橙子';
for (const [question, reply] of [
  ['记下铅笔、直尺和苹果。', '记好了，清单里有三样东西。'],
  ['再加上橡皮和橙子。', '已加上，现在一共有五样。'],
  ['哪些是文具？', '铅笔、直尺和橡皮。'],
  ['清单里有重复的吗？', '没有，五样东西各出现一次。'],
  ['把文具和水果分开。', sortedItems],
]) {
  const r = store.agents.startTurn(traceTask.session.id, question, null, randomUUID());
  if (question === '清单里有重复的吗？') {
    for (let e = 1; e <= 55; e++) {
      store.agents.event(traceTask.session.id, r.id, { kind: 'change', exitCode: 0, text: `执行步骤 #${e}` });
    }
  }
  if (reply === sortedItems) {
    store.agents.event(traceTask.session.id, r.id, { kind: 'status', exitCode: null, text: 'Agent · kimi-coding/k3' });
    store.agents.event(traceTask.session.id, r.id, { kind: 'message', exitCode: null, text: sortedItems });
    store.agents.event(traceTask.session.id, r.id, { kind: 'status', exitCode: null, text: '模型用量' });
  }
  store.agents.finishTurn(traceTask.session.id, r.id, 'succeeded', reply, null);
}
const continuedTask = store.workspace.createTask({ title: '可改派的后台任务', model });
const secondDispatchTask = store.workspace.createTask({ title: '第二条后台任务', model });
const continuedDispatch = randomUUID();
store.agents.event(home.session.id, null, {
  kind: 'message', exitCode: null, text: '继续处理后台任务',
  taskDispatch: {
    dispatchId: continuedDispatch, kind: 'continued', taskIds: [continuedTask.task.id],
    sourceText: '继续处理后台任务', targetTaskId: continuedTask.task.id,
  },
});
const secondDispatchId = randomUUID();
store.agents.event(home.session.id, null, {
  kind: 'message', exitCode: null, text: '派发第二条任务',
  taskDispatch: {
    dispatchId: secondDispatchId, kind: 'spawned', taskIds: [secondDispatchTask.task.id], sourceText: '派发第二条任务',
  },
});
const activeTask = store.workspace.createTask({ title: '核对订单并发', model });
const secondLiveTask = store.workspace.createTask({ title: '整理面试提纲', model });
if (opts.preset === 'cognition' || opts.preset === 'all') {
  const nowIso = new Date().toISOString();
  store.cognition.upsertMemory({
    id: '11111111-1111-4111-8111-111111111111', scope: 'project', scopeKey: 'Wick',
    condition: '汇报进展', content: '先给结论，再给三条细节', origin: 'explicit',
    evidenceRefs: ['session:seed#turn:1'], nowIso,
  });
  store.cognition.upsertMemory({
    id: '22222222-2222-4222-8222-222222222222', scope: 'global',
    condition: '讲技术原理', content: '解释原理时给一个具体例子', origin: 'inferred',
    evidenceRefs: ['message:12'], nowIso,
  });
  store.cognition.upsertAttention({
    id: '33333333-3333-4333-8333-333333333333', summary: '周五前给出阶段 A 验收',
    dueAt: '2026-12-18T00:00:00.000Z', linkedTaskIds: [continuedTask.task.id], nowIso,
  });
  store.cognition.setMeta('dreamer', {
    watermarkRowId: 0, day: '', dreamsToday: 0,
    lastReport: {
      status: 'committed', ranAt: nowIso, processedTurns: 4, addedInferred: 1,
      narrowedCount: 1, expiredCount: 0, discardedByTombstone: 1,
    },
  }, nowIso);
  // 高数量与长内容边界：960×640 下卡片与设置区不得横向溢出。
  const bulkIso = new Date(Date.now() - 1000).toISOString();
  for (let index = 0; index < 52; index += 1) {
    store.cognition.upsertMemory({
      id: `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`,
      scope: index % 7 === 0 ? 'temporary' : 'global',
      condition: `场景 ${index}`,
      content: `第 ${index} 条长期偏好：${'很长的偏好细节'.repeat(30)}`.slice(0, 300),
      origin: index % 3 === 0 ? 'inferred' : 'explicit',
      evidenceRefs: [`message:${index}`], nowIso: bulkIso,
    });
  }
  for (let index = 0; index < 8; index += 1) {
    store.cognition.upsertAttention({
      id: `00000000-0000-4000-9000-${String(index).padStart(12, '0')}`,
      summary: `持续关注 ${index}：等待阶段 A 的后续确认`,
      dueAt: `2026-12-${String(20 + index).padStart(2, '0')}T00:00:00.000Z`,
      linkedTaskIds: [], nowIso: bulkIso,
    });
  }
}

// Stage B closeout evidence: real config files, a local skill, a managed artifact and a
// Folder-Grant approval history. No real credentials are ever written into the smoke profile.
const grantedFolder = join(workRoot, 'granted-folder');
const externalSkills = join(workRoot, 'external-skills');
const smokeSkillDir = join(dataDir, 'skills', 'weekly-review');
const externalSkillDir = join(externalSkills, 'handbook');
await mkdir(grantedFolder, { recursive: true });
await mkdir(smokeSkillDir, { recursive: true });
await mkdir(externalSkillDir, { recursive: true });
const stageBGrantFile = join(grantedFolder, 'plan.md');
const stageBGrantOriginal = '# 项目计划\n改前版本。\n';
await writeFile(stageBGrantFile, '# 项目计划\n已修改，等待恢复。\n');
const stageBGrantCanonical = await realpath(stageBGrantFile);
const stageBBackupId = randomUUID().replace(/-/g, '').slice(0, 32);
const stageBBackupRoot = join(dataDir, 'backups', longTask.task.id);
await mkdir(stageBBackupRoot, { recursive: true });
await writeFile(join(stageBBackupRoot, `${stageBBackupId}.orig`), stageBGrantOriginal);
await writeFile(join(stageBBackupRoot, `${stageBBackupId}.json`), `${JSON.stringify({
  backupId: stageBBackupId, canonicalPath: stageBGrantCanonical,
  sizeBytes: Buffer.byteLength(stageBGrantOriginal), createdAt: new Date().toISOString(),
}, null, 2)}\n`);
const fileContextFixture = join(workRoot, 'file-context-demo.md');
await writeFile(fileContextFixture, '# 本地资料\n只读文件上下文。\n');
const pickedImageFixture = join(workRoot, '选中的图片.PNG');
await writeFile(pickedImageFixture, makeChartPng());
await writeFile(join(smokeSkillDir, 'SKILL.md'), '---\nid: weekly-review\nname: 周报整理\ndescription: 把本周记录整理成结构化周报。\n---\n\n先列事实，再写结论。\n');
await writeFile(join(externalSkillDir, 'SKILL.md'), '---\nid: handbook\nname: 团队手册\ndescription: 团队约定与协作流程。\n---\n\n遵守团队约定。\n');
const localPreferences = new LocalCapabilitiesPreferences(dataDir);
await localPreferences.load();
await localPreferences.set({
  folderGrants: [{ id: randomUUID(), path: grantedFolder, addedAt: new Date().toISOString() }],
  commandsEnabled: true,
  externalSkillDirs: [{ id: randomUUID(), path: externalSkills, addedAt: new Date().toISOString() }],
  disabledSkillIds: [],
});
const mcpStore = new McpConfigStore(dataDir, {
  isEncryptionAvailable: () => false,
  encryptString: () => { throw new Error('unused'); },
  decryptString: () => { throw new Error('unused'); },
});
await mcpStore.load();
const mcpFixtureServer = await mcpStore.upsert({ name: '本地工具示例', transport: { transport: 'http', url: 'https://example.invalid/mcp' } });
// Legacy profile with external polling off plus one paused/not-yet-trusted read-only binding so the workbench panel
// can prove the「待重新信任」state without inventing trust in the smoke profile.
await writeFile(join(dataDir, 'proactivity-settings.json'), `${JSON.stringify({
  version: 1,
  enabled: true,
  tier: 'A',
  sources: { internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: false },
  maxGateCallsPerDay: 12,
  mcpSources: [{
    id: randomUUID(), serverId: mcpFixtureServer.id, toolName: 'read_today',
    arguments: { query: 'today' }, category: 'external_signal',
    label: '今日待办', enabled: false, pollIntervalMinutes: 30,
  }],
}, null, 2)}\n`);
const stageBArtifacts = join(dataDir, 'artifacts', longTask.task.id);
await mkdir(stageBArtifacts, { recursive: true });
await writeFile(join(stageBArtifacts, 'weekly-report.md'), '# 周报\n本周完成阶段 B 收口。\n');
await writeFile(join(stageBArtifacts, 'command-demo.log'), 'command output for UI evidence\n');
const stageBRun = store.agents.startTurn(longTask.session.id, '生成本地文件与授权证据', null, randomUUID());
store.agents.event(longTask.session.id, stageBRun.id, {
  kind: 'status', exitCode: null, text: '读取附带的项目计划',
  fileContext: { items: [{ id: randomUUID(), label: 'plan.md', kind: 'file' }] },
  localFileAction: {
    action: 'write', outcome: 'completed', scope: 'artifact', path: 'weekly-report.md',
    sizeBytes: 42, summary: '已生成受管周报产物',
  },
});
store.agents.event(longTask.session.id, stageBRun.id, {
  kind: 'status', exitCode: null, text: '等待文件夹授权',
  approval: {
    approvalId: randomUUID(), phase: 'approved', capability: 'local_files',
    actionSummary: '写入「granted-folder」中的 plan.md', targetApp: 'Finder',
    riskReason: '会修改你授权文件夹中的既有文件', detailLines: ['文件夹：granted-folder', '文件：plan.md'],
    grantScopeOptions: ['task', 'persistent'], grantedScope: 'task',
  },
});
store.agents.event(longTask.session.id, stageBRun.id, {
  kind: 'status', exitCode: null, text: '已修改授权文件 plan.md',
  localFileAction: {
    action: 'edit', outcome: 'completed', scope: 'grant', absolutePath: stageBGrantCanonical,
    backupId: stageBBackupId, sizeBytes: Buffer.byteLength(stageBGrantOriginal),
    summary: '已修改授权文件 plan.md',
  },
});
store.agents.event(longTask.session.id, stageBRun.id, {
  kind: 'status', exitCode: null, text: '已生成命令日志',
  commandAction: {
    command: 'printf weekly-report', cwd: stageBArtifacts, tier: 2, network: false, writable: true,
    exitCode: 0, truncated: true, logPath: 'command-demo.log',
  },
});
store.agents.finishTurn(longTask.session.id, stageBRun.id, 'succeeded', '本地文件与授权证据已生成。', null);

const retryText = '修复登录按钮，保留原接口';
if (opts.preset === 'codex') {
  const ongoing = randomUUID();
  store.externalSessions.register(ongoing, 'smoke-ongoing', '/projects/docs', '说明文档');
  const started = randomUUID();
  store.externalSessions.record({
    dispatchId: started, externalSessionId: ongoing, homeRunId: randomUUID(), kind: 'initial',
    userRawText: '整理说明文档', deliveryMode: 'started', receiptState: 'running',
    externalTurnId: 'current', createdAt: new Date().toISOString(),
  });
  store.externalSessions.receipt(started, 'running', 'started', 'current');
  for (const queued of [false, true]) {
    const dispatchId = randomUUID();
    store.externalSessions.record({
      dispatchId, externalSessionId: ongoing, homeRunId: randomUUID(), kind: 'supplement',
      userRawText: queued ? '补充示例' : '保留小标题',
      deliveryMode: queued ? 'queued_next_turn' : 'appended_current_turn',
      receiptState: queued ? 'queued' : 'running', externalTurnId: queued ? null : 'current',
      createdAt: new Date().toISOString(),
    });
    if (!queued) store.externalSessions.receipt(dispatchId, 'running', 'appended_current_turn', 'current');
  }
  const externalSessionId = randomUUID();
  store.externalSessions.register(externalSessionId, 'smoke-thread', '/projects/shop', '登录改进');
  store.externalSessions.record({
    dispatchId: randomUUID(), externalSessionId, homeRunId: randomUUID(), kind: 'initial',
    userRawText: retryText, deliveryMode: 'started', receiptState: 'unknown', externalTurnId: null,
    createdAt: new Date().toISOString(),
  });
  await writeFile(join(dataDir, 'external-agents.json'), JSON.stringify({
    codex: { enabled: true, consentAcceptedAt: new Date().toISOString() },
    developerToolOrder: ['wick', 'codex'], confirmedProjectPaths: ['/projects/shop'],
  }));
}
store.close();
if (opts.preset === 'onboarding') {
  const database = join(dataDir, TASK_DATABASE);
  await Promise.all([rm(database, { force: true }), rm(`${database}-wal`, { force: true }), rm(`${database}-shm`, { force: true })]);
}

const themes = opts.theme === 'both' ? ['dark', 'light'] : [opts.theme];
await writeFile(join(dataDir, 'window-state.json'), JSON.stringify({
  version: 3,
  hotkey: 'Alt+Space',
  stealth: false,
  theme: themes[0],
  reduceMotion: false,
  homeTaskId: home.task.id,
  todoPanelOpen: true,
}));
await writeFile(
  join(appDir, 'package.json'),
  JSON.stringify({ name: 'wick-ui-smoke', version: '1.0.0', type: 'module', main: 'dist/electron/main.mjs' }),
);
await symlink(join(rootDir, 'node_modules'), join(appDir, 'node_modules'), 'dir');
await cp(join(rootDir, 'dist'), join(appDir, 'dist'), { recursive: true });

const env = Object.fromEntries(
  Object.entries(process.env).filter(([k, v]) => k !== 'ELECTRON_RUN_AS_NODE' && typeof v === 'string'),
);
// Never probe a real account or launch an installed CLI from a smoke profile.
const codexFixture = `#!${process.execPath}
const fs = require('node:fs');
if (process.argv[2] !== 'app-server') process.exit(1);
const input = require('node:readline').createInterface({ input:process.stdin });
const send = message => console.log(JSON.stringify(message));
const seen = new Set();
const watcher = fs.watch(__dirname, (_, file) => {
  if (!file?.startsWith('request-') || seen.has(file)) return;
  const request = JSON.parse(fs.readFileSync(__dirname+'/'+file,'utf8'));
  seen.add(file);
  send(request);
});
input.on('close', () => watcher.close());
input.on('line', line => {
  const {method,id,params,result} = JSON.parse(line);
  if (id == null) return;
  if (!method) {
    const target = __dirname+'/reply-'+id;
    fs.writeFileSync(target+'.tmp', JSON.stringify(result));
    return fs.renameSync(target+'.tmp', target);
  }
  if (params?.threadId?.startsWith('smoke-mobile-')) {
    if (method === 'thread/resume' || method === 'thread/read') {
      return send({ id, result: { thread: { id: params.threadId, cwd: '/projects/login',
        status: { type: 'idle' }, turns: [{ id: 'desktop', status: 'completed', items: [] }] } } });
    }
    if (method === 'turn/start') {
      fs.appendFileSync(__dirname+'/'+params.threadId, JSON.stringify(params)+'\\n');
      return send({ id, result: { turn: { id: 'mobile' } } });
    }
  }
  const turns = params?.threadId === 'smoke-ongoing' ? [{id:'current',status:'inProgress'}] : [];
  send({id,result:method === 'thread/read' ? {thread:{id:params.threadId,turns}} : {}});
});`;
await writeFile(join(workRoot, 'codex'), opts.preset === 'codex' ? codexFixture : '#!/bin/sh\nexit 1\n', { mode: 0o700 });
env.PATH = workRoot + ':' + env.PATH;
env.WICK_USER_DATA_DIR = profile;
// 确定性假采集：避免烟测触发 macOS 麦克风 TCC 弹窗。
env.WICK_VOICE_SMOKE_MOCK = '1';
// 确定性桌面操控急停条：不连接真实辅助功能，也不注入任何输入。
env.WICK_DESKTOP_SMOKE_MOCK = '1';
env.WICK_BRIDGE_PORT = '0';
delete env.ELECTRON_RENDERER_URL;

const consoleErrors = [];
const pageErrors = [];
const shots = [];
let app;
let main;
let companion;
let smokeBrowserSocket = null;

try {
  app = await electron.launch({ executablePath: electronPath, args: [appDir], env });
  companion = await app.firstWindow({ timeout: 25000 });
  await companion.waitForLoadState('domcontentloaded');
  assert.ok(companion.url().includes('window=companion'), `启动首窗应为灵动岛，实际为 ${companion.url()}`);
  await companion.waitForFunction(() => Boolean(window.wick?.openMainWindow));
  assert.equal(app.windows().length, 1, '启动应用只应拉起灵动岛，不得弹出工作台');
  await companion.evaluate(() => window.wick.openMainWindow({ view: 'workbench' }));
  const deadline = Date.now() + 25000;
  while (app.windows().length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  const pages = app.windows();
  await Promise.all(pages.map(p => p.waitForLoadState('domcontentloaded')));
  // Stub only the native picker boundary; the host still validates/stages the returned path.
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, fileContextFixture);
  const pickImage = async (page, input, mixed = false) => {
    await app.evaluate(({ dialog }, filePaths) => {
      const original = dialog.showOpenDialog;
      dialog.showOpenDialog = async () => {
        dialog.showOpenDialog = original;
        return { canceled: false, filePaths };
      };
    }, mixed ? [fileContextFixture, pickedImageFixture] : [pickedImageFixture]);
    await page.getByRole('button', { name: '添加文件', exact: true }).click();
    const remove = page.getByRole('button', { name: '移除图片 选中的图片.PNG' });
    await remove.waitFor({ state: 'visible', timeout: 5000 });
    assert.equal(await page.getByRole('button', { name: '移除文件 选中的图片.PNG' }).count(), 0);
    await checkImageTiles(input, 1);
    if (mixed) await checkFileTile(input);
    assert.ok(await input.evaluate(el => document.activeElement === el), '选择图片后焦点应回到同一输入框');
    await remove.click();
    await remove.waitFor({ state: 'detached' });
    assert.ok(await input.evaluate(el => document.activeElement === el));
  };
  main = pages.find(p => p.url().includes('window=main'));
  companion = pages.find(p => p.url().includes('window=companion'));
  assert.ok(main, 'Main Electron window not found');
  assert.ok(companion, 'Companion Electron window not found');
  main.on('pageerror', err => pageErrors.push(err.message));
  main.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });
  companion.on('pageerror', err => pageErrors.push(err.message));
  companion.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text()); });

  await main.setViewportSize({ width: opts.width, height: opts.height });
  // Pair a disposable browser through the real loopback protocol so BrowserTargetPicker has a live tab.
  // This is fixture arrangement only; proof still comes from selecting the tab in the rendered composers.
  const bridgeInfo = await main.evaluate(() => window.wick.getBrowserBridgeInfo());
  assert.ok(bridgeInfo.port, 'smoke bridge must listen on an ephemeral port');
  smokeBrowserSocket = new WebSocket(`ws://127.0.0.1:${bridgeInfo.port}/bridge`);
  await new Promise((resolveOpen, rejectOpen) => {
    const timer = setTimeout(() => rejectOpen(new Error('smoke browser websocket open timeout')), 5000);
    smokeBrowserSocket.addEventListener('open', () => { clearTimeout(timer); resolveOpen(true); }, { once: true });
    smokeBrowserSocket.addEventListener('error', () => { clearTimeout(timer); rejectOpen(new Error('smoke browser websocket failed')); }, { once: true });
  });
  smokeBrowserSocket.send(JSON.stringify({ type: 'pair_request', browserId: 'smoke-chrome', browserName: 'Chrome' }));
  await expect.poll(() => main.evaluate(async () => (await window.wick.getBrowserTree()).pendingPairings.length),
    { timeout: 30_000 }).toBe(1);
  const pairingRequestId = await main.evaluate(() => window.wick.getBrowserTree().then(tree => tree.pendingPairings[0].requestId));
  await main.evaluate(requestId => window.wick.respondBrowserPairing({ requestId, approved: true }), pairingRequestId);
  smokeBrowserSocket.send(JSON.stringify({
    type: 'tabs_snapshot',
    tabs: [{ tabId: 8, windowId: 1, title: 'Smoke 示例页', url: 'https://example.com/', active: true, pinned: false }],
  }));
  await expect.poll(() => main.evaluate(async () => (await window.wick.getBrowserTree()).browsers.some(browser =>
    browser.browserId === 'smoke-chrome' && browser.tabs.some(tab => tab.tabId === 8 && tab.title === 'Smoke 示例页'))),
    { timeout: 30_000 }).toBe(true);
  const homeEntry = main.getByRole('button', { name: 'Wick · 专属对话', exact: true });
  await homeEntry.waitFor({ state: 'visible', timeout: 15000 });
  assert.equal(await main.getByTestId('create-task').count(), 0);
  assert.equal(await main.getByRole('button', { name: /新建任务/ }).count(), 0);
  await main.bringToFront();
  await main.waitForTimeout(250);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=main'))?.focus();
  });
  await expect.poll(() => companion.evaluate(async () => (await window.wick.getCompanionState()).surface),
    { timeout: 30_000 }).toBe('desktop_control');
  const companionVisible = await app.evaluate(({ BrowserWindow }) => {
    const companion = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=companion'));
    return companion ? companion.isVisible() : null;
  });
  assert.equal(companionVisible, true, 'Main window focus must keep the island visible without blocking it');

  // Stage C quiet rows: commitments/mutes never change the island surface, so they can be seeded
  // after the startup check and before the cognition panel opens.
  const seedStageCQuiet = async () => {
    if (opts.preset === 'onboarding') return;
    const now = Date.now();
    const stageCStore = new Store(join(dataDir, TASK_DATABASE));
    const at = new Date(now).toISOString();
    stageCStore.proactivity.insertCommitment({
      id: randomUUID(), summary: '复查登录材料', condition: '两份材料的登录方式仍然不一致',
      entityRefs: [], taskId: null, checkAt: new Date(now + 3_600_000).toISOString(),
      expiresAt: new Date(now + 7_200_000).toISOString(), status: 'pending', resultSummary: null,
      createdAt: at, updatedAt: at,
    });
    stageCStore.proactivity.insertCommitment({
      id: randomUUID(), summary: '核对构建', condition: '构建仍然失败',
      entityRefs: [], taskId: null, checkAt: new Date(now - 7_200_000).toISOString(),
      expiresAt: new Date(now - 3_600_000).toISOString(), status: 'resolved_silently',
      resultSummary: '构建已恢复，无需打扰。', createdAt: at, updatedAt: at,
    });
    stageCStore.proactivity.insertMute({
      id: randomUUID(), scopeKind: 'category', scopeKey: 'review', label: '审阅提醒（24 小时）',
      expiresAt: new Date(now + 24 * 3_600_000).toISOString(), createdAt: at,
    });
    stageCStore.proactivity.insertMute({
      id: randomUUID(), scopeKind: 'entity', scopeKey: 'task:login', label: '登录材料（永久）',
      expiresAt: null, createdAt: at,
    });
    stageCStore.close();
  };
  await seedStageCQuiet();

  const seedStageCOffers = async () => {
    const now = Date.now();
    const at = new Date(now).toISOString();
    const expiresAt = new Date(now + 24 * 3_600_000).toISOString();
    const stageCStore = new Store(join(dataDir, TASK_DATABASE));
    const deliveryTask = stageCStore.workspace.createTask({ title: '登录材料待查看', model });
    const run = stageCStore.agents.startTurn(deliveryTask.session.id, '核对登录材料', null, randomUUID());
    const standaloneId = randomUUID();
    stageCStore.proactivity.insertOffer({
      id: standaloneId, sourceKind: 'dreamer_candidates', dedupKey: 'smoke:standalone-offer',
      evidenceFingerprint: 'smoke:standalone-fp', category: 'review', taskId: null,
      title: '晨间候选：先整理今日会议要点', reason: '昨晚提到今天要交周报，可以先列出会议重点。',
      actions: [{ id: 'ask', label: '让 Wick 看看', kind: 'dispatch_home', prompt: '请先整理今日会议要点' }],
      preview: '今日 10:00 产品评审 / 14:00 设计对齐',
      invalidation: { expiresAt }, status: 'active', expiresAt,
      surfacedAt: at, respondedAt: null, createdAt: new Date(now + 1000).toISOString(),
    });
    const mergedOfferId = randomUUID();
    stageCStore.proactivity.insertOffer({
      id: mergedOfferId, sourceKind: 'task_settled', dedupKey: 'smoke:task-delivery-offer',
      evidenceFingerprint: 'smoke:delivery-fp', category: 'task_settled', taskId: deliveryTask.task.id,
      title: '继续核对登录流程', reason: '登录方式会影响表单和测试用例。',
      actions: [
        { id: 'open', label: '查看任务', kind: 'open_workbench', taskId: deliveryTask.task.id },
        { id: 'ask', label: '继续核对', kind: 'dispatch_task', taskId: deliveryTask.task.id, prompt: '继续核对登录材料' },
      ],
      preview: '可整理两种方案的差异，列出待确认项。',
      invalidation: { expiresAt, boundTaskId: deliveryTask.task.id, boundRunId: run.id },
      status: 'active', expiresAt, surfacedAt: at, respondedAt: null, createdAt: at,
    });
    stageCStore.close();
    return {
      taskId: deliveryTask.task.id, sessionId: deliveryTask.session.id, runId: run.id,
      offerIds: [standaloneId, mergedOfferId],
    };
  };

  for (const theme of themes) {
    await main.evaluate(t => window.wick.setAppPreferences({ theme: t }), theme);
    await main.waitForTimeout(250);
    // Isolate theme passes: a previous pass may leave the island drawer/surface open while the
    // next pass hides the main window, which turns a shared-window smoke into a focus race.
    await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' })).catch(() => {});
    await app.evaluate(({ BrowserWindow }) => {
      const mainWindow = BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=main'));
      mainWindow?.show();
      mainWindow?.focus();
    });
    await main.bringToFront();
    assert.equal(await main.locator('.browser-dot').count(), 0, '顶栏不得再出现旧版浏览器连接数胶囊');
    for (const name of ['附加网页', '网页标签', '选择任务目的地']) {
      assert.equal(await main.getByRole('button', { name }).count(), 0, `Composer 不得再出现手动选择器：${name}`);
      assert.equal(await companion.getByRole('button', { name }).count(), 0, `灵动岛不得再出现手动选择器：${name}`);
    }

    if (opts.preset === 'materials') {
      const db = new Store(join(dataDir, TASK_DATABASE));
      const report = db.workspace.createTask({ title: '本周工作简报', model });
      const run = db.agents.startTurn(report.session.id, '整理本周登录流程的待办，并标明还需要谁来决定。', null);
      db.agents.finishTurn(report.session.id, run.id, 'succeeded',
        '登录体验 · 本周跟进\n\n先检查登录按钮有没有收到点击，再对照请求记录定位问题。\n\n需要决定\n超时后是否保留用户已填的邮箱？\n\n待核实\n手机端的窄屏布局和键盘导航。', null);
      db.close();
      await smokeMaterials({
        app, main, companion, theme, outDir: opts.outDir, workRoot, shots, consoleErrors, pageErrors,
        taskId: longTask.task.id, reportId: report.task.id,
        pasteImages, chart: makeChartPng().toString('base64'),
      });
      continue;
    }
    if (opts.preset === 'codex') {
      const frontCard = companion.getByTestId('island-current-task');
      const chooseCard = async title => {
        await frontCard.getByRole('combobox', { name: '发送目标' }).click({ timeout: 5000 });
        await companion.getByRole('searchbox', { name: '搜索任务' }).fill(title);
        await companion.getByRole('option', { name: '追问：' + title, exact: true }).click({ timeout: 5000 });
        assert.equal(await frontCard.locator('#island-front-title').innerText(), title);
        assert.doesNotMatch(await frontCard.innerText(), /\/projects|npm test|命令记录|退出码/);
      };
      const showDetails = () => frontCard.getByRole('button', { name: '查看详情' }).click();
      const checkRetry = async (page, surface) => {
        if (surface === 'island') {
          await chooseCard('说明文档');
          await frontCard.getByText(/已排入下一轮/).waitFor();
          await showDetails();
          const supplement = page.getByRole('button', { name: /1 条补充/ });
          const detail = page.getByText('保留小标题', { exact: true });
          assert.equal(await detail.count(), 0);
          await supplement.click();
          await detail.waitFor({ state: 'visible' });
          assert.equal(await detail.locator('..').getByText('本轮已收到').count(), 1);
          await page.getByText('已排入下一轮，当前执行仍可能继续', { exact: true }).waitFor();
          assert.equal(await page.locator('.island-receipt').filter({ hasText: '/projects/docs' }).count(), 1);
          assert.equal(await page.getByRole('button', { name: '打开原会话', exact: true }).count(), 0);
          await supplement.click();
          assert.equal(await detail.count(), 0);
          await page.getByRole('button', { name: '返回摘要' }).click();
          await chooseCard('登录改进');
          await frontCard.getByText(/不会自动重发/).waitFor();
          await showDetails();
        } else {
          const ongoing = page.locator('.home-task-ref').filter({ hasText: '保留小标题' });
          const uncertain = page.locator('.home-task-ref').filter({ hasText: retryText });
          await ongoing.getByRole('status').filter({ hasText: /已排入下一轮/ }).waitFor({ timeout: 5000 });
          assert.doesNotMatch(await ongoing.innerText(), /原话|保留小标题|projects|已开工/);
          assert.equal(await ongoing.getByRole('button', { name: '打开原会话', exact: true }).count(), 0);
          await ongoing.getByText('交办详情').click();
          await ongoing.getByText('本轮已收到', { exact: true }).waitFor({ timeout: 5000 });
          await ongoing.getByText('交办详情').click();
          await uncertain.getByText('交办详情').click();
        }
        await page.getByText(retryText, { exact: true }).scrollIntoViewIfNeeded();
        await page.getByText(/\/projects\/shop/).first().waitFor();
        const card = page.locator('.home-task-ref, .island-receipt').filter({ hasText: retryText });
        assert.equal(await card.count(), 1);
        assert.equal(await card.getByRole('button', { name: '打开原会话', exact: true }).count(), 0);
        const retry = page.getByRole('button', { name: '重新投递', exact: true });
        await retry.click();
        await page.getByText(/可能重复执行/).scrollIntoViewIfNeeded();
        await page.getByRole('button', { name: '仅重投原话', exact: true }).waitFor();
        const shot = join(opts.outDir, `codex-${surface}-${theme}.png`);
        await page.screenshot({ path: shot, animations: 'disabled' });
        shots.push(shot);
        await page.getByRole('button', { name: '取消', exact: true }).click();
        await retry.waitFor();
      };
      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: 'Wick · 专属对话' }).click();
      await checkRetry(main, 'main');
      if (theme === themes[0]) await companion.evaluate(() => window.wick.stopDesktopControl());
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=main'))?.hide());
      await companion.bringToFront();
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
      await ensureCompanionDrawer(companion, '回执');
      await companion.getByRole('button', { name: /^任务 / }).click();
      await frontCard.waitFor();
      await checkRetry(companion, 'island');
      assert.equal(await companion.locator('.island-receipt').filter({ hasText: '/projects/docs' }).count(), 0);
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
      const live = companion.getByLabel('后台任务实况');
      await live.getByText('已收到补充').waitFor({ timeout: 5000 });
      assert.equal(new Set(await live.locator('.island-wing-title').allTextContents()).size, 2);
      assert.doesNotMatch(await live.innerText(), /projects|保留小标题/);
      const liveShot = join(opts.outDir, `codex-live-island-${theme}.png`);
      await assertIslandBlack(companion);
      await companion.screenshot({ path: liveShot, animations: 'disabled' });
      shots.push(liveShot);

      // Seed a completed turn after checking the live tasks, then refresh both windows through the host.
      const db = new Store(join(dataDir, TASK_DATABASE));
      const externalSessionId = randomUUID();
      const currentSessionLabel = () => companion.evaluate(async id => {
        const records = (await window.wick.getCompanionState()).projection.externalReceipts;
        const sessions = [...new Set(records.map(record => record.externalSessionId))];
        return sessions.length > 1 && sessions.includes(id) ? 'Codex ' + (sessions.indexOf(id) + 1) : null;
      }, externalSessionId);
      const thread = randomUUID();
      const dispatchId = randomUUID();
      const turn = randomUUID();
      const homeRunId = randomUUID();
      const followupId = randomUUID();
      try {
        db.externalSessions.register(externalSessionId, thread, '/projects/shop', '登录页');
        db.externalSessions.record({
          dispatchId, externalSessionId, homeRunId, kind: 'initial', userRawText: '检查登录页',
          deliveryMode: 'started', receiptState: 'running', externalTurnId: turn, createdAt: new Date().toISOString(),
        });
        db.externalSessions.receipt(dispatchId, 'running', 'started', turn);
        db.externalSessions.finish(thread, turn, 'completed', { dispatchId, drainQueue: false, verification: {
          requirements: ['检查登录页'], reportedItems: ['修复登录按钮'], verifiedItems: ['接口未改动'],
          unverifiedGaps: ['移动端表现'], pendingNextTurnSupplements: ['保留配色'], needsUserDecision: [],
          wickTokens: 0, externalTokens: null, read: false, followupId, pendingFollowup: true,
        }, followup: {
          externalSessionId, homeRunId, dispatchId: followupId, kind: 'evidence_followup', userRawText: '内部只读补查',
          deliveryMode: 'started', receiptState: 'accepted', externalTurnId: randomUUID(), createdAt: new Date().toISOString(),
        } });
      } finally { db.close(); }
      await main.evaluate(id => window.wick.externalSessionsSetFollow({ externalSessionId: id, followState: 'following' }), externalSessionId);
      const brief = main.getByRole('region', { name: '工作简报' });
      const delivery = companion.getByTestId('island-delivery-card');
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true }));
      await chooseCard('登录页');
      await showDetails();
      const checking = companion.locator('.island-receipt').filter({ hasText: '检查登录页' });
      await checking.getByText('正在核对证据', { exact: true }).waitFor({ timeout: 5000 });
      await checking.scrollIntoViewIfNeeded();
      const projection = await companion.evaluate(async () => (await window.wick.getCompanionState()).projection);
      assert.deepEqual(projection.externalReceipts.filter(r => r.checkingEvidence).map(r => r.dispatchId), [dispatchId]);
      assert.equal(projection.externalReceipts.filter(r => r.userRawText === retryText && r.receiptState === 'unknown').length, 1);
      assert.doesNotMatch(JSON.stringify(projection).replace(retryText, ''), /内部只读补查|修复登录按钮|接口未改动/);
      assert.equal(await delivery.count(), 0);
      assert.equal(await brief.count(), 0);
      const checkingShot = join(opts.outDir, `codex-checking-${theme}.png`);
      await companion.screenshot({ path: checkingShot, animations: 'disabled' });
      shots.push(checkingShot);
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=main')).showInactive());
      const historyItem = main.locator('.home-task-ref').filter({ hasText: '检查登录页' });
      const checkingLabel = historyItem.getByText('正在核对证据', { exact: true });
      await checkingLabel.waitFor({ timeout: 5000 });
      const pendingItem = historyItem.filter({ hasText: '正在核对证据' });
      await pendingItem.getByRole('button', { name: '停止跟进', exact: true }).click({ timeout: 5000 });
      const stoppedItem = historyItem.filter({ hasText: '已停止跟进' });
      await stoppedItem.getByText('已停止跟进', { exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await checkingLabel.count(), 0);
      assert.equal(await stoppedItem.getByText('这次交办已结束', { exact: true }).count(), 1);
      assert.deepEqual(await main.evaluate(async () => (await window.wick.externalSessionsList())
        .filter(s => s.followState === 'stopped').map(s => s.externalSessionId)), [externalSessionId]);
      await stoppedItem.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      assert(await stoppedItem.getByRole('status').evaluate(el => {
        const { left, top, height } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + 2, top + height / 2));
      }));
      const stoppedShot = join(opts.outDir, `codex-stopped-${theme}.png`);
      await main.screenshot({ path: stoppedShot, animations: 'disabled' });
      shots.push(stoppedShot);
      await main.evaluate(id => window.wick.externalSessionsSetFollow({ externalSessionId: id, followState: 'following' }), externalSessionId);
      await checkingLabel.waitFor({ timeout: 5000 });
      const done = new Store(join(dataDir, TASK_DATABASE));
      try {
        const owner = done.externalSessions.list().find(s => s.externalSessionId === externalSessionId)
          .dispatches.find(d => d.dispatchId === dispatchId);
        done.externalSessions.finalizeFollowup(owner, []);
      } finally { done.close(); }
      await main.evaluate(id => window.wick.externalSessionsSetFollow({ externalSessionId: id, followState: 'following' }), externalSessionId);
      await brief.getByRole('button', { name: '标为已读', exact: true }).waitFor({ timeout: 5000 });
      for (const panel of [brief, delivery]) {
        await panel.getByRole('button', { name: '打开原会话', exact: true }).waitFor({ timeout: 5000 });
        for (const text of ['修复登录按钮（Codex 自报）', '接口未改动', '未核实 · 移动端表现', '补充已排到下一轮，本轮未生效']) {
          await panel.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
        }
      }
      await checkDeliveryCollapse(companion);
      // A hidden BrowserWindow stops producing frames; show it without dismissing the island.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=main')).showInactive());
      await brief.scrollIntoViewIfNeeded();
      for (const [page, name] of [[main, 'main'], [companion, 'island']]) {
        if (page === companion) await assertIslandBlack(page);
        const shot = join(opts.outDir, `codex-brief-${name}-${theme}.png`);
        await page.screenshot({ path: shot, animations: 'disabled' });
        shots.push(shot);
      }
      await delivery.getByRole('button', { name: '收起', exact: true }).click();
      await delivery.waitFor({ state: 'hidden', timeout: 3000 });
      const long = new Store(join(dataDir, TASK_DATABASE));
      try {
        const { verification } = long.externalSessions.list().find(s => s.externalSessionId === externalSessionId)
          .dispatches.find(d => d.dispatchId === dispatchId);
        long.externalSessions.updateVerification(dispatchId, {
          ...verification,
          verifiedItems: [...verification.verifiedItems, ...Array.from({ length: 50 },
            (_, i) => `命令记录（协议）· npm test -- case-${i + 1} · 退出码 0`)],
        });
      } finally { long.close(); }
      await main.evaluate(id => window.wick.externalSessionsSetFollow({ externalSessionId: id, followState: 'following' }), externalSessionId);
      await delivery.waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await delivery.getByText('命令记录 · 50 条', { exact: true }).count(), 0);
      await delivery.getByText('完整报告', { exact: true }).click();
      await delivery.getByText('命令记录 · 50 条', { exact: true }).click({ timeout: 3000 });
      await delivery.getByText(/case-50 · 退出码 0/).waitFor();
      const longShot = join(opts.outDir, `codex-brief-long-${theme}.png`);
      await companion.screenshot({ path: longShot, animations: 'disabled' });
      shots.push(longShot);
      assert(await delivery.locator('.island-card-body').evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop === 0));
      // Playwright click auto-scrolls. Check both edges before it can hide a clipped action.
      for (const name of ['将简报放到桌面', '打开原会话', '已读']) {
        assert(await delivery.getByRole('button', { name, exact: true }).evaluate(el => {
          const { left, top, bottom, width } = el.getBoundingClientRect();
          return [top + 2, bottom - 2].every(y => el.contains(document.elementFromPoint(left + width / 2, y)));
        }), `长简报初始位置未完整显示${name}`);
      }
      await smokeCodexMaterial({ app, companion, outDir: opts.outDir, shots, theme, consoleErrors, pageErrors });
      await delivery.getByRole('button', { name: '已读', exact: true }).click();
      await delivery.waitFor({ state: 'hidden' });
      await brief.getByText(/未核实.*移动端/).waitFor({ state: 'hidden' });
      await main.getByText(/未核实.*移动端/).first().waitFor();
      await companion.bringToFront();
      await live.getByText('已收到补充').click({ timeout: 5000 });
      await chooseCard('登录页');
      await showDetails();
      const recent = companion.locator('.island-codex-report');
      const recentState = await companion.evaluate(async () => (await window.wick.getCompanionState()).projection);
      const activeSessions = new Set(recentState.externalReceipts.map(record => record.externalSessionId));
      assert.ok(activeSessions.size >= 2 && !activeSessions.has(externalSessionId));
      assert.equal(recentState.recentExternalDelivery.external.externalSessionId, externalSessionId);
      assert.equal(recentState.recentExternalDelivery.taskId, dispatchId);
      assert.equal(await recent.locator(':scope > strong').innerText(), '登录页');
      await recent.getByText('未核实 · 移动端表现', { exact: true }).waitFor({ timeout: 5000 });
      await recent.getByRole('button', { name: '打开原会话', exact: true }).waitFor({ timeout: 5000 });
      assert.equal(await recent.getByRole('button', { name: '已读', exact: true }).count(), 0);
      const recentShot = join(opts.outDir, `codex-recent-island-${theme}.png`);
      await companion.screenshot({ path: recentShot, animations: 'disabled' });
      shots.push(recentShot);
      await companion.keyboard.press('Escape');
      await frontCard.waitFor({ timeout: 3000 });
      await companion.keyboard.press('Escape');
      await companion.locator('.island-drawer').waitFor({ state: 'hidden', timeout: 5000 });
      // Exercise live IPC and both approval surfaces through the disposable CLI.
      const active = new Store(join(dataDir, TASK_DATABASE));
      const current = randomUUID();
      try {
        active.externalSessions.record({
          dispatchId:current, externalSessionId, homeRunId:randomUUID(), kind:'supplement', userRawText:'确认提示方式',
          deliveryMode:'started', receiptState:'running', externalTurnId:current, createdAt:new Date().toISOString(),
        });
        active.externalSessions.receipt(current, 'running', 'started', current);
      } finally { active.close(); }
      const ask = async (method, extra) => {
        const id = randomUUID();
        const params = { threadId:thread, turnId:current, itemId:id, ...extra };
        await writeFile(join(workRoot,'next.json'), JSON.stringify({id,method,params}));
        await rename(join(workRoot,'next.json'), join(workRoot,'request-'+id));
        return join(workRoot,'reply-'+id);
      };
      const shotPair = async label => {
        for (const [page, surface] of [[main,'main'],[companion,'island']]) {
          const path = join(opts.outDir, 'codex-'+label+'-'+surface+'-'+theme+'.png');
          await page.screenshot({path,animations:'disabled'});
          shots.push(path);
        }
      };
      const reply = await ask('item/tool/requestUserInput', {isBlocking:true, questions:[
        {id:'placement',header:'提示',question:'登录失败时，在哪里显示提示？',isOther:true,
          options:[{label:'输入框下方',description:'靠近出错的位置'},{label:'页面顶部',description:'在表单上方统一提示'}]},
      ]});
      const approval = companion.getByTestId('island-approval-card');
      await approval.getByRole('button',{name:'语音输入'}).click({timeout:5000});
      await expect.poll(() => companion.evaluate(async () => (await window.wick.getVoiceState()).phase),
        { timeout: 5000 }).toBe('listening');
      await approval.getByRole('button',{name:'停止并识别'}).click({timeout:5000});
      await companion.waitForFunction(() => {
        const answer = document.querySelector('[data-testid="island-approval-card"] textarea');
        return answer instanceof HTMLTextAreaElement && answer.value.includes('语音输入的冒烟测试');
      }, undefined, {timeout:5000});
      assert.equal(await brief.getByRole('textbox',{name:'登录失败时，在哪里显示提示？'}).inputValue(), '');
      await approval.getByRole('radio',{name:/输入框下方/}).check({timeout:5000});
      const mainOption = brief.getByRole('radio', { name: /输入框下方/ });
      assert.equal(await mainOption.isChecked(), false);
      assert.equal(await mainOption.evaluate(el => getComputedStyle(el).colorScheme), theme);
      await brief.getByText('登录失败时，在哪里显示提示？').scrollIntoViewIfNeeded();
      await shotPair('question');
      await approval.getByRole('button',{name:'提交回答'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(await readReplyJson(reply),{answers:{placement:{answers:['输入框下方']}}});
      // Real Chromium, SQLite, IPC and an isolated App Server protocol fixture.
      const seed = new Store(join(dataDir, TASK_DATABASE));
      const weekly = seed.workspace.createTask({ title: '本周周报', model });
      const review = seed.workspace.createTask({ title: '文稿核对', model });
      const progress = seed.agents.startTurn(weekly.session.id, '汇总进度', null, randomUUID());
      seed.close();
      const refresh = row => companion.evaluate(({ id, title }) => window.wick.renameTask({ taskId: id, title }), row.task);
      await refresh(weekly);
      const question = '遇到超时应该怎么处理？';
      const target = await ask('item/tool/requestUserInput', { isBlocking: true, questions: [
        { id: 'timeout', header: '超时', question, isOther: true, options: [
          { label: '保留输入', description: '减少重复填写' }, { label: '清空输入', description: '重新输入邮箱' },
        ] },
      ] });
      const own = approval.getByRole('textbox', { name: question });
      await own.fill('先保留', { timeout: 5000 });
      const record = new Store(join(dataDir, TASK_DATABASE));
      record.agents.finishTurn(weekly.session.id, progress.id, 'succeeded', '本周完成登录页联调，移动端待复核。', null);
      record.close();
      await refresh(weekly);
      const next = companion.getByRole('button', { name: '查看结果 · 本周周报' });
      await next.waitFor({ timeout: 5000 });
      assert.equal(await own.inputValue(), '先保留');
      const snap = async name => {
        const path = join(opts.outDir, 'codex-' + name + '-' + theme + '.png');
        await assertIslandBlack(companion);
        await companion.screenshot({ path, animations: 'disabled' });
        shots.push(path);
      };
      await snap('draft');
      await next.click();
      await delivery.getByText('本周周报', { exact: true }).waitFor({ timeout: 5000 });
      const third = new Store(join(dataDir, TASK_DATABASE));
      const prompt = { requestId: randomUUID(), kind: 'input', prompt: '周报还需要补哪些数据？', options: [] };
      third.agents.event(review.session.id, null, {
        kind: 'status', exitCode: null, text: prompt.prompt,
        interaction: { requestId: prompt.requestId, phase: 'requested', request: prompt, answer: null, reason: null },
      });
      third.close();
      await refresh(review);
      const summary = companion.getByTestId('island-overflow-badge');
      await summary.getByText('工作简报').waitFor({ timeout: 5000 });
      assert.equal(await delivery.isVisible(), true, '新问题不可挤走正在查看的结果');
      await snap('result');
      await summary.click();
      const queue = companion.getByTestId('island-grouped-queue');
      await queue.getByRole('button', { name: '处理待办 · 文稿核对' }).waitFor({ timeout: 5000 });
      await companion.getByRole('button', { name: '待处理 3', exact: true }).waitFor({ timeout: 5000 });
      const sessionTitle = await currentSessionLabel();
      assert.ok(sessionTitle);
      assert.equal(await queue.getByRole('button', { name: '处理待办 · ' + sessionTitle + ' · 登录页', exact: true }).count(), 1);
      await snap('queue');
      await queue.getByRole('button', { name: '处理待办 · 文稿核对' }).click();
      const secondAnswer = approval.getByLabel('快速回复');
      assert.equal(await secondAnswer.inputValue({ timeout: 5000 }), '');
      await secondAnswer.fill('附上趋势图');
      await summary.click();
      await queue.getByRole('button', { name: /^处理待办 · (?!文稿核对)/ }).click();
      assert.equal(await own.inputValue({ timeout: 5000 }), '先保留');
      await own.fill('先保留原接口，提醒用户重试');
      await snap('return');
      await approval.getByRole('button',{ name: '提交回答' }).click();
      assert.deepEqual(await readReplyJson(target), { answers: { timeout: { answers: ['先保留原接口，提醒用户重试'] } } });
      assert.equal(await secondAnswer.inputValue({ timeout: 5000 }), '附上趋势图');
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=companion')).isFocused()), false, '提交完成须归还焦点');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), review.task.id);
      await companion.evaluate(id => window.wick.setCompanionSurface({ action: 'dismiss_delivery', clearUnreadTaskIds: [id] }), weekly.task.id);
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), weekly.task.id);
      const mcp = await ask('mcpServer/elicitation/request', {
        serverName:'演示日历', message:'允许读取今天的日程？', mode:'form',
        requestedSchema:{type:'object',properties:{decision:{type:'string',enum:['once','always']}},required:['decision']},
      });
      for (const panel of [brief,approval]) {
        await panel.getByText(/演示日历.*允许读取今天的日程/).waitFor({ timeout:5000 });
        assert.equal(await panel.getByRole('button',{name:/结束本轮|打开原会话/}).count(),0);
      }
      await shotPair('mcp');
      await approval.getByRole('button',{name:'批准本次'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(await readReplyJson(mcp),{action:'accept',content:{decision:'once'}});
      const prefix = ['npm','test'];
      const rule = {acceptWithExecpolicyAmendment:{execpolicy_amendment:prefix}};
      const command = await ask('item/commandExecution/requestApproval', {
        command:'npm test -- login', proposedExecpolicyAmendment:prefix, availableDecisions:['accept',rule,'cancel'],
      });
      for (const panel of [brief,approval]) {
        await panel.getByRole('button',{name:'始终允许…'}).click({timeout:5000});
        await panel.getByText(/命令前缀/).scrollIntoViewIfNeeded();
        assert.equal(await panel.getByRole('button',{name:/本次会话允许/}).count(),0);
      }
      await shotPair('persistent');
      await approval.getByRole('button',{name:'确认始终允许'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(await readReplyJson(command),{decision:rule});
      const file = await ask('item/fileChange/requestApproval',{grantRoot:workRoot});
      for (const panel of [brief,approval]) {
        await panel.getByRole('button',{name:'本次会话允许…'}).click({timeout:5000});
        await panel.getByText(/释放会话后失效/).scrollIntoViewIfNeeded();
        assert.equal(await panel.getByRole('button',{name:/始终允许/}).count(),0);
      }
      await shotPair('session');
      await brief.getByRole('button',{name:'确认本次会话允许'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(await readReplyJson(file),{decision:'acceptForSession'});
      const decline = await ask('item/fileChange/requestApproval', {});
      for (const panel of [brief,approval]) {
        await panel.getByRole('button',{name:'拒绝本次请求'}).waitFor({timeout:5000});
        assert.equal(await panel.getByRole('button',{name:/批准|结束本轮|打开原会话/}).count(),0);
      }
      await shotPair('decline');
      await brief.getByRole('button',{name:'拒绝本次请求'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(await readReplyJson(decline),{decision:'decline'});

      // Exercise real selection, IPC, SQLite and app-server transport, with a disposable CLI.
      const mobileSession = randomUUID();
      const mobileThread = 'smoke-mobile-' + theme;
      const original = randomUUID();
      const mobile = new Store(join(dataDir, TASK_DATABASE));
      try {
        mobile.externalSessions.register(mobileSession, mobileThread, '/projects/login', '修复登录按钮');
        mobile.externalSessions.record({
          dispatchId: original, externalSessionId: mobileSession, homeRunId: randomUUID(), kind: 'initial',
          userRawText: '修复登录按钮，检查手机端', deliveryMode: 'started', receiptState: 'running',
          externalTurnId: 'desktop', createdAt: new Date().toISOString(),
        });
        mobile.externalSessions.receipt(original, 'running', 'started', 'desktop');
        mobile.externalSessions.finish(mobileThread, 'desktop', 'completed', { dispatchId: original, drainQueue: false, verification: {
          requirements: ['修复登录按钮'], reportedItems: ['登录按钮现在可以点击了。\n- `npm test` 通过'],
          verifiedItems: ['接口未改动（git diff · 当前工作区接口文件）','测试通过（协议）· npm test · 退出码 0'],
          unverifiedGaps: ['移动端验证记录'], pendingNextTurnSupplements: [], needsUserDecision: ['是否需要进一步验证'],
          wickTokens: 0, externalTokens: null, read: false, followupId: null,
        } });
      } finally { mobile.close(); }
      await main.evaluate(externalSessionId => window.wick.externalSessionsSetFollow({ externalSessionId, followState: 'following' }), mobileSession);
      await delivery.getByRole('button', { name: '查看任务 修复登录按钮' }).click({ timeout: 5000 });
      await frontCard.getByText('修复登录按钮', { exact: true }).waitFor({ timeout: 5000 });
      assert.doesNotMatch(await frontCard.innerText(), /\/projects|npm test|命令记录|退出码/);
      const verifyMobile = frontCard.getByRole('button', { name: '也测下手机端' });
      await verifyMobile.waitFor({timeout: 5000});
      assert.match(await frontCard.innerText(), /手机端\s*待验证/);
      const captureDeck = async stage => {
        const path = join(opts.outDir, 'codex-' + stage + '-' + theme + '.png');
        await companion.screenshot({path, animations:'disabled'});
        shots.push(path);
      };
      await captureDeck('deck');
      const draft = companion.getByTestId('companion-command-input');
      await draft.fill('先保留这份草稿');
      await verifyMobile.click({timeout: 5000});
      await expect.poll(() => companion.evaluate(async session => (await window.wick.getCompanionState())
        .projection.externalReceipts?.filter(r => r.externalSessionId === session && r.receiptState === 'running').length, mobileSession),
        {timeout: 5000}).toBe(1);
      const messages = (await readFile(join(workRoot, mobileThread), 'utf8')).trim().split('\n').map(line => JSON.parse(line));
      assert.equal(messages.length, 1);
      assert.equal(messages[0].threadId, mobileThread);
      assert.deepEqual(messages[0].input, [{type:'text', text:'请对上一轮的改动执行移动端测试，报告实际验证步骤和结果。若无法执行，请说明原因和未验证项。', text_elements:[]}]);
      assert.equal(await draft.inputValue(), '先保留这份草稿');
      assert.equal(await verifyMobile.count(), 0);
      assert.doesNotMatch(await frontCard.innerText(), /手机端已通过|移动端测试已通过/);
      await captureDeck('followup');
      assert.equal(await frontCard.locator('#island-front-title').innerText(), '修复登录按钮');

      continue;
    }
    if (opts.preset !== 'onboarding') {
      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: 'Wick · 专属对话' }).click();
      await main.locator(`[data-dispatch-id="${continuedDispatch}"]`).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '改为新任务' }).first().waitFor({ state: 'visible' });
      await main.locator(`[data-dispatch-id="${secondDispatchId}"]`).waitFor({ state: 'visible' });
      const homeRefClip = await main.evaluate(() => {
        const cards = [...document.querySelectorAll('[data-dispatch-id]')].map(card => card.getBoundingClientRect());
        return {
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
          clipped: cards.some(card => card.left < -1 || card.right > window.innerWidth + 1),
        };
      });
      assert.equal(homeRefClip.scrollWidth <= homeRefClip.clientWidth + 1, true, `Home 任务卡横向溢出: ${JSON.stringify(homeRefClip)}`);
      assert.equal(homeRefClip.clipped, false, `Home 任务卡被裁切: ${JSON.stringify(homeRefClip)}`);
      assert.equal(await main.getByRole('button', { name: '选择浏览器标签页' }).count(), 0,
        '没有已附带的标签时，输入框不再展示浏览器选择器');
      const homeShot = join(opts.outDir, `workbench-home-refs-${theme}.png`);
      await main.screenshot({ path: homeShot });
      shots.push(homeShot);
    }

    if (opts.preset === 'cognition' || opts.preset === 'all') {
      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: 'Wick 眼中的我' }).click();
      await main.getByRole('heading', { name: 'Wick 眼中的我' }).waitFor({ state: 'visible' });
      await main.getByText('你告诉我的', { exact: true }).first().waitFor({ state: 'visible' });
      await main.getByText('我推测的', { exact: true }).first().waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '现在整理' }).waitFor({ state: 'visible' });
      const cognitionMetrics = await main.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.equal(cognitionMetrics.scrollWidth <= cognitionMetrics.clientWidth + 1, true,
        `认知面板横向溢出: ${JSON.stringify(cognitionMetrics)}`);
      const cognitionShot = join(opts.outDir, `cognition-${theme}.png`);
      await main.screenshot({ path: cognitionShot });
      shots.push(cognitionShot);
      // 52 条明确偏好会把推测组压到首屏之外；筛到推测来源再证明清空入口真实可见。
      await main.getByRole('tab', { name: /我推测的/ }).click();
      assert.equal(await main.getByRole('tab', { name: /我推测的/ }).getAttribute('data-state'), 'active',
        '推测筛选标签必须处于选中态');
      assert.equal(await main.getByRole('tab', { name: /我推测的/ }).getAttribute('aria-selected'), 'true',
        '推测筛选标签必须向读屏器报告选中');
      const tabStates = await main.evaluate(() => [...document.querySelectorAll('.cognition-panel [role="tab"]')]
        .map(tab => ({ text: tab.textContent?.trim() ?? '', state: tab.getAttribute('data-state') })));

      const activeTabs = tabStates.filter(tab => tab.state === 'active');
      assert.equal(activeTabs.length, 1, `同时只能有一个来源标签选中: ${JSON.stringify(tabStates)}`);
      assert.match(activeTabs[0]?.text ?? '', /我推测的/, `选中的来源标签必须是我推测的: ${JSON.stringify(tabStates)}`);
      await main.waitForFunction(
        () => document.getAnimations().every(animation => animation.playState !== 'running'),
        undefined, { timeout: 2000 },
      ).catch(() => {});
      await main.waitForTimeout(60);
      await main.getByRole('button', { name: '清空推测' }).waitFor({ state: 'visible' });
      const inferredShot = join(opts.outDir, `cognition-inferred-${theme}.png`);
      await main.screenshot({ path: inferredShot });
      shots.push(inferredShot);
      // 证明来源筛选里的编辑/移除/清空入口真的可操作，但只打开再取消，不改动种子数据。
      await main.getByRole('button', { name: /编辑 解释原理时给一个具体例子/ }).click();
      await main.getByLabel('偏好内容').waitFor({ state: 'visible' });
      await main.locator('article').filter({ has: main.getByLabel('偏好内容') })
        .getByRole('button', { name: '取消' }).click();
      await main.getByRole('button', { name: /移除 解释原理时给一个具体例子/ }).click();
      const retractDialog = main.getByRole('alertdialog');
      await retractDialog.waitFor({ state: 'visible' });
      assert.match(await retractDialog.textContent() ?? '', /原始对话记录仍会保留/);
      await retractDialog.getByRole('button', { name: '取消' }).click();
      await retractDialog.waitFor({ state: 'hidden' });
      await main.getByRole('button', { name: '清空推测' }).click();
      await main.getByRole('alertdialog').waitFor({ state: 'visible' });
      await main.getByRole('alertdialog').getByRole('button', { name: '取消' }).click();
      await main.getByRole('alertdialog').waitFor({ state: 'hidden' });
      const dreamer = main.locator('section').filter({ has: main.getByRole('heading', { name: '空闲整理', exact: true }) });
      await dreamer.evaluate(section => section.scrollIntoView({ block: 'start', behavior: 'instant' }));
      await main.getByRole('checkbox', { name: '开启空闲整理' }).waitFor({ state: 'visible' });
      assert.equal(await dreamer.evaluate(section => {
        const panel = section.closest('.cognition-panel').getBoundingClientRect();
        const rect = section.getBoundingClientRect();
        return rect.top >= panel.top - 1 && rect.bottom <= panel.bottom + 1;
      }), true, '空闲整理设置应完整出现在截图中');
      await main.getByRole('button', { name: '现在整理' }).waitFor({ state: 'visible' });
      const dreamerMetrics = await main.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      assert.equal(dreamerMetrics.scrollWidth <= dreamerMetrics.clientWidth + 1, true,
        `认知整理设置横向溢出: ${JSON.stringify(dreamerMetrics)}`);
      const dreamerShot = join(opts.outDir, `cognition-dreamer-${theme}.png`);
      await main.screenshot({ path: dreamerShot });
      shots.push(dreamerShot);

      // Stage C: the「守约与主动提醒」control surface lives inside the same cognition panel.
      await main.getByTestId('proactivity-section').scrollIntoViewIfNeeded();
      const externalPolling = main.getByRole('checkbox', { name: '外部只读 MCP 信号源' });
      await externalPolling.waitFor({ state: 'visible' });
      assert.equal(await main.getByTestId('proactivity-tier-toggle').count(), 0);
      assert.equal(await main.getByRole('checkbox', { name: 'Dreamer 候选' }).count(), 0);
      await main.getByTestId('commitment-list').waitFor({ state: 'visible' });
      assert.equal(await main.getByTestId('commitment-list').getByText('复查登录材料').count(), 1);
      assert.equal(await main.getByTestId('mute-rule-list').getByText('审阅提醒（24 小时）').count(), 1);
      assert.equal(await main.getByTestId('mute-rule-list').getByText('登录材料（永久）').count(), 1);
      assert.equal(await externalPolling.isChecked(), false);
      assert.equal(await main.getByRole('checkbox', { name: '守约到期提醒' }).isChecked(), true);
      assert.equal(await main.getByRole('checkbox', { name: '内部任务提醒' }).isChecked(), true);
      await externalPolling.scrollIntoViewIfNeeded();
      await main.waitForTimeout(120);
      const sourcesShot = join(opts.outDir, `proactivity-sources-${theme}.png`);
      await main.screenshot({ path: sourcesShot });
      shots.push(sourcesShot);
      await main.getByTestId('mcp-source-list').scrollIntoViewIfNeeded();
      await main.getByTestId('mcp-source-list').getByText('今日待办').waitFor({ state: 'visible' });
      assert.equal(await main.getByTestId('mcp-source-list').getByText('待重新信任', { exact: true }).count(), 1);
      const proactivityMetrics = await main.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        panelOverflow: (() => {
          const panel = document.querySelector('.cognition-panel');
          return panel ? panel.scrollWidth > panel.clientWidth + 1 : false;
        })(),
      }));
      assert.equal(proactivityMetrics.scrollWidth <= proactivityMetrics.clientWidth + 1, true,
        `守约与主动提醒分区横向溢出: ${JSON.stringify(proactivityMetrics)}`);
      assert.equal(proactivityMetrics.panelOverflow, false,
        `认知面板内部横向溢出: ${JSON.stringify(proactivityMetrics)}`);
      await main.waitForTimeout(120);
      const proactivityShot = join(opts.outDir, `proactivity-${theme}.png`);
      await main.screenshot({ path: proactivityShot });
      shots.push(proactivityShot);
    }

    if (opts.preset === 'onboarding') {
      await main.getByTestId('nav-workbench').click();
      await homeEntry.click();
      await main.getByRole('heading', { name: 'Wick · 专属对话' }).waitFor({ state: 'visible' });
      await main.locator('.permanent-chat').getByTestId('wick-mark').waitFor({ state: 'visible' });
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const emptyShot = join(opts.outDir, `workbench-empty-${theme}.png`);
      await main.screenshot({ path: emptyShot });
      shots.push(emptyShot);

      const composer = main.getByLabel('Wick 消息');
      await composer.click();
      assert.equal(await composer.evaluate(element => element === document.activeElement), true);
      assert.equal(await main.getByLabel('任务标题').count(), 0);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const composerShot = join(opts.outDir, `workbench-home-input-${theme}.png`);
      const sendDraft = main.locator('.permanent-chat').getByRole('button', { name: '发送', exact: true });
      assert.equal(await sendDraft.count(), 0, '空白草稿只保留语音入口');
      await main.screenshot({ path: composerShot });
      shots.push(composerShot);
      const text = '整理当前页面的重点与行动项';
      await composer.fill(text);
      for (const shortcut of ['Meta+n', 'Control+n']) {
        await composer.press(shortcut);
        assert.equal(await homeEntry.getAttribute('aria-current'), 'page', `${shortcut} 不应切离 Wick 对话`);
        assert.equal(await composer.inputValue(), text);
        assert.equal(await composer.evaluate(element => element === document.activeElement), true);
      }
      assert.equal(await main.getByRole('heading', { name: '新任务', exact: true }).count(), 0);
      assert.ok(await sendDraft.isEnabled());
      const activeShot = join(opts.outDir, `workbench-home-draft-${theme}.png`);
      await main.screenshot({ path: activeShot });
      shots.push(activeShot);
      await composer.fill('');
      await main.getByRole('button', { name: '添加文件', exact: true }).click();
      const fileRemove = main.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await fileRemove.waitFor({ state: 'visible', timeout: 10000 });
      await checkFileTile(composer);
      await main.getByText('file-context-demo.md', { exact: true }).waitFor({ state: 'visible' });
      await assertVisibleInViewport(main, '[aria-label="移除文件 file-context-demo.md"]',
        '主对话文件移除按钮', { minWidth: 20, minHeight: 20 });
      await main.getByText('只读', { exact: true }).waitFor();
      await checkFileName(main, fileRemove);
      assert.ok(await sendDraft.isEnabled());
      await fileRemove.click();
      await fileRemove.waitFor({ state: 'detached', timeout: 5000 });
      assert.ok(await composer.evaluate(el => el === document.activeElement), '移除文件后焦点应回到主聊');
      assert.equal(await sendDraft.count(), 0, '空白草稿只保留语音入口');

      await main.setViewportSize({ width: 1440, height: 900 });
      await composer.fill('中文'.repeat(78));
      await main.setViewportSize({ width: opts.width, height: opts.height });
      await main.waitForFunction(() => {
        const element = document.querySelector('textarea[aria-label="Wick 消息"]');
        return element instanceof HTMLTextAreaElement
          && (element.scrollHeight <= element.clientHeight + 1 || getComputedStyle(element).overflowY === 'auto');
      }, undefined, { timeout: 3000 }).catch(() => {});
      const draftRemainsScrollable = await composer.evaluate(element =>
        element.scrollHeight <= element.clientHeight + 1 || getComputedStyle(element).overflowY === 'auto');
      const draftDimensions = await composer.evaluate(element => ({
        height: element.clientHeight, scrollHeight: element.scrollHeight, width: element.clientWidth,
        overflow: getComputedStyle(element).overflowY, length: element.value.length,
      }));
      assert.equal(draftRemainsScrollable, true, `Narrowed composer must remeasure and scroll instead of clipping draft: ${JSON.stringify(draftDimensions)}`);
      assert.equal(draftDimensions.length, 156);
      await composer.fill('');
      assert.equal(await sendDraft.count(), 0);
    }

    if (opts.preset === 'workbench' || opts.preset === 'all') {
      const workbenchPermissionCopy = await main.evaluate(() => {
        const workbenchMain = document.querySelector('.workbench-main');
        const text = workbenchMain instanceof HTMLElement ? workbenchMain.innerText : '';
        return [
          '开启辅助功能', '开启录屏权限', '开启麦克风权限',
          '我需要监听你的语音快捷键', '我需要桌面操控权限', '我需要开启辅助功能权限',
          '我需要看到你的屏幕', '我需要听到你的声音', '重启 Wick 生效', '全部准备好了', '稍后设置',
        ].filter(phrase => text.includes(phrase));
      });
      assert.deepEqual(workbenchPermissionCopy, [],
        `工作台冻结红线：主窗口不得渲染权限引导横幅或卡片 ${JSON.stringify(workbenchPermissionCopy)}`);
      const imageBase64 = makeChartPng().toString('base64');
      const saveIslandShot = async name => {
        // 等展开动画结束再量尺寸，避免 rect 处于 translate/scale 过渡中造成假溢出。
        await companion.waitForFunction(
          () => document.getAnimations().every(animation => animation.playState !== 'running'),
          undefined, { timeout: 2000 },
        ).catch(() => {});
        await companion.waitForTimeout(60);
        await assertIslandBlack(companion);
        const metrics = await companion.evaluate(() => {
          const island = document.querySelector('[data-testid="island-shell"]');
          const shell = island?.getBoundingClientRect();
          return {
            notch: island?.getAttribute('data-island-form') === 'notch',
            cardTop: island?.querySelector('.island-card-header')?.getBoundingClientRect().top,
            safeTop: island && parseFloat(getComputedStyle(island).getPropertyValue('--island-safe-top')),
            innerWidth: window.innerWidth,
            innerHeight: window.innerHeight,
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            left: shell?.left ?? 0,
            top: shell?.top ?? 0,
            right: shell?.right ?? 0,
            bottom: shell?.bottom ?? 0,
          };
        });
        assert.ok(metrics.scrollWidth <= metrics.clientWidth + 1, `${name} horizontal overflow: ${JSON.stringify(metrics)}`);
        assert.ok(metrics.left >= -1 && metrics.right <= metrics.innerWidth + 1, `${name} horizontal clipping: ${JSON.stringify(metrics)}`);
        assert.ok(metrics.top >= -1 && metrics.bottom <= metrics.innerHeight + 1, `${name} vertical clipping: ${JSON.stringify(metrics)}`);
        if (metrics.notch) {
          assert.equal(metrics.top, 0, name + ' 必须贴住屏幕顶边');
          if (metrics.cardTop !== undefined) assert.ok(metrics.cardTop >= metrics.safeTop, name + ' 卡片操作不能进入摄像头区域');
        }
        const path = join(opts.outDir, `${name}-${theme}.png`);
        await companion.screenshot({ path });
        shots.push(path);
        return metrics.right - metrics.left;
      };
      const waitForSurface = async surface => {
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline) {
          if (await companion.evaluate(async expected =>
            (await window.wick.getCompanionState()).surface === expected, surface)) return;
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        throw new Error(`岛表面未进入 ${surface}: ${JSON.stringify(await companion.evaluate(async () => ({
          state: await window.wick.getCompanionState(),
          tasks: (await window.wick.getWorkspace()).tasks.map(task => ({
            title: task.title, status: task.status, archivedAt: task.archivedAt,
          })),
        })))}`);
      };

      // 桌面操控急停条：横幅来自 WICK_DESKTOP_SMOKE_MOCK=1 的一次启动注入；
      // 急停后无法再次注入，只在首个主题截屏并验证收起，浅色主题不重复伪造该状态。
      if (theme === themes[0]) {
      await waitForSurface('desktop_control');
      await companion.locator('[aria-label="桌面操控"]').waitFor({ state: 'visible' });
      assert.equal(await companion.getByText('点击「导出」并选择 PDF').count(), 1);
      assert.ok(await companion.getByText('点击「导出」并选择 PDF').evaluate(el =>
        el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1), '桌面动作摘要被截断');
      const controlLayout = await companion.evaluate(() => {
        const rect = element => element
          ? { x: element.getBoundingClientRect().x, y: element.getBoundingClientRect().y,
              width: element.getBoundingClientRect().width, height: element.getBoundingClientRect().height }
          : null;
        return {
          banner: rect(document.querySelector('[aria-label="桌面操控"]')),
          stop: rect(document.querySelector('[aria-label^="急停"]')),
          width: innerWidth,
          height: innerHeight,
        };
      });
      const insideViewport = rect => Boolean(rect)
        && rect.width > 0 && rect.height > 0 && rect.x >= 0 && rect.y >= 0
        && rect.x + rect.width <= controlLayout.width + 1 && rect.y + rect.height <= controlLayout.height + 1;
      assert.ok(insideViewport(controlLayout.stop), `急停按钮必须完整可见: ${JSON.stringify(controlLayout)}`);
      await saveIslandShot('companion-desktop-control');
      if (themes.length > 1) {
        // 急停横幅只注入一次，切到另一主题补一张真实渲染的浅色文案，再恢复主题继续。
        const otherTheme = themes.find(t => t !== theme);
        await main.evaluate(t => window.wick.setAppPreferences({ theme: t }), otherTheme);
        await companion.waitForFunction(t => document.documentElement.dataset.theme === t, otherTheme, { timeout: 3000 });
        await assertIslandBlack(companion);
        await companion.waitForTimeout(120);
        const themedPath = join(opts.outDir, `companion-desktop-control-${otherTheme}.png`);
        await companion.screenshot({ path: themedPath });
        shots.push(themedPath);
        await main.evaluate(t => window.wick.setAppPreferences({ theme: t }), theme);
        await companion.waitForFunction(t => document.documentElement.dataset.theme === t, theme, { timeout: 3000 });
        await companion.waitForTimeout(120);
      }
      await companion.getByRole('button', { name: /^急停/ }).click();
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await companion.locator('[data-surface="desktop_control"]').count() === 0) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(await companion.locator('[data-surface="desktop_control"]').count(), 0, '急停后横幅必须收起');
      await main.bringToFront();
      await waitForSurface('idle');
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=companion'))?.isVisible()), true);
      }

      // 隐藏主窗后启动两条真实运行，验证两翼实况。
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find(win => win.webContents.getURL().includes('window=main'))
          ?.hide();
      });
      // Playwright moves the page pointer, while the host also checks the macOS cursor.
      const restoreCursor = await app.evaluateHandle(({ BrowserWindow, screen }) => {
        const island = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=companion'));
        const { x, y, width } = island.getBounds();
        const original = screen.getCursorScreenPoint;
        screen.getCursorScreenPoint = () => ({ x: x + Math.round(width / 2), y: y + 8 });
        return () => { screen.getCursorScreenPoint = original; };
      });
      try {
        // The emergency banner can still be shrinking after the host switches to idle.
        await companion.mouse.move(1, 140);
        await companion.waitForFunction(() => document.querySelector('.island-idle-trigger')
          && !document.querySelector('.island-shell').getAnimations().length, undefined, { timeout: 3000 });
        const focused = await companion.evaluate(() => document.hasFocus());
        await companion.getByRole('button', { name: 'Wick 灵动岛' }).hover({ timeout: 3000 });
        await companion.getByRole('button', { name: '文字输入' }).waitFor({ timeout: 3000 });
        await saveIslandShot('island-hover');
        assert.equal(await companion.locator('.island-hover-actions button').count(), 4);
        assert.equal(await companion.evaluate(() => document.hasFocus()), focused);
        await companion.mouse.move(1, 140);
      } finally {
        await restoreCursor.evaluate(restore => restore());
        await restoreCursor.dispose();
      }
      await waitForSurface('idle');
      const liveStore = new Store(join(dataDir, TASK_DATABASE));
      const liveRun = liveStore.agents.startTurn(activeTask.session.id, '核对页面中的事务示例', null, randomUUID());
      liveStore.agents.event(activeTask.session.id, liveRun.id, { kind: 'change', exitCode: null, text: '正在整理实时步骤' });
      liveStore.agents.event(activeTask.session.id, liveRun.id, {
        kind: 'change', exitCode: 0, text: '已读页面',
        browserAction: { name: 'observe', browserId: 'fixture', tabId: 1, outcome: 'completed', summary: '读取示例' },
      });
      const secondRun = liveStore.agents.startTurn(secondLiveTask.session.id, '等待网页结果', null, randomUUID());
      liveStore.agents.event(secondLiveTask.session.id, secondRun.id, { kind: 'change', exitCode: null, text: '等待网页返回' });
      liveStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '核对订单并发' }), activeTask.task.id);
      await waitForSurface('live_tasks');
      await companion.locator('.island-wings-grid[aria-label="后台任务实况"]').waitFor({ state: 'visible' });
      assert.equal(await companion.locator('.island-wings-grid .island-wing').count(), 2);
      assert.equal(await companion.getByRole('button', { name: /^核对订单并发：/ }).count(), 1);
      assert.equal(await companion.getByRole('button', { name: /^整理面试提纲：/ }).count(), 1);
      await saveIslandShot('island-live-tasks');
      for (const reduceMotion of [true, false]) {
        await companion.evaluate(value => window.wick.setAppPreferences({ reduceMotion: value }), reduceMotion);
        await companion.waitForFunction(value => document.documentElement.dataset.reduceMotion === String(value), reduceMotion);
        await assertIslandBlack(companion);
      }
      const wings = companion.getByLabel('后台任务实况');
      assert.doesNotMatch(await wings.innerText(), /正在处理消息|点击查看任务/);
      assert.equal(await wings.locator('.island-pulse-dot').count(), 2);
      assert.ok(await wings.locator('.island-wing-title').evaluateAll(els =>
        els.length === 2 && els.every(el => el.scrollWidth <= el.clientWidth + 1)), '双任务名称被截断');
      assert.ok((await wings.boundingBox()).height <= 32);

      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
      // macOS can keep the hidden main window as the active window; bring the island forward
      // explicitly so the drawer is not collapsed by a blur race, then pin focus inside the
      // focusable drawer section so screenshot/theme transitions cannot start the blur timer.
      await ensureCompanionDrawer(companion, '对话抽屉');
      await assertIslandBlack(companion);
      // Same Playwright visibility-predicate quirk as the post-popover wait below: attach + a
      // direct isVisible assertion is stable for this textarea.
      await companion.getByTestId('companion-command-input').waitFor({ state: 'attached' });
      assert.equal(await companion.getByTestId('companion-command-input').isVisible(), true,
        '灵动岛对话输入框必须可见');
      const toggleOptions = async () => {
        // 从任务卡切回输入框时岛体还在收窄，此时打开的菜单会随锚点移动。
        await companion.waitForFunction(() => document.querySelector('.island-shell')?.getAnimations().length === 0,
          null, { timeout: 3000 });
        await companion.getByRole('combobox', { name: '发送目标' }).click();
        await companion.getByRole('option', { name: '对话选项' }).waitFor();
        assert.equal(await companion.getByRole('option', { name: '新建独立任务' }).count(), 0);
        await companion.getByRole('option', { name: '对话选项' }).click();
        await companion.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
      };
      const historyButton = companion.getByRole('button', { name: '最近对话' });
      assert.equal(await companion.locator('[data-panel=tools]').count(), 0);
      assert.equal(await companion.getByRole('button', { name: '看屏幕' }).count(), 0);
      assert.equal(await companion.getByRole('button', { name: '选择模型' }).count(), 0);
      assert.equal(await companion.locator('.home-task-ref').count(), 0);
      const composerWidth = await saveIslandShot('island-compose');
      const islandDraft = companion.getByTestId('companion-command-input');
      await checkIslandComposer(islandDraft, false);
      const chatLayout = () => companion.evaluate(() => {
        const drawer = document.querySelector('.island-drawer');
        const content = drawer.querySelector('.island-drawer-content');
        const row = drawer.querySelector('.island-composer-row');
        const header = drawer.querySelector('.island-drawer-header').getBoundingClientRect();
        const footer = drawer.querySelector('.island-composer-footer').getBoundingClientRect();
        return {
          height: drawer.getBoundingClientRect().height,
          readingSpace: footer.top - header.bottom,
          inputWidth: row.querySelector('textarea').getBoundingClientRect().width,
          controlsBelow: drawer.querySelectorAll('.island-context-panel button').length,
          messages: drawer.querySelectorAll('.island-home-message').length,
          bottomGap: content.scrollHeight - content.scrollTop - content.clientHeight,
          overflowX: content.scrollWidth - content.clientWidth,
          viewport: innerHeight,
        };
      });
      const emptyChat = await chatLayout();
      assert.ok(emptyChat.readingSpace >= Math.min(160, emptyChat.viewport / 4)
        && emptyChat.inputWidth >= 350 && emptyChat.controlsBelow === 0 && emptyChat.messages === 0,
        `展开对话应留出阅读空间，默认隐藏过往消息和工具栏: ${JSON.stringify(emptyChat)}`);
      await historyButton.click();
      await companion.getByRole('button', { name: '改为新任务' }).waitFor({ state: 'visible' });
      await saveIslandShot('island-recent-chat');
      const chatStore = new Store(join(dataDir, TASK_DATABASE));
      const firstChat = chatStore.agents.startTurn(home.session.id, '帮我看看这笔订单。', null, randomUUID());
      chatStore.agents.finishTurn(home.session.id, firstChat.id, 'succeeded', '好，把刚才的截图发给我吧。', null);
      const chatRun = chatStore.agents.startTurn(home.session.id, '能帮我看看这张图里的两个事务吗？', null, randomUUID());
      chatStore.agents.event(home.session.id, chatRun.id, { kind: 'status', exitCode: null, text: '模型用量' });
      chatStore.agents.finishTurn(home.session.id, chatRun.id, 'succeeded', '可以，我先看看谁拿到了锁。', null);
      chatStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '核对订单并发' }), activeTask.task.id);
      await companion.getByText('可以，我先看看谁拿到了锁。').waitFor();
      const conversationWidth = await saveIslandShot('island-conversation');
      const conversation = await chatLayout();
      assert.ok(conversation.messages >= 4 && conversation.overflowX === 0 && conversation.height > emptyChat.height
        && conversation.readingSpace >= Math.min(232, conversation.viewport / 3),
        `对话展开后应能同时阅读提问和回答: ${JSON.stringify(conversation)}`);
      assert.ok(conversationWidth > composerWidth && conversationWidth <= composerWidth + 48,
        `短对话仅小幅扩展输入框宽度 ${composerWidth} → ${conversationWidth}`);
      await islandDraft.fill('再看一下这张图');
      await pasteImages(companion, '告诉 Wick 你想做什么', [{ name: '订单图.png', type: 'image/png', base64: imageBase64 }]);
      const removeChart = companion.getByRole('button', { name: '移除图片 订单图.png' });
      await removeChart.waitFor({ state: 'visible' });
      await checkImageTiles(islandDraft, 1);
      await checkIslandComposer(islandDraft, true);
      await saveIslandShot('island-chat-attachment');
      const withImage = await chatLayout();
      assert.ok(withImage.readingSpace >= Math.min(160, withImage.viewport / 4) && withImage.bottomGap <= 1,
        `加入附件后仍要保留阅读空间: ${JSON.stringify(withImage)}`);
      await islandDraft.fill('再看一下这张图\n'.repeat(6));
      await companion.waitForFunction(() => {
        const el = document.querySelector('.island-drawer-content');
        return el.scrollHeight > el.clientHeight && el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
      }, null, { timeout: 2000 });
      await islandDraft.fill('再看一下这张图');
      await companion.getByRole('button', { name: '预览图片 订单图.png' }).click();
      const chartPreview = companion.getByRole('dialog', { name: '订单图.png' });
      await chartPreview.waitFor({ state: 'visible' });
      await companion.keyboard.press('Escape');
      await chartPreview.waitFor({ state: 'hidden' });
      assert.ok(await islandDraft.isVisible(), '关闭预览不能收起整个灵动岛');
      await removeChart.click();
      await removeChart.waitFor({ state: 'detached' });
      assert.equal(await islandDraft.inputValue(), '再看一下这张图');
      assert.ok(await islandDraft.evaluate(el => el === document.activeElement), '移除图片后可接着输入');
      await islandDraft.fill('');
      await toggleOptions();
      assert.equal(await historyButton.getAttribute('aria-expanded'), 'false');
      await companion.getByTestId('companion-command-input').fill('保留草稿');
      const commandClip = await companion.evaluate(() => {
        const input = document.querySelector('[data-testid="companion-command-input"]')?.getBoundingClientRect();
        const composer = document.querySelector('.island-composer')?.getBoundingClientRect();
        const modelBtn = document.querySelector('button[aria-label="选择模型"]')?.getBoundingClientRect();
        const send = document.querySelector('button[aria-label="发送"]')?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          inputWidth: input?.width ?? 0,
          composerWidth: composer?.width ?? 0,
          modelWidth: modelBtn?.width ?? 0,
          inputHeight: input?.height ?? 0,
          inputBottom: input?.bottom ?? Infinity,
          sendTop: send?.top ?? -1,
          sendBottom: send?.bottom ?? Infinity,
        };
      });
      assert.ok(commandClip.inputWidth >= 260 && commandClip.inputWidth >= commandClip.composerWidth * 0.8,
        `灵动岛输入框宽度不足，可能被挤成竖条: ${JSON.stringify(commandClip)}`);
      assert.ok(commandClip.modelWidth > 0 && commandClip.modelWidth <= 160,
        `灵动岛模型选择触发器宽度须有上限避免挤压工具栏: ${JSON.stringify(commandClip)}`);
      assert.ok(commandClip.inputHeight >= 28 && commandClip.inputBottom <= commandClip.innerHeight, JSON.stringify(commandClip));
      assert.ok(commandClip.sendTop >= 0 && commandClip.sendBottom <= commandClip.innerHeight, JSON.stringify(commandClip));
      await assertVisibleInViewport(companion, '[data-testid="companion-command-input"]', '灵动岛输入框', { minWidth: 260, minHeight: 28 });

      await toggleOptions();
      // 收起选项后，单次 Esc 立即收起抽屉，重新打开后草稿仍在。
      await islandDraft.fill('保留草稿');
      await companion.mouse.move(1, 1);
      await islandDraft.blur();
      await companion.waitForTimeout(180);
      assert.equal(await companion.evaluate(async () => (await window.wick.getCompanionState()).drawerOpen), true,
        '普通聊天有草稿时失焦应保持抽屉打开');
      assert.equal(await islandDraft.inputValue(), '保留草稿');
      await islandDraft.press('Escape');
      const drawerClosedDeadline = Date.now() + 5000;
      while (Date.now() < drawerClosedDeadline) {
        if (!(await companion.evaluate(async () => (await window.wick.getCompanionState()).drawerOpen))) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(await companion.evaluate(async () => (await window.wick.getCompanionState()).drawerOpen), false,
        '单次 Esc 后灵动岛抽屉必须立即收起');
      // 宿主先更新 drawerOpen，macOS 归还焦点和岛体收起稍后完成。
      await companion.waitForFunction(() => !document.querySelector('.island-drawer')
        && document.querySelector('.island-shell')?.getAnimations().length === 0, null, { timeout: 3000 });
      assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=companion')).isFocused()), false, '收起后须归还焦点');
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
      await ensureCompanionDrawer(companion, '草稿保留');
      await islandDraft.waitFor({ state: 'attached' });
      assert.equal(await islandDraft.inputValue(), '保留草稿', '重新打开抽屉后已输入草稿必须保留');
      await islandDraft.fill('');

      const browserPicker = companion.getByRole('button', { name: '选择浏览器标签页' });
      const selectSmokeTab = async () => {
        await toggleOptions();
        await browserPicker.click();
        await companion.getByRole('option', { name: 'Chrome · Smoke 示例页' }).click();
        await companion.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
        await toggleOptions();
        assert.equal(await companion.locator('[data-panel=tools]').count(), 0);
        await browserPicker.filter({ hasText: 'Chrome · Smoke 示例页' }).waitFor({ state: 'visible' });
      };
      const waitForDraftFocus = () => companion.waitForFunction(() =>
        document.activeElement === document.querySelector('[data-testid=companion-command-input]'), null, { timeout: 2000 });
      await selectSmokeTab();
      await islandDraft.fill('只保留文字');
      await browserPicker.click();
      await companion.getByRole('option', { name: '不附带标签页', exact: true }).press('Enter');
      await companion.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
      await browserPicker.waitFor({ state: 'hidden', timeout: 3000 });
      await waitForDraftFocus();
      assert.equal(await islandDraft.inputValue(), '只保留文字');
      await companion.keyboard.press('Escape');
      await islandDraft.waitFor({ state: 'hidden', timeout: 3000 });
      await ensureCompanionDrawer(companion, '取消附带标签页后保留草稿');
      assert.equal(await islandDraft.inputValue(), '只保留文字');
      await islandDraft.fill('');
      await selectSmokeTab();
      await saveIslandShot('island-drawer-chat');

      await ensureCompanionDrawer(companion, '任务切换');
      await companion.getByRole('button', { name: '任务 7', exact: true }).click();
      const current = companion.getByTestId('island-current-task');
      const sides = companion.getByTestId('island-side-task');
      await current.waitFor();
      await companion.waitForFunction(() => !document.querySelector('.island-shell')?.getAnimations().length);
      assert.equal(await current.count(), 1);
      assert.equal(await sides.count(), 2);
      assert.equal(await islandDraft.isVisible(), true);
      const deck = await companion.evaluate(() => {
        const shell = document.querySelector('.island-shell').getBoundingClientRect();
        return Array.from(document.querySelectorAll('.island-side-task'), side => {
          const rect = side.getBoundingClientRect();
          const center = (rect.left + rect.right) / 2;
          const y = (rect.top + rect.bottom) / 2;
          const left = side.getAttribute('data-side') === 'left';
          const gap = left ? shell.left - rect.right : rect.left - shell.right;
          const gapCenter = left ? shell.left - gap / 2 : shell.right + gap / 2;
          return {
            gap, visible: rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight,
            hit: side.contains(document.elementFromPoint(center, y)),
            clear: !document.elementFromPoint(gapCenter, y)?.closest('[data-island-hit=true]'),
          };
        });
      });
      assert.ok(deck.every(s => s.gap >= 8 && s.visible && s.hit && s.clear), JSON.stringify(deck));
      const tasksWidth = await saveIslandShot('island-drawer-tasks');
      const frontTitle = current.locator('strong#island-front-title');
      const firstTitle = await frontTitle.innerText();
      await islandDraft.fill('只属于这个任务的草稿');
      const right = companion.locator('.island-side-task[data-side=right]');
      const nextTitle = await right.locator('strong').innerText();
      await right.click();
      assert.equal(await frontTitle.innerText(), nextTitle);
      assert.equal(await islandDraft.inputValue(), '');
      await saveIslandShot('island-task-switch');
      await right.hover();
      await companion.mouse.wheel(0, -48);
      await current.getByText(firstTitle, { exact: true }).first().waitFor({ timeout: 3000 });
      assert.equal(await islandDraft.inputValue(), '只属于这个任务的草稿');
      await islandDraft.fill('');
      await current.getByRole('combobox', { name: '发送目标' }).click();
      const search = companion.getByRole('searchbox', { name: '搜索任务' });
      assert.equal(await companion.getByRole('option').count(), 7);
      assert.equal(await companion.getByRole('button', { name: '新建独立任务' }).count(), 0);
      await saveIslandShot('island-task-history');
      await search.fill('订单并发');
      assert.equal(await companion.getByRole('option').count(), 1);
      await search.press('Enter');
      assert.equal(await frontTitle.innerText(), '核对订单并发');
      await current.getByText('1 次浏览器操作', { exact: true }).waitFor();
      await current.getByText('核对页面中的事务示例', { exact: true }).waitFor();
      await current.getByRole('button', { name: '查看详情' }).waitFor();
      await saveIslandShot('island-task-detail');
      await companion.getByRole('button', { name: '对话', exact: true }).click();
      await browserPicker.filter({ hasText: 'Chrome · Smoke 示例页' }).waitFor();

      await toggleOptions();
      await companion.getByRole('button', { name: '选择模型' }).click();
      await companion.getByRole('option').first().waitFor({ state: 'visible' });
      await companion.waitForTimeout(200);
      const companionModelClip = await companion.evaluate(() => {
        const popover = document.querySelector('[data-radix-popper-content-wrapper]')?.getBoundingClientRect();
        const trigger = document.querySelector('button[aria-label="选择模型"]')?.getBoundingClientRect();
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          left: popover?.left ?? -1,
          right: popover?.right ?? Infinity,
          top: popover?.top ?? -1,
          bottom: popover?.bottom ?? Infinity,
          triggerRight: trigger?.right ?? -1,
        };
      });
      assert.ok(
        companionModelClip.left >= 0 && companionModelClip.right <= companionModelClip.innerWidth
          && companionModelClip.top >= 0 && companionModelClip.bottom <= companionModelClip.innerHeight
          && Math.abs(companionModelClip.right - companionModelClip.triggerRight) <= 90,
        `companion model picker must anchor cleanly inside viewport: ${JSON.stringify(companionModelClip)}`,
      );
      await saveIslandShot('island-model-picker');
      await companion.keyboard.press('Escape');
      // Wait for the actual model Popper, not the first option (the browser-target options are a separate set).
      await companion.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
      await companion.waitForFunction(() => document.querySelector('[data-surface]')?.getAttribute('data-surface') === 'input');
      // Playwright's `waitFor(visible)` can stay false for this textarea even when
      // `isVisible()`/checkVisibility() are true after the island popover closes; assert both
      // attachment and the visibility predicate directly instead.
      await companion.getByTestId('companion-command-input').waitFor({ state: 'attached' });
      assert.equal(await companion.getByTestId('companion-command-input').isVisible(), true,
        '关闭模型选择后岛内输入框必须可见');

      // Drive the real file-context picker path; the native dialog was stubbed at launch.
      await pickImage(companion, islandDraft, true);
      const islandFileRemove = companion.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await islandFileRemove.waitFor({ state: 'visible', timeout: 10000 });
      await checkFileTile(islandDraft);
      assert.equal(await companion.getByText('只读', { exact: true }).count() > 0, true);
      await checkFileName(companion, islandFileRemove);
      await islandDraft.focus();
      await companion.keyboard.press('Shift+Tab');
      const fileOutline = await companion.getByRole('button', { name: '添加文件', exact: true }).evaluate(button => {
        const style = getComputedStyle(button);
        const inset = parseFloat(style.outlineWidth) + parseFloat(style.outlineOffset);
        const box = button.getBoundingClientRect();
        const clip = button.parentElement.parentElement.getBoundingClientRect();
        return button.matches(':focus-visible') && style.outlineStyle !== 'none' && style.boxShadow === 'none' &&
          box.left - inset >= clip.left && box.top - inset >= clip.top && box.bottom + inset <= clip.bottom;
      });
      assert.ok(fileOutline, '键盘移至文件按钮时焦点环应在滚动区内完整可见');
      await saveIslandShot('island-file-context');
      await islandFileRemove.click();
      await islandFileRemove.waitFor({ state: 'detached', timeout: 5000 });
      await waitForDraftFocus();

      const companionImages = Array.from({ length: 6 }, (_, index) => ({
        name: index === 0 ? `长文件名-${'截图-'.repeat(24)}${index + 1}.png` : `伴侣图片-${index + 1}.png`,
        type: index % 2 ? '' : 'image/png',
        base64: imageBase64,
      }));
      await pasteImages(companion, '告诉 Wick 你想做什么', companionImages);
      await companion.getByRole('button', { name: `预览图片 ${companionImages[5].name}` }).waitFor({ state: 'visible' });
      await checkImageTiles(islandDraft, companionImages.length);
      const imageCount = companion.getByRole('status').filter({ hasText: '将发送 6 张图片' });
      assert.ok(await imageCount.evaluate(node => node.getBoundingClientRect().height <= 1), '计数保留给辅助技术');
      const companionImagesClip = await companion.evaluate(() => {
        const input = document.querySelector('[data-testid="companion-command-input"]')?.getBoundingClientRect();
        const composer = document.querySelector('.island-composer')?.getBoundingClientRect();
        const send = document.querySelector('button[aria-label="发送"]')?.getBoundingClientRect();
        return {
          innerHeight: window.innerHeight,
          inputWidth: input?.width ?? 0,
          composerWidth: composer?.width ?? 0,
          inputHeight: input?.height ?? 0,
          inputBottom: input?.bottom ?? Infinity,
          sendTop: send?.top ?? -1,
          sendBottom: send?.bottom ?? Infinity,
        };
      });
      assert.ok(companionImagesClip.inputWidth >= 260 && companionImagesClip.inputWidth >= companionImagesClip.composerWidth * 0.8,
        JSON.stringify(companionImagesClip));
      assert.ok(companionImagesClip.inputHeight >= 28 && companionImagesClip.inputBottom <= companionImagesClip.innerHeight,
        JSON.stringify(companionImagesClip));
      assert.ok(companionImagesClip.sendTop >= 0 && companionImagesClip.sendBottom <= companionImagesClip.innerHeight,
        JSON.stringify(companionImagesClip));
      await saveIslandShot('island-image-context');
      const extra = Array.from({ length: 4 }, (_, i) => ({ name: `附图${i}.png`, type: 'image/png', base64: imageBase64 }));
      await pasteImages(companion, '告诉 Wick 你想做什么', extra);
      const lastImage = companion.getByRole('button', { name: '移除图片 附图3.png' });
      await lastImage.waitFor({ state: 'visible' });
      await companion.getByText('共 10 张', { exact: true }).waitFor();
      assert.ok(await lastImage.evaluate(el => {
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }), '溢出时新图片的移除键必须直接可点');
      await saveIslandShot('island-image-overflow');
      await companion.getByRole('button', { name: '添加文件', exact: true }).click();
      await companion.getByText('共 11 项', { exact: true }).waitFor();
      const tray = companion.getByRole('group', { name: '待发送附件' });
      await lastImage.focus();
      await tray.evaluate(row => { row.scrollLeft = row.scrollWidth - row.clientWidth - 18; });
      await companion.keyboard.press('Tab');
      assert.ok(await islandFileRemove.evaluate(el => {
        const tile = el.parentElement;
        return el === document.activeElement && tile.getBoundingClientRect().right <= tile.parentElement.getBoundingClientRect().right;
      }), 'Tab 切到部分露出的文件时，整项和移除键都应滚入附件栏');
      await checkFileName(companion, islandFileRemove);
      const hint = companion.getByRole('tooltip').filter({ hasText: 'file-context-demo.md' });
      await tray.evaluate(row => { row.scrollLeft -= row.lastElementChild.offsetWidth + 6; });
      assert.ok(await islandFileRemove.evaluate(el => {
        const tile = el.parentElement;
        return el === document.activeElement && tile.getBoundingClientRect().left >= tile.parentElement.getBoundingClientRect().right;
      }), '横滑一格后文件应离开附件栏，键盘焦点不变');
      await hint.waitFor({ state: 'hidden', timeout: 2000 });
      await tray.evaluate(row => { row.scrollLeft = row.scrollWidth; });
      await hint.waitFor({ state: 'visible', timeout: 2000 });
      await islandFileRemove.press('Enter');
      await islandFileRemove.waitFor({ state: 'detached' });
      await waitForDraftFocus();
      await companion.getByText('共 10 张', { exact: true }).waitFor();
      for (const image of extra.reverse()) {
        const remove = companion.getByRole('button', { name: '移除图片 ' + image.name });
        await remove.click();
        await remove.waitFor({ state: 'detached' });
      }
      assert.equal(await companion.getByText(/^共 \d+ 张$/).count(), 0);
      await checkImageTiles(islandDraft, companionImages.length);

      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: 'Wick · 专属对话' }).click();
      const permanentInput = main.getByLabel('Wick 消息');
      await permanentInput.waitFor({ state: 'visible' });
      await pickImage(main, permanentInput, true);
      const homeFileRemove = main.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await homeFileRemove.waitFor({ state: 'visible', timeout: 10000 });
      await checkFileTile(permanentInput);
      // Native picker stubs can delay the main-window screenshot. Check the live tile and tooltip.
      await main.getByText('file-context-demo.md', { exact: true }).waitFor({ state: 'visible' });
      await main.getByText('只读', { exact: true }).waitFor({ state: 'visible' });
      await checkFileName(main, homeFileRemove);
      await assertVisibleInViewport(main, '[aria-label="移除文件 file-context-demo.md"]',
        'Home 文件 Context 移除按钮', { minWidth: 20, minHeight: 20 });
      await homeFileRemove.click();
      await homeFileRemove.waitFor({ state: 'detached', timeout: 5000 });
      assert.ok(await permanentInput.evaluate(el => el === document.activeElement), '移除文件后应能接着输入');

      await companion.evaluate(() => {
        const target = /** @type {any} */ (window);
        target.__handoffAck = null;
        if (target.__handoffAckBound) return;
        target.__handoffAckBound = true;
        window.wick.onCompanionEvent(event => { if (event.kind === 'handoff-ack') target.__handoffAck = event; });
      });
      // Keep one real file Context chip on the island through the handoff to prove the new
      // stagedFileContextIds transport and the island-side ACK cleanup.
      await companion.getByRole('button', { name: '添加文件', exact: true }).click();
      await companion.getByRole('button', { name: '移除文件 file-context-demo.md' })
        .waitFor({ state: 'visible', timeout: 10000 });
      await companion.getByRole('button', { name: '在工作台展开' }).click();
      await main.getByRole('button', { name: `预览图片 ${companionImages[5].name}` }).waitFor({ state: 'visible' });
      await companion.waitForFunction(() => /** @type {any} */ (window).__handoffAck !== null, undefined, { timeout: 10000 }).catch(() => {});
      const handoffAck = await companion.evaluate(() => /** @type {any} */ (window).__handoffAck);
      assert.equal(handoffAck?.ok, true, `工作台未确认交接: ${JSON.stringify(handoffAck)}`);
      const handoffChip = companion.getByRole('button', { name: `预览图片 ${companionImages[5].name}` });
      await handoffChip.waitFor({ state: 'detached', timeout: 5000 }).catch(() => {});
      assert.equal(await handoffChip.count(), 0, '交接成功后原窗图片芯片应清空');
      // 预清理后不能再靠“旧芯片不存在”证明没有混入旧 Context；直接断言主窗只剩这六张交接图。
      const handedOffLabels = await main.getByRole('button', { name: /^预览图片 / }).evaluateAll(nodes =>
        nodes.map(node => node.getAttribute('aria-label')).sort());
      assert.deepEqual(handedOffLabels, companionImages.map(image => `预览图片 ${image.name}`).sort(),
        '交接后主窗只能包含本次交接的图片');
      await main.getByRole('button', { name: '移除文件 file-context-demo.md' })
        .waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await companion.getByRole('button', { name: '移除文件 file-context-demo.md' }).count(), 0,
        '交接 ACK 后岛内文件 Context 芯片应清空');
      const handoffShot = join(opts.outDir, `island-handoff-${theme}.png`);
      await main.waitForTimeout(160);
      await main.screenshot({ path: handoffShot });
      shots.push(handoffShot);

      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=main'))?.hide();
      });
      const approvalStore = new Store(join(dataDir, TASK_DATABASE));
      const approval = approvalStore.workspace.createTask({ title: '等待方案确认', model });
      const approvalPlanId = randomUUID();
      approvalStore.agents.event(approval.session.id, null, {
        kind: 'status', exitCode: null, text: '请确认执行方案',
        plan: { planId: approvalPlanId, revision: 1, change: 'initial', summary: '整理并输出报告', details: '先核对页面，再整理结论。', reason: '需要确认执行路线', basis: '当前页面内容', phase: 'proposed' },
      });
      approvalStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '等待方案确认' }), approval.task.id);
      await waitForSurface('approval');
      await companion.getByTestId('island-approval-card').waitFor({ state: 'visible' });
      assert.equal(await companion.getByTestId('island-approval-card').count(), 1);
      assert.equal(await companion.getByText('整理并输出报告').count(), 1);
      assert.equal(await companion.getByLabel('待处理队列切换').count(), 0);
      await saveIslandShot('island-approval');

      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), approval.task.id);

      const projectStore = new Store(join(dataDir, TASK_DATABASE));
      const project = projectStore.workspace.createTask({ title: '确认项目目录', model });
      const folder = '/tmp/Wick-M1/' + 'longdirectory'.repeat(6) + '/build/login-38743';
      const request = {
        requestId: randomUUID(), kind: 'choice', prompt: '确认交给 Codex 的项目目录',
        options: [{ id: '0', label: folder }, { id: 'manual', label: '手动输入目录' }],
      };
      projectStore.agents.event(project.session.id, null, {
        kind: 'status', exitCode: null, text: request.prompt,
        interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null },
      });
      projectStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '确认项目目录' }), project.task.id);
      const folderButton = companion.getByRole('button', { name: folder, exact: true });
      await folderButton.waitFor({ state: 'visible' });
      await saveIslandShot('island-project-choice');
      assert.ok(await folderButton.evaluate(button => {
        const range = document.createRange();
        range.selectNodeContents(button);
        const box = button.getBoundingClientRect();
        return [...range.getClientRects()].every(line => line.left >= box.left && line.right <= box.right
          && line.top >= box.top && line.bottom <= box.bottom);
      }), '项目目录每一行都应完整显示在选项内');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), project.task.id);

      // 桌面操控审批面：同时校验目标应用、风险与已有的真实批准入口（前一个待办已归档，单卡渲染）。
      const desktopApprovalStore = new Store(join(dataDir, TASK_DATABASE));
      const desktopApprovalTask = desktopApprovalStore.workspace.createTask({ title: '桌面操控待批准', model });
      desktopApprovalStore.agents.event(desktopApprovalTask.session.id, null, {
        kind: 'status', exitCode: null, text: '高危操作待批准',
        approval: {
          approvalId: randomUUID(), phase: 'requested', capability: 'desktop',
          actionSummary: '在「备忘录」点击「新建」', targetApp: '备忘录',
          targetElement: '新建按钮', riskReason: '会修改你的文档内容',
        },
      });
      desktopApprovalStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '桌面操控待批准' }), desktopApprovalTask.task.id);
      await waitForSurface('approval');
      await companion.getByTestId('island-approval-card').waitFor({ state: 'visible' });
      assert.equal(await companion.getByText('目标应用：备忘录').count(), 1);
      assert.equal(await companion.getByText('风险：会修改你的文档内容').count(), 1);
      assert.equal(await companion.getByRole('button', { name: '批准本次' }).count(), 1);
      await saveIslandShot('companion-approval');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), desktopApprovalTask.task.id);

      // Stage B Folder-Grant approval: detail rows, sandbox warning, and the task/persistent
      // scope switch (default task-only) must render before the two terminal buttons.
      const stageBApprovalStore = new Store(join(dataDir, TASK_DATABASE));
      const stageBApprovalTask = stageBApprovalStore.workspace.createTask({ title: '文件夹授权待批准', model });
      stageBApprovalStore.agents.event(stageBApprovalTask.session.id, null, {
        kind: 'status', exitCode: null, text: '文件夹授权待批准',
        approval: {
          approvalId: randomUUID(), phase: 'requested', capability: 'local_files',
          actionSummary: '写入「granted-folder」中的 plan.md', targetApp: 'Finder',
          riskReason: '会修改你授权文件夹中的既有文件',
          detailLines: ['文件夹：granted-folder', '文件：plan.md'],
          sandboxWarning: '烟测：该卡仅验证无 OS 沙箱告警展示，不会执行真实写入。',
          grantScopeOptions: ['task', 'persistent'],
        },
      });
      stageBApprovalStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '文件夹授权待批准' }), stageBApprovalTask.task.id);
      await waitForSurface('approval');
      await companion.getByTestId('island-approval-card').waitFor({ state: 'visible' });
      await companion.getByText('文件夹：granted-folder').waitFor({ state: 'visible' });
      await companion.getByText('文件：plan.md').waitFor({ state: 'visible' });
      await companion.getByRole('note').waitFor({ state: 'visible' });
      await companion.getByRole('group', { name: '授权范围' }).waitFor({ state: 'visible' });
      assert.equal(await companion.getByRole('button', { name: '仅本次任务' }).getAttribute('aria-pressed'), 'true');
      assert.equal(await companion.getByRole('button', { name: '批准本次' }).count(), 1);
      const islandPersistent = companion.getByRole('button', { name: '长期授权', exact: true });
      await islandPersistent.click();
      assert.equal(await islandPersistent.getAttribute('aria-pressed'), 'true');
      assert.equal(await companion.getByRole('button', { name: '批准本次' }).count(), 0);
      assert.equal(await companion.getByRole('button', { name: '确认长期授权' }).count(), 1);
      assert.equal(await companion.getByRole('button', { name: '拒绝' }).count(), 1);
      const checkApprovalGap = async () => {
        const gap = await companion.getByRole('note').evaluate(note =>
          note.nextElementSibling.getBoundingClientRect().top - note.getBoundingClientRect().bottom);
        assert.ok(gap >= 6, `审批提示下方仅有 ${gap}px`);
      };
      await checkApprovalGap();
      await saveIslandShot('island-stage-b-approval');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), stageBApprovalTask.task.id);

      // Command and MCP approvals share the same card contract but have their own labels and no
      // Folder-Grant scope switch; seed each once to prove the two-button/no-scope variant.
      const commandApprovalStore = new Store(join(dataDir, TASK_DATABASE));
      const commandApprovalTask = commandApprovalStore.workspace.createTask({ title: '命令待批准', model });
      commandApprovalStore.agents.event(commandApprovalTask.session.id, null, {
        kind: 'status', exitCode: null, text: '命令待批准',
        approval: {
          approvalId: randomUUID(), phase: 'requested', capability: 'command',
          actionSummary: '运行命令：python3 -c "print(1)"', targetApp: '终端',
          riskReason: '解释器命令需要逐次审批',
          detailLines: ['命令：python3 -c "print(1)"', '工作目录：/tmp/task', '网络：默认断网'],
          sandboxWarning: '烟测：无 OS 沙箱告警展示。',
        },
      });
      commandApprovalStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '命令待批准' }), commandApprovalTask.task.id);
      await waitForSurface('approval');
      await companion.getByText('命令：python3 -c "print(1)"').first().waitFor({ state: 'visible' });
      assert.equal(await companion.getByRole('group', { name: '授权范围' }).count(), 0);
      assert.equal(await companion.getByRole('button', { name: '批准本次' }).count(), 1);
      assert.equal(await companion.getByRole('button', { name: '拒绝' }).count(), 1);
      await checkApprovalGap();
      await saveIslandShot('island-command-approval');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), commandApprovalTask.task.id);

      const mcpApprovalStore = new Store(join(dataDir, TASK_DATABASE));
      const mcpApprovalTask = mcpApprovalStore.workspace.createTask({ title: 'MCP 待批准', model });
      mcpApprovalStore.agents.event(mcpApprovalTask.session.id, null, {
        kind: 'status', exitCode: null, text: 'MCP 待批准',
        approval: {
          approvalId: randomUUID(), phase: 'requested', capability: 'mcp',
          actionSummary: '调用 MCP 工具「本地工具示例 · write_note」', targetApp: '本地工具示例',
          riskReason: '该 MCP 工具未被声明为只读，可能修改外部系统或数据。',
          detailLines: ['MCP Server：本地工具示例', '工具：write_note', '参数：{"text":"summary"}'],
        },
      });
      mcpApprovalStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: 'MCP 待批准' }), mcpApprovalTask.task.id);
      await waitForSurface('approval');
      await companion.getByText('MCP Server：本地工具示例').first().waitFor({ state: 'visible' });
      assert.equal(await companion.getByRole('group', { name: '授权范围' }).count(), 0);
      assert.equal(await companion.getByRole('button', { name: '批准本次' }).count(), 1);
      assert.equal(await companion.getByRole('button', { name: '拒绝' }).count(), 1);
      await saveIslandShot('island-mcp-approval');
      await companion.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), mcpApprovalTask.task.id);

      const finishStore = new Store(join(dataDir, TASK_DATABASE));
      finishStore.agents.finishTurn(activeTask.session.id, liveRun.id, 'succeeded', '已整理 3 条要点。', null);
      finishStore.agents.finishTurn(secondLiveTask.session.id, secondRun.id, 'succeeded', '网页结果已核对。', null);
      finishStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '核对订单并发' }), activeTask.task.id);
      await waitForSurface('delivery');
      await companion.getByTestId('island-delivery-card').waitFor({ state: 'visible' });
      assert.equal(await companion.getByTestId('island-delivery-card').count(), 1);
      await saveIslandShot('island-delivery');
      await checkDeliveryCollapse(companion);
      const deliveryUnread = await companion.evaluate(async () =>
        (await window.wick.getCompanionState()).unreadTaskIds ?? []);
      assert.ok(deliveryUnread.length > 0);
      await companion.evaluate(ids => window.wick.setCompanionSurface({
        action: 'dismiss_delivery', clearUnreadTaskIds: ids,
      }), deliveryUnread);

      const reportStore = new Store(join(dataDir, TASK_DATABASE));
      const reportRun = reportStore.agents.startTurn(activeTask.session.id, '对比事务 A 提交和回滚时，B 各能更新多少行？', null, randomUUID());
      reportStore.close();
      const refreshReport = () => companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '核对订单并发更新' }), activeTask.task.id);
      await refreshReport();
      await waitForSurface('live_tasks');
      const resultStore = new Store(join(dataDir, TASK_DATABASE));
      resultStore.agents.finishTurn(activeTask.session.id, reportRun.id, 'succeeded', [
        '**A 提交后 B 更新 0 行，A 回滚后 B 更新 1 行。** B 仍需自行提交。',
        '| 事务 A | B 更新行数 |\n| --- | ---: |\n| 提交 | 0 行 |\n| 回滚 | 1 行 |',
        '## 为什么结果不同',
        '- **A 提交**后，订单状态已改变，不再符合 B 的更新条件。\n- **A 回滚**后，订单仍为 `PAYING`，B 可以把它改为 `SUCCESS`。',
        '## 适用条件',
        '假设 A 先锁定订单，B 等到锁释放。这个例子没有覆盖超时和其他事务竞争。',
        '### 后续建议\n- 解释锁等待超时的情况\n- 列出两个事务的执行顺序',
      ].join('\n\n'), null);
      resultStore.close();
      await refreshReport();
      await waitForSurface('delivery');
      const fullReport = companion.getByRole('button', { name: '完整报告', exact: true });
      await fullReport.waitFor();
      await companion.locator('.island-result-pair').waitFor();
      const summaryWidth = await saveIslandShot('island-result-pair');
      await fullReport.click();
      await companion.getByLabel('岛内预览').getByRole('table').waitFor();
      const followUps = companion.getByRole('group', { name: '建议追问' });
      const firstSuggestion = followUps.getByRole('button', { name: '解释锁等待超时的情况' });
      await firstSuggestion.waitFor();
      assert.equal(await followUps.getByRole('button').count(), 2);
      const reportWidth = await saveIslandShot('island-full-report');
      assert.ok(reportWidth > tasksWidth && reportWidth > summaryWidth);
      const followUp = companion.getByLabel('继续微调');
      const beforeFollowUp = await followUp.boundingBox();
      const suggestionsBounds = await followUps.boundingBox();
      assert.ok(suggestionsBounds.y + suggestionsBounds.height <= beforeFollowUp.y - 12,
        '建议追问必须完整显示在输入栏上方');
      await checkTabDraft(followUp, '解释锁等待超时的情况');
      await firstSuggestion.click();
      assert.equal(await followUp.inputValue(), '解释锁等待超时的情况');
      const reportMic = companion.getByRole('button', { name: '语音输入', exact: true });
      assert.equal(await reportMic.innerText(), '语音输入');
      assert.ok(await reportMic.isDisabled());
      assert.ok(await followUp.evaluate(node => node === document.activeElement));
      assert.deepEqual(await followUp.boundingBox(), beforeFollowUp);
      await saveIslandShot('island-followup-draft');
      const lastRun = await companion.evaluate(async taskId => (await window.wick.getTask({ taskId })).task.latestRun.id, activeTask.task.id);
      assert.equal(lastRun, reportRun.id, '点击建议不能直接发送');
      await followUp.fill('');
      await firstSuggestion.waitFor();
      await companion.evaluate(async () => {
        const state = await window.wick.getVoiceState();
        await window.wick.setVoiceSettings({ ...state.settings, autoSendAfterTranscription: false });
      });
      await reportMic.click();
      await waitForSurface('voice_listening');
      assert.deepEqual(await companion.evaluate(async () => (await window.wick.getVoiceState()).target),
        { kind: 'task', taskId: activeTask.task.id });
      await companion.evaluate(() => window.wick.cancelVoiceCapture());
      await companion.evaluate(taskId => window.wick.setCompanionSurface({ action: 'open_preview', taskId, focus: true }), activeTask.task.id);
      await companion.getByRole('button', { name: '关闭预览' }).click();
      await companion.getByLabel('岛内预览').waitFor({ state: 'hidden' });

      await companion.evaluate(taskId => window.wick.setCompanionSurface({ action: 'open_preview', taskId, focus: true }), longTask.task.id);
      await companion.getByLabel('岛内预览').waitFor({ state: 'visible' });
      await saveIslandShot('island-quicklook');
      // `任务截图` is an image alt/h2, not a form label: getByLabel can never match it.
      await companion.getByRole('img', { name: '任务截图' }).first().waitFor({ state: 'visible', timeout: 20000 });
      await companion.getByRole('button', { name: '预览截图' }).first().waitFor({ state: 'visible', timeout: 15000 });
      await companion.getByRole('button', { name: '预览截图' }).first().click();
      await companion.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'visible' });
      const artifactMetrics = await companion.evaluate(() => {
        const dialog = document.querySelector('.artifact-dialog');
        const rect = dialog?.getBoundingClientRect();
        const ancestors = [];
        for (let node = dialog?.parentElement; node && ancestors.length < 8; node = node.parentElement) {
          const style = getComputedStyle(node);
          const box = node.getBoundingClientRect();
          ancestors.push({
            tag: node.tagName, className: node.className?.toString().slice(0, 80),
            width: box.width, height: box.height, position: style.position,
            transform: style.transform, contain: style.contain, filter: style.filter,
          });
        }
        return {
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          left: rect?.left ?? -1,
          right: rect?.right ?? -1,
          top: rect?.top ?? -1,
          bottom: rect?.bottom ?? -1,
          position: dialog ? getComputedStyle(dialog).position : '',
          width: dialog ? getComputedStyle(dialog).width : '',
          transform: dialog ? getComputedStyle(dialog).transform : '',
          ancestors,
          bodyTransform: getComputedStyle(document.body).transform,
          rootTransform: getComputedStyle(document.querySelector('#root')).transform,
        };
      });
      assert.ok(
        artifactMetrics.left >= 0 && artifactMetrics.right <= artifactMetrics.innerWidth
          && artifactMetrics.top >= 0 && artifactMetrics.bottom <= artifactMetrics.innerHeight,
        `岛内截图预览不得超出视口: ${JSON.stringify(artifactMetrics)}`,
      );
      const islandOverlayCheck = await companion.evaluate(() => {
        const overlay = document.querySelector('.workbench-overlay');
        const img = document.querySelector('.artifact-dialog img')?.getBoundingClientRect();
        return {
          overlayBg: overlay ? getComputedStyle(overlay).backgroundColor : '',
          imgHeight: img?.height ?? 0,
        };
      });
      assert.equal(islandOverlayCheck.overlayBg, 'rgba(0, 0, 0, 0)', `岛内遮罩不得污染透明窗体背景: ${JSON.stringify(islandOverlayCheck)}`);
      assert.ok(islandOverlayCheck.imgHeight >= 140, `岛内预览图尺寸过小: ${JSON.stringify(islandOverlayCheck)}`);
      await saveIslandShot('island-artifact');
      await companion.keyboard.press('Escape');
      await companion.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'hidden' });
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));

      await app.evaluate(({ BrowserWindow }) => {
        const mainWindow = BrowserWindow.getAllWindows()
          .find(win => win.webContents.getURL().includes('window=main'));
        mainWindow?.show();
        mainWindow?.focus();
      });
      await main.bringToFront();
      await waitForSurface('idle');
      assert.equal(await app.evaluate(({ BrowserWindow }) => {
        const island = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=companion'));
        return island?.isVisible() ?? false;
      }), true, '主窗聚焦时灵动岛必须保持可见');
      await companion.locator('[data-surface="idle"]').waitFor({ state: 'visible' });
      await saveIslandShot('island-idle');
      await saveIslandShot('island-main-coexistence');
      // 岛窗口截图只含胶囊本身；再存一张同一时刻的主窗截图，成对证明两窗共存。
      const coexistenceMainShot = join(opts.outDir, `island-main-coexistence-main-${theme}.png`);
      await main.screenshot({ path: coexistenceMainShot });
      shots.push(coexistenceMainShot);

      // Stage C: standalone offer, then the same-task unread delivery + offer composite and the
      // pinned three-group queue. Offers are seeded after the idle proof so they cannot mask it.
      const stageC = await seedStageCOffers();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '登录材料待查看' }), stageC.taskId);
      await waitForSurface('offer');
      await companion.getByTestId('island-offer-card').waitFor({ state: 'visible' });
      assert.equal(await companion.getByTestId('island-offer-card').count(), 1);
      await companion.getByText('晨间候选：先整理今日会议要点').first().waitFor({ state: 'visible' });
      await saveIslandShot('island-offer');

      const stageCFinish = new Store(join(dataDir, TASK_DATABASE));
      stageCFinish.agents.finishTurn(stageC.sessionId, stageC.runId, 'succeeded', '需求写密码，设计稿写验证码，两份材料仍不一致。', null);
      stageCFinish.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '登录材料待查看' }), stageC.taskId);
      await waitForSurface('delivery');
      await companion.getByTestId('island-delivery-card').waitFor({ state: 'visible' });
      await companion.getByTestId('island-delivery-merged-offer').waitFor({ state: 'visible' });
      assert.equal(await companion.getByTestId('island-delivery-merged-offer').count(), 1,
        '同一任务的未读交付与请缨必须合并为一张复合卡');
      const stageCOverflow = companion.getByTestId('island-overflow-badge');
      await stageCOverflow.waitFor({ state: 'visible' });
      assert.match((await stageCOverflow.textContent()) ?? '', /\+1/);
      await saveIslandShot('island-delivery-merged-offer');
      await companion.bringToFront();
      await stageCOverflow.click();
      await companion.getByTestId('island-grouped-queue').waitFor({ state: 'visible' });
      await companion.locator('.island-drawer').focus();
      assert.equal(await companion.getByRole('group', { name: '交付' }).count(), 1);
      assert.equal(await companion.getByRole('group', { name: '请缨' }).count(), 1);
      assert.equal(await companion.getByText('含请缨', { exact: true }).count(), 1);
      await saveIslandShot('island-queue');
      assert.equal(await companion.getByText('登录材料待查看', { exact: true }).count(), 1, '待看结果不重复铺进历史任务');
      assert.equal(await companion.getByTestId('island-grouped-queue').isVisible(), true, '截图完成时待看队列必须仍可见');

      // Clear the seeded Stage C items so later recipes keep their single-card expectations.
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
      const stageCUnread = await companion.evaluate(async () =>
        (await window.wick.getCompanionState()).unreadTaskIds ?? []);
      await companion.evaluate(ids => window.wick.setCompanionSurface({
        action: 'dismiss_delivery', clearUnreadTaskIds: ids,
      }), stageCUnread.length ? stageCUnread : [stageC.taskId]);
      await companion.evaluate(async ids => {
        // Composite convergence already withdrew the task-bound offer when its delivery was dismissed.
        const state = await window.wick.proactivityState();
        const active = new Set(state.activeOffers.map(offer => offer.id));
        for (const offerId of ids) {
          if (active.has(offerId)) {
            await window.wick.proactivityRespondOffer({ offerId, action: { kind: 'dismissOnce' } });
          }
        }
      }, stageC.offerIds);
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '登录材料待查看' }), stageC.taskId);

      await main.getByTestId('nav-workbench').click();
      await main.locator('.permanent-chat').waitFor({ state: 'visible', timeout: 8000 });
      await main.waitForTimeout(250);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const cardsShot = join(opts.outDir, `workbench-permanent-${theme}.png`);
      await main.screenshot({ path: cardsShot });
      shots.push(cardsShot);
      const chatOrder = await main.locator('.permanent-stream .wick-chat-line').allInnerTexts();
      assert.deepEqual(chatOrder.slice(-2).map(line => line.trim()),
        ['能帮我看看这张图里的两个事务吗？', '可以，我先看看谁拿到了锁。']);
      const homeText = await main.locator('.permanent-stream').textContent();

      const chatInput = main.locator('.permanent-composer');
      assert.equal(await chatInput.getByRole('button', { name: '添加文件' }).count(), 1);
      assert.equal(await chatInput.getByRole('button', { name: /选择模型|看屏幕|文件夹|选择窗口/ }).count(), 0);
      assert.equal(await chatInput.getByRole('button', { name: '发送', exact: true }).count(), 1);
      assert.equal(await chatInput.getByRole('button', { name: '语音输入' }).count(), 0);
      await pasteImages(main, 'Wick 消息', [
        { name: '普通图片.png', type: 'image/png', base64: imageBase64 },
        { name: '空-MIME-图片.PNG', type: '', base64: imageBase64 },
      ]);
      await main.getByRole('button', { name: '预览图片 空-MIME-图片.PNG' }).waitFor({ state: 'visible' });
      await checkImageTiles(permanentInput, companionImages.length + 2);
      const workbenchImagesShot = join(opts.outDir, `workbench-image-context-${theme}.png`);
      await main.screenshot({ path: workbenchImagesShot });
      shots.push(workbenchImagesShot);
      await main.getByRole('button', { name: '预览图片 空-MIME-图片.PNG' }).click();
      await main.getByRole('dialog', { name: '空-MIME-图片.PNG' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '关闭图片预览' }).click();
      await main.getByRole('dialog', { name: '空-MIME-图片.PNG' }).waitFor({ state: 'hidden' });

      // Stage B routes non-image drops to file Context; a synthetic File has no filesystem path,
      // so the composer must explain that the native picker is required instead of the old
      // image-only rejection.
      await pasteImages(main, 'Wick 消息', [{ name: '不支持的文件.txt', type: '', base64: imageBase64 }]);
      await main.getByRole('alert').filter({ hasText: '无法获取这些文件的本地路径' }).waitFor({ state: 'visible' });
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const imageHandoffShot = join(opts.outDir, `workbench-image-handoff-${theme}.png`);
      await main.screenshot({ path: imageHandoffShot });
      shots.push(imageHandoffShot);

      // Remove the handoff draft before capturing the brief or beginning the next theme.
      await permanentInput.fill('');
      const attachments = main.getByRole('button', { name: /^移除(图片|文件) / });
      for (let count = await attachments.count(); count > 0; count--) {
        const label = await attachments.first().getAttribute('aria-label');
        await attachments.first().click();
        await main.getByRole('button', { name: label, exact: true }).waitFor({ state: 'detached', timeout: 3000 });
      }
      assert.equal(await attachments.count(), 0);
      await main.getByRole('alert').filter({ hasText: '无法获取这些文件的本地路径' }).waitFor({ state: 'hidden', timeout: 3000 });

      await main.locator('.task-sidebar button', { hasText: '核对订单并发更新' }).first().click();
      const taskView = main.locator('.task-detail');
      await taskView.getByRole('table').waitFor();
      await taskView.getByRole('group', { name: '建议追问' }).waitFor();
      const reportShot = join(opts.outDir, `workbench-task-report-${theme}.png`);
      await main.screenshot({ path: reportShot });
      shots.push(reportShot);
      const firstView = await taskView.locator('.task-content').evaluate(panel => {
        const answer = panel.querySelector('.message-assistant:last-child .safe-markdown');
        const first = answer.querySelector('p').getBoundingClientRect();
        const table = answer.querySelector('table').getBoundingClientRect();
        const area = panel.getBoundingClientRect();
        const heading = answer.querySelector('h2').getBoundingClientRect();
        return { top: first.top - area.top, spaceBelowTable: area.bottom - table.bottom, spaceBelowHeading: area.bottom - heading.bottom };
      });
      assert.ok(firstView.top >= 0 && firstView.spaceBelowTable >= 0,
        '打开已完成的任务应先看到最新结论和对照表 ' + JSON.stringify(firstView));
      assert.ok(firstView.spaceBelowHeading >= 0, '建议栏上方的报告标题必须完整 ' + JSON.stringify(firstView));
      if (await taskView.locator('.task-content').evaluate(el => el.scrollHeight - el.scrollTop - el.clientHeight >= 64)) {
        const backToBottom = taskView.getByRole('button', { name: '回到底部' });
        await backToBottom.click();
        await main.waitForFunction(() => {
          const el = document.querySelector('.task-content');
          return el.scrollHeight - el.scrollTop - el.clientHeight <= 1;
        }, undefined, { timeout: 3000 });
        assert.equal(await backToBottom.count(), 0);
      }
      const taskDraft = taskView.getByLabel('任务消息');
      await checkTabDraft(taskDraft, '解释锁等待超时的情况');
      await taskView.getByRole('button', { name: '列出两个事务的执行顺序', exact: true }).click();
      assert.equal(await taskDraft.inputValue(), '列出两个事务的执行顺序');
      assert.ok(await taskDraft.evaluate(el => el === document.activeElement));
      await taskDraft.fill('');
      assert.equal(await main.evaluate(async id => (await window.wick.getTask({ taskId: id })).task.latestRun.id,
        activeTask.task.id), reportRun.id, 'Tab 与点选建议均不得发送');

      await main.locator('.task-sidebar button', { hasText: '整理购物清单' }).first().click();
      const taskContent = taskView.locator('.task-content');
      await taskContent.getByText(sortedItems).waitFor({ state: 'visible', timeout: 8000 });
      const taskReader = () => taskContent.evaluate(panel => ({
        top: panel.scrollTop, gap: panel.scrollHeight - panel.clientHeight - panel.scrollTop,
      }));
      assert.ok((await taskReader()).gap <= 1, '添加图片前读到最新消息');
      const detailShot = join(opts.outDir, `workbench-detail-${theme}.png`);
      await main.screenshot({ path: detailShot });
      shots.push(detailShot);
      assert.equal(await taskContent.locator('.message-assistant').count(), 5);
      assert.equal(await taskContent.getByText(sortedItems).count(), 1);
      assert.doesNotMatch(await taskContent.textContent(), /已执行\s*\d+\s*步|执行步骤 #|模型用量|kimi-coding/);
      assert.equal(await taskContent.locator('summary').count(), 0);
      assert.doesNotMatch(homeText, /已执行\s*\d+\s*步|模型用量/);
      await checkTabDraft(taskDraft, '整理购物清单');
      await taskDraft.fill('再按类别排序');
      await taskDraft.press('Meta+n');
      assert.equal(await taskContent.getByText(sortedItems).count(), 1, '⌘N 不应切离当前任务');
      assert.equal(await taskDraft.inputValue(), '再按类别排序');
      assert.equal(await taskDraft.evaluate(element => element === document.activeElement), true);
      await pickImage(main, taskDraft, true);
      const taskFile = taskView.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await checkFileTile(taskDraft);
      assert.ok((await taskReader()).gap <= 1, '输入框只剩文件时仍跟随最新消息');
      await checkFileName(main, taskFile);
      await taskFile.press('Enter');
      await taskFile.waitFor({ state: 'detached' });
      assert.ok(await taskDraft.evaluate(el => el === document.activeElement), '键盘移除文件后焦点应回到任务输入框');
      assert.equal(await taskDraft.inputValue(), '再按类别排序');
      await pasteImages(main, '任务消息', [{ name: '清单.png', type: 'image/png', base64: imageBase64 }]);
      const removeImage = taskView.getByRole('button', { name: '移除图片 清单.png' });
      await removeImage.waitFor({ state: 'visible' });
      await checkImageTiles(taskDraft, 1);
      const reading = await taskReader();
      assert.ok(reading.gap <= 1, '输入框加图增高后，最新回复应保持可见 ' + JSON.stringify(reading));
      const taskImageShot = join(opts.outDir, `workbench-task-image-${theme}.png`);
      await main.screenshot({ path: taskImageShot });
      shots.push(taskImageShot);
      await removeImage.click();
      await removeImage.waitFor({ state: 'detached' });
      assert.equal(await taskDraft.inputValue(), '再按类别排序', '移除图片应保留文字草稿');
      await taskContent.evaluate(panel => { panel.scrollTop = 20; });
      await taskView.getByRole('button', { name: '回到底部' }).waitFor({ timeout: 3000 });
      const earlier = await taskReader();
      assert.ok(earlier.gap > 64);
      await pickImage(main, taskDraft);
      assert.ok(Math.abs((await taskReader()).top - earlier.top) <= 1, '回看历史时添加和移除图片不得跳到最新消息');
      await taskDraft.fill('');

      await main.locator('.task-sidebar button', { hasText: '双代码块长回复卡' }).first().click();
      const files = taskContent.getByText('3 个文件', { exact: true });
      await files.waitFor({ state: 'visible', timeout: 8000 });
      await files.scrollIntoViewIfNeeded();
      const scrollBefore = await taskContent.evaluate(el => el.scrollTop);
      await files.click();
      const weeklyReport = taskContent.getByText('weekly-report.md', { exact: true });
      await weeklyReport.waitFor({ state: 'visible' });
      assert.doesNotMatch(await taskContent.textContent(), /已执行\s*\d+\s*步|已生成命令日志|printf weekly-report/);
      const scrollAfter = await taskContent.evaluate(el => el.scrollTop);
      assert.ok(Math.abs(scrollAfter - scrollBefore) <= 1, `展开文件时位置跳动 (${scrollBefore} -> ${scrollAfter})`);
      await files.click();
      await weeklyReport.waitFor({ state: 'hidden' });
      await main.getByRole('button', { name: '直接预览' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '直接预览' }).click();
      const taskPreview = main.getByRole('dialog', { name: '任务预览' });
      await taskPreview.waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      await assertVisibleInViewport(main, '[role="dialog"]', '主工作台 QuickLook 弹窗', { minWidth: 300, minHeight: 240 });
      const quickLookShot = join(opts.outDir, `workbench-quicklook-${theme}.png`);
      await main.screenshot({ path: quickLookShot });
      shots.push(quickLookShot);
      await main.locator('.quick-look-body').evaluate(element => { element.scrollTop = element.scrollHeight; });
      await taskPreview.getByText('本地文件', { exact: true }).waitFor({ state: 'visible' });
      const commandLogRow = taskPreview.locator('.artifact-gallery li').filter({ hasText: 'command-demo.log' });
      await commandLogRow.waitFor({ state: 'visible', timeout: 8000 });
      for (const action of ['在访达中显示', '快速预览']) {
        await commandLogRow.getByRole('button', { name: `${action} command-demo.log` }).waitFor();
      }
      const restoreButton = taskPreview.getByRole('button', { name: '恢复 plan.md 的改前版本' });
      await restoreButton.waitFor({ state: 'visible', timeout: 8000 });
      const filesShot = join(opts.outDir, `workbench-artifact-files-${theme}.png`);
      await main.screenshot({ path: filesShot });
      shots.push(filesShot);
      await restoreButton.click();
      const restoreFeedback = taskPreview.getByText('已恢复 plan.md 的改前版本。');
      await restoreFeedback.waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await readFile(stageBGrantFile, 'utf8'), stageBGrantOriginal);
      await restoreFeedback.scrollIntoViewIfNeeded();
      await main.waitForTimeout(120);
      const restoredShot = join(opts.outDir, `workbench-artifact-restored-${theme}.png`);
      await main.screenshot({ path: restoredShot });
      shots.push(restoredShot);
      await taskPreview.getByRole('button', { name: '预览截图' }).click();
      await main.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const artifactShot = join(opts.outDir, `workbench-artifact-${theme}.png`);
      await main.screenshot({ path: artifactShot });
      shots.push(artifactShot);
      const artifactLayers = await main.evaluate(() => {
        const dialogs = Array.from(document.querySelectorAll('[role="dialog"]'));
        const quickLook = dialogs.find(dialog => dialog.textContent?.includes('关闭预览'));
        const artifact = dialogs.find(dialog => dialog.textContent?.includes('截图预览'));
        const overlay = document.querySelector('.workbench-overlay');
        return {
          quickLook: quickLook ? Number(getComputedStyle(quickLook).zIndex) : -1,
          artifact: artifact ? Number(getComputedStyle(artifact).zIndex) : -1,
          overlay: overlay ? Number(getComputedStyle(overlay).zIndex) : -1,
        };
      });
      assert.ok(artifactLayers.artifact > artifactLayers.quickLook && artifactLayers.overlay > artifactLayers.quickLook,
        `Artifact preview must layer above QuickLook: ${JSON.stringify(artifactLayers)}`);
      await main.getByRole('button', { name: '关闭', exact: true }).click();
      await main.getByRole('dialog', { name: '截图预览' }).waitFor({ state: 'hidden' });
      await main.getByRole('dialog', { name: '任务预览' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '关闭预览' }).click();

      const workbenchLiveStore = new Store(join(dataDir, TASK_DATABASE));
      const workbenchLiveRun = workbenchLiveStore.agents.startTurn(activeTask.session.id, '验证实时进度', null, randomUUID());
      workbenchLiveStore.agents.event(activeTask.session.id, workbenchLiveRun.id, { kind: 'change', exitCode: null, text: '正在整理实时步骤' });
      workbenchLiveStore.close();
      await main.evaluate(taskId => window.wick.renameTask({ taskId, title: '核对订单并发' }), activeTask.task.id);
      await main.locator('.task-sidebar button', { hasText: '核对订单并发' }).first().click();
      await main.getByText('正在整理实时步骤', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await taskContent.locator('summary').count(), 0);
      assert.equal(await main.getByText('Wick 正在执行…').count(), 0);
      const activeProgress = main.getByRole('progressbar', { name: '当前执行进度' });
      assert.equal(await activeProgress.getAttribute('aria-valuenow'), null);
      const movingBar = main.locator('.progress-indeterminate');
      assert.notEqual(await movingBar.evaluate(element => getComputedStyle(element).animationName), 'none');
      const runningShot = join(opts.outDir, `workbench-running-${theme}.png`);
      await main.screenshot({ path: runningShot });
      shots.push(runningShot);
      await main.evaluate(() => window.wick.setAppPreferences({ reduceMotion: true }));
      await main.waitForFunction(() => getComputedStyle(document.querySelector('.progress-indeterminate')).animationName === 'none');
      await main.evaluate(() => window.wick.setAppPreferences({ reduceMotion: false }));
      const retryStore = new Store(join(dataDir, TASK_DATABASE));
      retryStore.agents.event(activeTask.session.id, workbenchLiveRun.id, { kind: 'command', exitCode: 0, text: '命令已结束（退出码 0）' });
      retryStore.agents.event(activeTask.session.id, workbenchLiveRun.id, { kind: 'status', exitCode: null, text: '模型服务暂时不可用，正在自动重试（第 1/3 次）…' });
      retryStore.close();
      await main.evaluate(taskId => window.wick.renameTask({ taskId, title: '核对订单并发' }), activeTask.task.id);
      await taskContent.getByText(/正在自动重试/).waitFor({ state: 'visible', timeout: 8000 });
      assert.doesNotMatch(await taskContent.textContent(), /正在运行命令|正在整理实时步骤|退出码/);
      const retryShot = join(opts.outDir, `workbench-retry-${theme}.png`);
      await main.screenshot({ path: retryShot });
      shots.push(retryShot);
      const finishedStore = new Store(join(dataDir, TASK_DATABASE));
      finishedStore.agents.event(activeTask.session.id, workbenchLiveRun.id, { kind: 'status', exitCode: null, text: '模型用量' });
      await main.evaluate(taskId => window.wick.renameTask({ taskId, title: '核对订单并发' }), activeTask.task.id);
      await taskContent.getByText('正在执行', { exact: true }).waitFor({ state: 'visible', timeout: 8000 });
      assert.doesNotMatch(await taskContent.textContent(), /正在自动重试|正在整理实时步骤|模型用量/);
      const resumedShot = join(opts.outDir, `workbench-resumed-${theme}.png`);
      await main.screenshot({ path: resumedShot });
      shots.push(resumedShot);
      for (const run of finishedStore.agents.runningRuns()) {
        finishedStore.agents.finishTurn(run.agentId, run.id, 'interrupted', null, '烟测结束');
      }
      finishedStore.agents.event(secondDispatchTask.session.id, null, { kind: 'status', exitCode: null, text: '启动失败：请先选择可用模型。' });
      finishedStore.close();
      await main.getByRole('button', { name: '返回专属对话' }).click();
      await main.locator(`[data-dispatch-id="${secondDispatchId}"]`).getByRole('button', { name: /打开任务/ }).click();
      await taskContent.getByText(/启动失败：请先选择可用模型/).waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await taskContent.locator('summary').count(), 0);
      const failedStartShot = join(opts.outDir, `workbench-start-failure-${theme}.png`);
      await main.screenshot({ path: failedStartShot });
      shots.push(failedStartShot);
      await main.getByRole('button', { name: '返回专属对话' }).click();

      const workbenchApprovalStore = new Store(join(dataDir, TASK_DATABASE));
      const workbenchApproval = workbenchApprovalStore.workspace.createTask({ title: '工作台方案确认', model });
      workbenchApprovalStore.agents.event(workbenchApproval.session.id, null, {
        kind: 'status', exitCode: null, text: '请确认执行方案',
        plan: { planId: randomUUID(), revision: 1, change: 'initial', summary: '整理并输出报告', details: '先核对页面，再整理结论。', reason: '需要确认执行路线', basis: '当前页面内容', phase: 'proposed' },
      });
      workbenchApprovalStore.close();
      await main.evaluate(id => window.wick.renameTask({ taskId: id, title: '工作台方案确认' }), workbenchApproval.task.id);
      const brief = main.getByRole('region', { name: '工作简报' });
      const decision = brief.getByRole('button', { name: /工作台方案确认/ });
      await decision.waitFor({ state: 'visible', timeout: 8000 });
      assert.match(await decision.innerText(), /整理并输出报告/);
      await decision.scrollIntoViewIfNeeded();
      const briefShot = join(opts.outDir, `workbench-brief-${theme}.png`);
      await main.screenshot({ path: briefShot });
      shots.push(briefShot);
      await decision.click();
      await main.getByRole('button', { name: '批准执行' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '返回专属对话' }).click();
      await main.locator('.task-sidebar button', { hasText: '工作台方案确认' }).first().click();
      const approveButton = main.getByRole('button', { name: '批准执行' });
      await approveButton.waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await approveButton.evaluate(element => element.classList.contains('bg-[var(--accent-solid)]')), true);
      assert.equal(await main.getByRole('button', { name: '发送' }).count(), 0);
      assert.equal(await main.getByRole('button', { name: '语音输入' }).isDisabled(), true);
      assert.equal(await main.getByRole('button', { name: '添加文件' }).isDisabled(), true);
      const approvalShot = join(opts.outDir, `workbench-approval-${theme}.png`);
      await main.screenshot({ path: approvalShot });
      shots.push(approvalShot);

      const moreButton = main.getByRole('button', { name: '更多任务操作' });
      await moreButton.click();
      await main.getByRole('button', { name: '归档' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const popoverShot = join(opts.outDir, `workbench-actions-popover-${theme}.png`);
      await main.screenshot({ path: popoverShot });
      shots.push(popoverShot);
      await main.getByRole('button', { name: '删除' }).click();
      await main.getByRole('alertdialog').waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      const dialogShot = join(opts.outDir, `workbench-delete-dialog-${theme}.png`);
      await main.screenshot({ path: dialogShot });
      shots.push(dialogShot);
      await main.keyboard.press('Escape');
      await main.getByRole('alertdialog').waitFor({ state: 'hidden' });
      assert.equal(await moreButton.evaluate(element => element === document.activeElement), true);
      await main.getByRole('button', { name: '返回专属对话' }).click();
      await main.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), workbenchApproval.task.id);

      // 工作台侧的 Stage B 审批卡与灵动岛共用字段：详情行、沙箱告警、默认仅本次任务。
      const stageBWorkbenchStore = new Store(join(dataDir, TASK_DATABASE));
      const stageBWorkbench = stageBWorkbenchStore.workspace.createTask({ title: '工作台文件夹授权', model });
      stageBWorkbenchStore.agents.event(stageBWorkbench.session.id, null, {
        kind: 'status', exitCode: null, text: '文件夹授权待批准',
        approval: {
          approvalId: randomUUID(), phase: 'requested', capability: 'local_files',
          actionSummary: '写入「granted-folder」中的 plan.md', targetApp: 'Finder',
          riskReason: '会修改你授权文件夹中的既有文件',
          detailLines: ['文件夹：granted-folder', '文件：plan.md'],
          sandboxWarning: '烟测：该卡仅验证无 OS 沙箱告警展示，不会执行真实写入。',
          grantScopeOptions: ['task', 'persistent'],
        },
      });
      stageBWorkbenchStore.close();
      await main.evaluate(id => window.wick.renameTask({ taskId: id, title: '工作台文件夹授权' }), stageBWorkbench.task.id);
      await main.locator('.task-sidebar button', { hasText: '工作台文件夹授权' }).first().click();
      await main.getByText('文件夹：granted-folder').waitFor({ state: 'visible', timeout: 8000 });
      await main.getByText('文件：plan.md').waitFor({ state: 'visible' });
      await main.getByRole('note').waitFor({ state: 'visible' });
      await main.getByRole('group', { name: '授权范围' }).waitFor({ state: 'visible' });
      assert.equal(await main.getByRole('button', { name: '仅本次任务' }).getAttribute('aria-pressed'), 'true');
      assert.equal(await main.getByRole('button', { name: '批准本次' }).count(), 1);
      const workbenchPersistent = main.getByRole('button', { name: '长期授权', exact: true });
      await workbenchPersistent.click();
      assert.equal(await workbenchPersistent.getAttribute('aria-pressed'), 'true');
      assert.equal(await main.getByRole('button', { name: '批准本次' }).count(), 0);
      const stageBApprove = main.getByRole('button', { name: '确认长期授权' });
      await stageBApprove.scrollIntoViewIfNeeded();
      await stageBApprove.waitFor({ state: 'visible', timeout: 5000 });
      assert.equal(await main.getByRole('button', { name: '拒绝' }).count(), 1);
      const stageBWorkbenchShot = join(opts.outDir, `workbench-stage-b-approval-${theme}.png`);
      await main.waitForFunction(
        () => document.querySelector('[role="group"][aria-label="授权范围"]')?.getAnimations({ subtree: true }).length === 0,
        undefined, { timeout: 2000 },
      );
      const summary = main.getByRole('region', { name: '待处理事项' })
        .getByText('写入「granted-folder」中的 plan.md', { exact: true });
      assert.ok(await summary.evaluate(el => {
        const { left, top, width } = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(left + width / 2, top + 1));
      }), '确认长期授权时，动作摘要必须仍在审批区内可见');
      await main.screenshot({ path: stageBWorkbenchShot });
      shots.push(stageBWorkbenchShot);
      await main.getByRole('button', { name: '返回专属对话' }).click();
      await main.evaluate(id => window.wick.archiveTask({ taskId: id, archived: true }), stageBWorkbench.task.id);

      // 语音聆听态：依赖 WICK_VOICE_SMOKE_MOCK=1 的确定性假采集，不触发 TCC。
      // 关闭自动发送，避免 mock 周期性 final 在长截图期间派生真实 Home 轮次干扰后续步骤。
      const surfaceBeforeVoice = await companion.evaluate(async () =>
        (await window.wick.getCompanionState()).surface);
      await companion.evaluate(async () => {
        const state = await window.wick.getVoiceState();
        await window.wick.setVoiceSettings({ ...state.settings, autoSendAfterTranscription: false });
        await window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
      });
      await waitForSurface('voice_listening');
      await saveIslandShot('companion-voice-listening');
      const voiceLayout = await companion.evaluate(async () => {
        const { displayGeometry } = await window.wick.getCompanionState();
        const hint = document.querySelector('.island-voice-transcript');
        const rectOf = selector => {
          const element = document.querySelector(selector);
          if (!element || element.hidden || getComputedStyle(element).visibility === 'hidden') return null;
          const rect = element.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        };
        return {
          width: window.innerWidth,
          height: window.innerHeight,
          notchWidth: displayGeometry.notchWidth,
          hintWrapped: hint?.textContent === '说完即可松开' && hint.scrollHeight > Math.ceil(parseFloat(getComputedStyle(hint).lineHeight)),
          surface: document.querySelector('[data-surface]')?.getAttribute('data-surface') ?? null,
          meter: rectOf('[data-testid="island-voice-meter"]'),
          notch: rectOf('[data-testid="island-notch-safe-zone"]'),
          stop: rectOf('button[aria-label="停止并识别"]'),
          cancel: rectOf('button[aria-label="取消语音"]'),
        };
      });
      const inside = (rect, minWidth = 1, minHeight = 1) => Boolean(rect)
        && rect.width >= minWidth && rect.height >= minHeight
        && rect.x >= 0 && rect.y >= 0
        && rect.x + rect.width <= voiceLayout.width + 1 && rect.y + rect.height <= voiceLayout.height + 1;
      assert.equal(voiceLayout.surface, 'voice_listening', `语音聆听态表面错误: ${JSON.stringify(voiceLayout)}`);
      assert.ok(inside(voiceLayout.meter, 12, 6), `语音音量条必须完整可见: ${JSON.stringify(voiceLayout)}`);
      if (voiceLayout.notchWidth > 0) {
        assert.ok(inside(voiceLayout.notch), `刘海安全区必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
        const edge = (voiceLayout.width - voiceLayout.notchWidth) / 2;
        assert.ok(voiceLayout.meter.x + voiceLayout.meter.width <= edge && voiceLayout.stop?.x >= edge + voiceLayout.notchWidth,
          `聆听指示和操作必须分居摄像头两侧: ${JSON.stringify(voiceLayout)}`);
        assert.equal(voiceLayout.hintWrapped, false, '默认聆听提示应在刘海左翼完整显示一行');
      }
      assert.ok(inside(voiceLayout.stop), `「停止并识别」按钮必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
      assert.ok(inside(voiceLayout.cancel), `「取消语音」按钮必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
      await companion.evaluate(() => window.wick.cancelVoiceCapture());
      await waitForSurface(surfaceBeforeVoice);
      assert.equal(await companion.locator('[data-surface="voice_listening"]').count(), 0, '取消语音后必须退出聆听态');
    }

    if (opts.preset === 'settings' || opts.preset === 'all') {
      await main.getByTestId('nav-settings').click();
      const settingsContent = main.locator('.settings-content');
      for (const [label, slug] of [
        ['模型与用量', 'settings-models'],
        ['通用', 'settings-general'],
        ['日常浏览器', 'settings-browser'],
        ['看屏与桌面操控', 'settings-screen'],
        ['语音交互', 'settings-voice'],
        ['本地文件与授权', 'settings-local-files'],
        ['灵动岛与快捷键', 'settings-hotkey'],
        ['开发工具', 'settings-external-agents'],
        ['命令、技能与 MCP', 'settings-commands'],
      ]) {
        await main.locator('.settings-nav button', { hasText: label }).click();
        await main.getByRole('heading', { name: label }).waitFor({ state: 'visible', timeout: 5000 });
        await main.waitForTimeout(200);
        if (slug === 'settings-models') {
          await settingsContent.locator('summary', { hasText: '运行限制（高级）' })
            .waitFor({ state: 'visible', timeout: 5000 });
          await settingsContent.getByRole('button', { name: '选择模型' })
            .waitFor({ state: 'visible', timeout: 5000 });
        }
        if (slug === 'settings-external-agents') {
          const toggle = main.getByRole('checkbox', { name: '连接 Codex' });
          await toggle.click();
          const consent = main.getByRole('alertdialog');
          await consent.waitFor({ state: 'visible' });
          assert.match(await consent.innerText(), /当轮原话.*现场.*看屏图像.*保存/);
          const consentShot = join(opts.outDir, `${slug}-consent-${theme}.png`);
          await main.screenshot({ path: consentShot, animations: 'disabled' });
          shots.push(consentShot);
          await main.keyboard.press('Escape');
          await consent.waitFor({ state: 'hidden' });
          assert.equal(await toggle.isChecked(), false);
          if (theme === themes.at(-1)) {
            await toggle.click();
            await consent.getByRole('button', { name: '同意并连接' }).click();
            await main.getByRole('button', { name: '将 Codex设为首选' }).click();
            await main.getByRole('button', { name: '刷新状态' }).click();
            await main.getByRole('button', { name: '将 Wick 内置设为首选' }).click();
            await main.getByRole('button', { name: '将 Codex设为首选' }).waitFor();
            await toggle.click();
            await main.getByRole('button', { name: '将 Codex设为首选' }).waitFor({ state: 'hidden' });
            assert.equal(await toggle.isChecked(), false);
          }
        }
        if (slug === 'settings-local-files') {
          for (const group of ['受管产物目录', '长期文件夹授权', '安全边界']) {
            await main.getByRole('heading', { name: group, exact: true }).waitFor({ state: 'visible', timeout: 5000 });
          }
          await main.getByText(/granted-folder/).first().waitFor({ state: 'visible', timeout: 5000 });
          const grantPathMetrics = await settingsContent.locator('code', { hasText: 'granted-folder' }).first().evaluate(element => ({
            text: element.innerText.trim(),
            scrollWidth: element.scrollWidth,
            clientWidth: element.clientWidth,
            textOverflow: getComputedStyle(element).textOverflow,
          }));
          assert.match(grantPathMetrics.text, /granted-folder$/, '长期授权路径必须保留文件夹名');
          assert.ok(
            grantPathMetrics.scrollWidth <= grantPathMetrics.clientWidth + 1
              && grantPathMetrics.textOverflow !== 'ellipsis',
            `长期授权路径必须完整可读不得截断: ${JSON.stringify(grantPathMetrics)}`,
          );
        }
        if (slug === 'settings-commands') {
          for (const group of ['命令权限', '技能', 'MCP Server']) {
            await main.getByRole('heading', { name: group, exact: true }).waitFor({ state: 'visible', timeout: 5000 });
          }
          await settingsContent.getByText(/已启用 \d+ \/ 40 个工具/).first()
            .waitFor({ state: 'visible', timeout: 5000 });
          await settingsContent.getByRole('button', { name: '刷新', exact: true }).first()
            .waitFor({ state: 'visible', timeout: 5000 });
          await main.getByText(/周报整理/).first().waitFor({ state: 'visible', timeout: 5000 });
          await main.getByText(/本地工具示例/).first().waitFor({ state: 'visible', timeout: 5000 });
          // Scroll to the seeded skill row, not the heading: at 960x640 the heading can already be
          // at the fold, making scrollIntoViewIfNeeded a no-op and the shot a duplicate of the top.
          await main.getByText(/周报整理/).first().scrollIntoViewIfNeeded();
          await main.waitForTimeout(120);
          const skillsShot = join(opts.outDir, `${slug}-skills-${theme}.png`);
          await main.screenshot({ path: skillsShot });
          shots.push(skillsShot);
          await main.getByRole('checkbox', { name: '启用 本地工具示例' }).scrollIntoViewIfNeeded();
          await main.waitForTimeout(120);
          await assertVisibleInViewport(main, '[aria-label="启用 本地工具示例"]', 'MCP 示例服务开关');
          const mcpShot = join(opts.outDir, `${slug}-mcp-${theme}.png`);
          await main.screenshot({ path: mcpShot });
          shots.push(mcpShot);
          await main.locator('.settings-content').evaluate(element => { element.scrollTop = 0; });
        }
        if (slug === 'settings-voice') {
          for (const section of ['权限状态', '离线语音模型', '识别与播报行为']) {
            await main.getByRole('heading', { name: section }).waitFor({ state: 'visible', timeout: 5000 });
          }
          await settingsContent.getByText('辅助功能', { exact: true }).first()
            .waitFor({ state: 'visible', timeout: 5000 });
          // 语音页高于窗口：单独存一张滚到底的权限状态证据。
          await main.locator('.settings-content').evaluate(element => { element.scrollTop = element.scrollHeight; });
          await main.getByRole('heading', { name: '权限状态' }).scrollIntoViewIfNeeded();
          await main.waitForTimeout(120);
          const permissionsShot = join(opts.outDir, `${slug}-permissions-${theme}.png`);
          await main.screenshot({ path: permissionsShot });
          shots.push(permissionsShot);
          await main.locator('.settings-content').evaluate(element => { element.scrollTop = 0; });
        }
        // 文档级不溢出还不够：`.settings-content` 自己滚动时面板内部可能已经横向溢出。
        const overflow = await main.evaluate(() => ({
          docOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
          overflowElements: Array.from(document.querySelectorAll('.settings-content'))
            .filter(element => element.scrollWidth > element.clientWidth + 1)
            .map(element => `${element.tagName.toLowerCase()} ${element.scrollWidth}/${element.clientWidth}`),
        }));
        assert.deepEqual(overflow, { docOverflow: false, overflowElements: [] },
          `${slug} 横向溢出: ${JSON.stringify(overflow)}`);
        const shot = join(opts.outDir, `${slug}-${theme}.png`);
        await main.screenshot({ path: shot, animations: 'disabled' });
        shots.push(shot);
      }
    }
  }

  if (opts.preset === 'cognition' || opts.preset === 'all') {
    // After both themes are captured, mutate the disposable profile once to prove the actual
    // edit/remove/clear write path (the per-theme passes only open and cancel dialogs).
    await main.getByTestId('nav-workbench').click();
    await main.getByRole('button', { name: 'Wick 眼中的我' }).click();
    await main.getByRole('heading', { name: 'Wick 眼中的我' }).waitFor({ state: 'visible' });
    await main.getByRole('tab', { name: /我推测的/ }).click();
    const edited = '烟测编辑后的推测';
    await main.getByRole('button', { name: /编辑 解释原理时给一个具体例子/ }).click();
    const editInput = main.getByLabel('偏好内容');
    await editInput.fill(edited);
    await main.locator('article').filter({ has: editInput }).getByRole('button', { name: '保存' }).click();
    // User edits are explicit by contract: the corrected item leaves the inferred filter.
    await main.getByRole('tab', { name: /你告诉我的/ }).click();
    await main.getByText(edited, { exact: true }).waitFor({ state: 'visible' });
    await main.getByRole('button', { name: new RegExp(`移除 ${edited}`) }).click();
    const retractDialog = main.getByRole('alertdialog');
    await retractDialog.getByRole('button', { name: '停止使用' }).click();
    await retractDialog.waitFor({ state: 'hidden' });
    await main.getByText(edited, { exact: true }).waitFor({ state: 'hidden' });
    await main.getByRole('tab', { name: /我推测的/ }).click();
    await main.getByRole('button', { name: '清空推测' }).click();
    const clearDialog = main.getByRole('alertdialog');
    await clearDialog.getByRole('button', { name: '清空推测' }).click();
    await clearDialog.waitFor({ state: 'hidden' });
    await main.getByText(/还没有推测偏好/).waitFor({ state: 'visible' });
    assert.equal(await main.getByText(/^已清空 \d+ 条推测偏好，原对话记录仍保留。$/).count(), 1,
      '清空推测后必须给出批量结果提示，而不是单条撤回文案');
    const clearedShot = join(opts.outDir, `cognition-cleared-${themes[themes.length - 1] ?? 'dark'}.png`);
    await main.screenshot({ path: clearedShot });
    shots.push(clearedShot);
  }

  if (opts.preset === 'materials') {
    await smokeMaterialRestart({ app, companion, taskId: longTask.task.id, shots, outDir: opts.outDir, consoleErrors, pageErrors }, async () => {
      smokeBrowserSocket?.close();
      await app.close();
      app = await electron.launch({ executablePath: electronPath, args: [appDir], env });
      companion = await app.firstWindow({ timeout: 25000 });
      companion.on('pageerror', err => pageErrors.push(err.message));
      companion.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
      await companion.waitForFunction(() => Boolean(window.wick?.listMaterials));
      assert.ok(companion.url().includes('window=companion'));
      assert.equal(app.windows().length, 1, '重启后应只展示灵动岛');
      return { app, companion };
    });
  }
  assert.deepEqual(consoleErrors, [], `Unexpected console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `Unexpected page errors: ${pageErrors.join('; ')}`);
  console.log(JSON.stringify({
    ok: true,
    outDir: opts.outDir,
    size: `${opts.width}x${opts.height}`,
    themes,
    shots,
    consoleErrors,
    pageErrors,
  }, null, 2));
} catch (error) {
  // Keep the failure diagnosable: a timeout otherwise leaves only Playwright's locator log.
  const prefix = `failure-${themes[0] ?? 'unknown'}`;
  const failure = {
    ok: false,
    outDir: opts.outDir,
    size: `${opts.width}x${opts.height}`,
    themes,
    shots,
    consoleErrors,
    pageErrors,
    error: error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { name: typeof error, message: String(error) },
  };
  await writeFile(join(opts.outDir, `${prefix}.json`), `${JSON.stringify(failure, null, 2)}\n`).catch(() => {});
  const panels = (app?.windows() ?? []).filter(page => page.url().includes('window=material'));
  for (const [name, page] of [['main', main], ['companion', companion], ...panels.map((page, i) => ['material-' + i, page])]) {
    if (!page) continue;
    await page.screenshot({ path: join(opts.outDir, `${prefix}-${name}.png`), timeout: 3500 }).catch(() => {});
    const html = await page.content().catch(() => '');
    if (html) await writeFile(join(opts.outDir, `${prefix}-${name}.html`), html).catch(() => {});
    const text = await page.locator('body').innerText().catch(() => '');
    if (text) await writeFile(join(opts.outDir, `${prefix}-${name}.txt`), text).catch(() => {});
  }
  console.error(`smoke failed; diagnostics written to ${join(opts.outDir, `${prefix}.json`)}`);
  throw error;
} finally {
  // 断言失败时也必须收掉 Electron / helper / worker：它们持有 workRoot 里的 profile。
  smokeBrowserSocket?.close();
  await app?.close().catch(() => {});
  await rm(workRoot, { recursive: true, force: true });
}
