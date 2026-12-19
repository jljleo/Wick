/**
 * Isolated Electron UI smoke & screenshot harness for Wick.
 * WARNING: Never copy a real host `data/pi/auth.json` into temporary smoke profiles;
 * OAuth refresh tokens are single-use and consuming them here invalidates host login state.
 */
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, cp, rename, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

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
    if (arg === '--preset' && next && ['workbench', 'settings', 'onboarding', 'cognition', 'codex', 'all'].includes(next)) {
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
  await page.getByRole('group', { name: '灵动岛视图' }).waitFor({ state: 'visible', timeout: 3000 });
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

const traceTask = store.workspace.createTask({ title: '长执行记录任务', model });
for (let m = 1; m <= 5; m++) {
  const r = store.agents.startTurn(traceTask.session.id, `第 ${m} 轮核对请求`, null, randomUUID());
  if (m === 5) {
    for (let e = 1; e <= 55; e++) {
      store.agents.event(traceTask.session.id, r.id, { kind: 'change', exitCode: 0, text: `执行步骤 #${e}` });
    }
  }
  store.agents.finishTurn(traceTask.session.id, r.id, 'succeeded', `第 ${m} 轮核对已完成。`, null);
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
const activeTask = store.workspace.createTask({ title: '实时运行任务', model });
const secondLiveTask = store.workspace.createTask({ title: '第二条实时任务', model });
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
  if (!method) return fs.writeFileSync(__dirname+'/reply-'+id,JSON.stringify(result));
  send({id,result:method === 'thread/read' ? {thread:{id:params.threadId,turns:[]}} : {}});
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
  await app.firstWindow({ timeout: 25000 });
  const deadline = Date.now() + 25000;
  while (app.windows().length < 2 && Date.now() < deadline) await new Promise(r => setTimeout(r, 50));
  const pages = app.windows();
  await Promise.all(pages.map(p => p.waitForLoadState('domcontentloaded')));
  // Stub only the native picker boundary; the host still validates/stages the returned path.
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, fileContextFixture);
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
  await main.waitForFunction(() => window.wick.getBrowserTree().then(tree => tree.pendingPairings.length === 1));
  const pairingRequestId = await main.evaluate(() => window.wick.getBrowserTree().then(tree => tree.pendingPairings[0].requestId));
  await main.evaluate(requestId => window.wick.respondBrowserPairing({ requestId, approved: true }), pairingRequestId);
  smokeBrowserSocket.send(JSON.stringify({
    type: 'tabs_snapshot',
    tabs: [{ tabId: 8, windowId: 1, title: 'Smoke 示例页', url: 'https://example.com/', active: true, pinned: false }],
  }));
  await main.waitForFunction(() => window.wick.getBrowserTree().then(tree => tree.browsers.some(browser =>
    browser.browserId === 'smoke-chrome' && browser.tabs.some(tab => tab.tabId === 8 && tab.title === 'Smoke 示例页'))));
  await main.waitForSelector('[data-testid=create-task]', { timeout: 15000 });
  await main.bringToFront();
  await main.waitForTimeout(250);
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=main'))?.focus();
  });
  await companion.waitForFunction(async () => (await window.wick.getCompanionState()).surface === 'idle');
  const companionVisible = await app.evaluate(({ BrowserWindow }) => {
    const companion = BrowserWindow.getAllWindows().find(win => win.webContents.getURL().includes('window=companion'));
    return companion ? companion.isVisible() : null;
  });
  assert.equal(companionVisible, true, 'Main window focus must keep the island visible without blocking it');

  // Stage C quiet rows: commitments/mutes never change the island surface, so they can be seeded
  // after the idle assertion and before the cognition panel opens.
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

    if (opts.preset === 'codex') {
      const checkRetry = async (page, surface) => {
        await page.getByText('本轮已收到', { exact: true }).waitFor();
        await page.getByText('已排入下一轮，当前执行仍可能继续', { exact: true }).waitFor();
        await page.getByText(retryText, { exact: true }).scrollIntoViewIfNeeded();
        await page.getByText(/\/projects\/shop/).first().waitFor();
        const card = page.locator('.home-task-ref, .island-task-card').filter({ hasText: retryText });
        assert.equal(await card.getByRole('button', { name: '打开原会话', exact: true }).count(), 0);
        assert.equal(await page.locator('.home-task-ref, .island-task-card').filter({ hasText: '保留小标题' })
          .getByRole('button', { name: '打开原会话', exact: true }).count(), 0);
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
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'tasks', focus: true }));
      await ensureCompanionDrawer(companion, '回执');
      await companion.getByRole('button', { name: /^任务 / }).click();
      await checkRetry(companion, 'island');
      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));

      // Seed a completed turn after the idle check, then refresh both windows through the host.
      const db = new Store(join(dataDir, TASK_DATABASE));
      const externalSessionId = randomUUID();
      const thread = randomUUID();
      const dispatchId = randomUUID();
      const turn = randomUUID();
      try {
        db.externalSessions.register(externalSessionId, thread, '/projects/shop', '登录页');
        db.externalSessions.record({
          dispatchId, externalSessionId, homeRunId: randomUUID(), kind: 'initial', userRawText: '检查登录页',
          deliveryMode: 'started', receiptState: 'running', externalTurnId: turn, createdAt: new Date().toISOString(),
        });
        db.externalSessions.receipt(dispatchId, 'running', 'started', turn);
        db.externalSessions.finish(thread, turn, 'completed', { dispatchId, verification: {
          requirements: ['检查登录页'], reportedItems: ['修复登录按钮'], verifiedItems: ['接口未改动'],
          unverifiedGaps: ['移动端表现'], pendingNextTurnSupplements: ['保留配色'], needsUserDecision: [],
          wickTokens: 0, externalTokens: null, read: false, followupId: null,
        } });
      } finally { db.close(); }
      await main.evaluate(id => window.wick.externalSessionsSetFollow({ externalSessionId: id, followState: 'following' }), externalSessionId);
      const brief = main.getByRole('region', { name: '工作简报' });
      const delivery = companion.getByTestId('island-delivery-card');
      for (const panel of [brief, delivery]) {
        await panel.getByRole('button', { name: '打开原会话', exact: true }).waitFor({ timeout: 5000 });
        for (const text of ['Codex 自报 · 修复登录按钮', '我核对了 · 接口未改动', '未核实 · 移动端表现', '尚未在本轮生效 · 保留配色']) {
          await panel.getByText(text, { exact: true }).waitFor({ timeout: 5000 });
        }
      }
      // A hidden BrowserWindow stops producing frames; show it without dismissing the island.
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()
        .find(win => win.webContents.getURL().includes('window=main')).showInactive());
      await brief.scrollIntoViewIfNeeded();
      for (const [page, name] of [[main, 'main'], [companion, 'island']]) {
        const shot = join(opts.outDir, `codex-brief-${name}-${theme}.png`);
        await page.screenshot({ path: shot, animations: 'disabled' });
        shots.push(shot);
      }
      await delivery.getByRole('button', { name: '已读', exact: true }).click();
      await delivery.waitFor({ state: 'hidden' });
      await brief.getByText(/未核实.*移动端/).waitFor({ state: 'hidden' });
      await main.getByText(/未核实.*移动端/).first().waitFor();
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
      await companion.waitForFunction(async () => (await window.wick.getVoiceState()).phase === 'listening', undefined, {timeout:5000});
      await approval.getByRole('button',{name:'停止并识别'}).click({timeout:5000});
      await companion.waitForFunction(() => {
        const answer = document.querySelector('[data-testid="island-approval-card"] textarea');
        return answer instanceof HTMLTextAreaElement && answer.value.includes('语音输入的冒烟测试');
      }, undefined, {timeout:5000});
      assert.equal(await brief.getByRole('textbox',{name:'登录失败时，在哪里显示提示？'}).inputValue(), '');
      await approval.getByRole('radio',{name:/输入框下方/}).check({timeout:5000});
      await brief.getByText('登录失败时，在哪里显示提示？').scrollIntoViewIfNeeded();
      await shotPair('question');
      await approval.getByRole('button',{name:'提交回答'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(JSON.parse(await readFile(reply,'utf8')),{answers:{placement:{answers:['输入框下方']}}});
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
      assert.deepEqual(JSON.parse(await readFile(mcp,'utf8')),{action:'accept',content:{decision:'once'}});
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
      assert.deepEqual(JSON.parse(await readFile(command,'utf8')),{decision:rule});
      const file = await ask('item/fileChange/requestApproval',{grantRoot:workRoot});
      for (const panel of [brief,approval]) {
        await panel.getByRole('button',{name:'本次会话允许…'}).click({timeout:5000});
        await panel.getByText(/释放会话后失效/).scrollIntoViewIfNeeded();
        assert.equal(await panel.getByRole('button',{name:/始终允许/}).count(),0);
      }
      await shotPair('session');
      await brief.getByRole('button',{name:'确认本次会话允许'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(JSON.parse(await readFile(file,'utf8')),{decision:'acceptForSession'});
      const decline = await ask('item/fileChange/requestApproval', {});
      for (const panel of [brief,approval]) {
        await panel.getByRole('button',{name:'拒绝本次请求'}).waitFor({timeout:5000});
        assert.equal(await panel.getByRole('button',{name:/批准|结束本轮|打开原会话/}).count(),0);
      }
      await shotPair('decline');
      await brief.getByRole('button',{name:'拒绝本次请求'}).click();
      await approval.waitFor({state:'hidden',timeout:5000});
      assert.deepEqual(JSON.parse(await readFile(decline,'utf8')),{decision:'decline'});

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
      await main.getByRole('button', { name: '选择浏览器标签页' }).click();
      await main.getByRole('option', { name: 'Chrome · Smoke 示例页' }).click();
      await main.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
      await main.getByRole('button', { name: '选择浏览器标签页' }).filter({ hasText: 'Chrome · Smoke 示例页' }).waitFor({ state: 'visible' });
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
      await main.getByRole('button', { name: 'Wick · 专属对话' }).click();
      await main.getByRole('heading', { name: 'Wick · 专属对话' }).waitFor({ state: 'visible' });
      await main.getByTestId('walla-buddy-svg').waitFor({ state: 'visible' });
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const emptyShot = join(opts.outDir, `workbench-empty-${theme}.png`);
      await main.screenshot({ path: emptyShot });
      shots.push(emptyShot);

      await main.getByTestId('create-task').click();
      const composer = main.getByLabel('任务消息');
      await composer.waitFor({ state: 'visible' });
      assert.equal(await composer.evaluate(element => element === document.activeElement), true);
      assert.equal(await main.getByLabel('任务标题').count(), 0);
      assert.equal(await main.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth), false);
      const composerShot = join(opts.outDir, `workbench-new-task-${theme}.png`);
      const sendDraft = main.locator('.workbench-primary');
      assert.ok(await sendDraft.isDisabled());
      await main.screenshot({ path: composerShot });
      shots.push(composerShot);
      await main.getByRole('button', { name: '文件', exact: true }).click();
      const newTaskFileChip = main.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await newTaskFileChip.waitFor({ state: 'visible', timeout: 10000 });
      await main.getByText('file-context-demo.md', { exact: true }).waitFor({ state: 'visible' });
      await assertVisibleInViewport(main, '[aria-label="移除文件 file-context-demo.md"]',
        '新任务文件 Context 移除按钮', { minWidth: 20, minHeight: 20 });
      await main.getByText('只读', { exact: true }).waitFor();
      assert.ok(await sendDraft.isEnabled());
      await newTaskFileChip.click();
      await newTaskFileChip.waitFor({ state: 'detached', timeout: 5000 });
      assert.ok(await sendDraft.isDisabled());
      await composer.fill('整理当前页面的重点与行动项');
      await main.waitForFunction(() => {
        const button = document.querySelector('.workbench-primary');
        return button instanceof HTMLButtonElement && !button.disabled;
      });
      await main.waitForTimeout(180);
      const activeShot = join(opts.outDir, `workbench-new-task-active-${theme}.png`);
      await main.screenshot({ path: activeShot });
      shots.push(activeShot);

      await main.setViewportSize({ width: 1440, height: 900 });
      await composer.fill('中文'.repeat(78));
      await main.setViewportSize({ width: opts.width, height: opts.height });
      await main.waitForFunction(() => {
        const element = document.querySelector('textarea[aria-label="任务消息"]');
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
    }

    if (opts.preset === 'workbench' || opts.preset === 'all') {
      const imageBase64 = makeChartPng().toString('base64');
      const saveIslandShot = async name => {
        // 等展开动画结束再量尺寸，避免 rect 处于 translate/scale 过渡中造成假溢出。
        await companion.waitForFunction(
          () => document.getAnimations().every(animation => animation.playState !== 'running'),
          undefined, { timeout: 2000 },
        ).catch(() => {});
        await companion.waitForTimeout(60);
        const metrics = await companion.evaluate(() => {
          const shell = document.querySelector('[data-testid="island-shell"]')?.getBoundingClientRect();
          return {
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
        const path = join(opts.outDir, `${name}-${theme}.png`);
        await companion.screenshot({ path });
        shots.push(path);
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
        await companion.waitForTimeout(120);
        const themedPath = join(opts.outDir, `companion-desktop-control-${otherTheme}.png`);
        await companion.screenshot({ path: themedPath });
        shots.push(themedPath);
        await main.evaluate(t => window.wick.setAppPreferences({ theme: t }), theme);
        await companion.waitForFunction(t => document.documentElement.dataset.theme === t, theme, { timeout: 3000 });
        await companion.waitForTimeout(120);
      }
      await companion.evaluate(() => window.wick.stopDesktopControl());
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (await companion.locator('[data-surface="desktop_control"]').count() === 0) break;
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      assert.equal(await companion.locator('[data-surface="desktop_control"]').count(), 0, '急停后横幅必须收起');
      }

      // 隐藏主窗后启动两条真实运行，验证两翼实况。
      await app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find(win => win.webContents.getURL().includes('window=main'))
          ?.hide();
      });
      const liveStore = new Store(join(dataDir, TASK_DATABASE));
      const liveRun = liveStore.agents.startTurn(activeTask.session.id, '实时读取页面', null, randomUUID());
      liveStore.agents.event(activeTask.session.id, liveRun.id, { kind: 'change', exitCode: null, text: '正在整理实时步骤' });
      const secondRun = liveStore.agents.startTurn(secondLiveTask.session.id, '等待网页结果', null, randomUUID());
      liveStore.agents.event(secondLiveTask.session.id, secondRun.id, { kind: 'change', exitCode: null, text: '等待网页返回' });
      liveStore.close();
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '实时运行任务' }), activeTask.task.id);
      await waitForSurface('live_tasks');
      await companion.locator('.island-wings-grid[aria-label="后台任务实况"]').waitFor({ state: 'visible' });
      assert.equal(await companion.locator('.island-wings-grid .island-wing').count(), 2);
      assert.equal(await companion.getByRole('button', { name: /^实时运行任务：/ }).count(), 1);
      assert.equal(await companion.getByRole('button', { name: /^第二条实时任务：/ }).count(), 1);
      await saveIslandShot('island-live-tasks');

      await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
      // macOS can keep the hidden main window as the active window; bring the island forward
      // explicitly so the drawer is not collapsed by a blur race, then pin focus inside the
      // focusable drawer section so screenshot/theme transitions cannot start the blur timer.
      await ensureCompanionDrawer(companion, '对话抽屉');
      // Same Playwright visibility-predicate quirk as the post-popover wait below: attach + a
      // direct isVisible assertion is stable for this textarea.
      await companion.getByTestId('companion-command-input').waitFor({ state: 'attached' });
      assert.equal(await companion.getByTestId('companion-command-input').isVisible(), true,
        '灵动岛对话输入框必须可见');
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
      await companion.getByRole('button', { name: '选择浏览器标签页' }).click();
      await companion.getByRole('option', { name: 'Chrome · Smoke 示例页' }).click();
      await companion.locator('[data-radix-popper-content-wrapper]').waitFor({ state: 'detached' });
      await companion.getByRole('button', { name: '选择浏览器标签页' }).filter({ hasText: 'Chrome · Smoke 示例页' }).waitFor({ state: 'visible' });
      await saveIslandShot('island-drawer-chat');

      const islandTabs = companion.getByRole('group', { name: '灵动岛视图' });
      const tasksTab = islandTabs.getByRole('button', { name: /^任务 \d+$/ });
      await ensureCompanionDrawer(companion, '任务标签');
      await tasksTab.click();
      assert.equal(await tasksTab.getAttribute('aria-pressed'), 'true');
      assert.equal(await islandTabs.getByRole('button', { name: '对话' }).getAttribute('aria-pressed'), 'false');
      await companion.locator('.island-task-list[aria-label="工作任务"]').waitFor({ state: 'visible' });
      assert.ok(await companion.locator('.island-task-card').count() > 0);
      assert.equal(await companion.getByTestId('companion-command-input').count(), 0, '任务标签页应隐藏聊天输入框');
      await saveIslandShot('island-drawer-tasks');
      await ensureCompanionDrawer(companion, '对话标签');
      await islandTabs.getByRole('button', { name: '对话' }).click();
      assert.equal(await islandTabs.getByRole('button', { name: '对话' }).getAttribute('aria-pressed'), 'true');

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
      await companion.getByRole('button', { name: '文件', exact: true }).click();
      const islandFileChip = companion.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await islandFileChip.waitFor({ state: 'visible', timeout: 10000 });
      assert.equal(await companion.getByText('只读', { exact: true }).count() > 0, true);
      await saveIslandShot('island-file-context');
      await islandFileChip.click();
      await islandFileChip.waitFor({ state: 'detached', timeout: 5000 });

      const companionImages = Array.from({ length: 6 }, (_, index) => ({
        name: index === 0 ? `长文件名-${'截图-'.repeat(24)}${index + 1}.png` : `伴侣图片-${index + 1}.png`,
        type: index % 2 ? '' : 'image/png',
        base64: imageBase64,
      }));
      await pasteImages(companion, '告诉 Wick 你想做什么', companionImages);
      await companion.getByRole('button', { name: `预览图片 ${companionImages[5].name}` }).waitFor({ state: 'visible' });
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

      await main.getByTestId('nav-workbench').click();
      await main.getByRole('button', { name: 'Wick · 专属对话' }).click();
      const permanentInput = main.getByLabel('Wick 消息');
      await permanentInput.waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '文件', exact: true }).click();
      const homeFileChip = main.getByRole('button', { name: '移除文件 file-context-demo.md' });
      await homeFileChip.waitFor({ state: 'visible', timeout: 10000 });
      // Playwright main-window screenshot can hang after the mocked native picker; prove the
      // chip through the rendered viewport instead (the island file-context shot covers pixels).
      await main.getByText('file-context-demo.md', { exact: true }).waitFor({ state: 'visible' });
      await main.getByText('只读', { exact: true }).waitFor({ state: 'visible' });
      await assertVisibleInViewport(main, '[aria-label="移除文件 file-context-demo.md"]',
        'Home 文件 Context 移除按钮', { minWidth: 20, minHeight: 20 });
      await homeFileChip.click();
      await homeFileChip.waitFor({ state: 'detached', timeout: 5000 });

      await companion.evaluate(() => {
        const target = /** @type {any} */ (window);
        target.__handoffAck = null;
        if (target.__handoffAckBound) return;
        target.__handoffAckBound = true;
        window.wick.onCompanionEvent(event => { if (event.kind === 'handoff-ack') target.__handoffAck = event; });
      });
      // Keep one real file Context chip on the island through the handoff to prove the new
      // stagedFileContextIds transport and the island-side ACK cleanup.
      await companion.getByRole('button', { name: '文件', exact: true }).click();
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
      await companion.evaluate(id => window.wick.renameTask({ taskId: id, title: '实时运行任务' }), activeTask.task.id);
      await waitForSurface('delivery');
      await companion.getByTestId('island-delivery-card').waitFor({ state: 'visible' });
      assert.equal(await companion.getByTestId('island-delivery-card').count(), 1);
      await saveIslandShot('island-delivery');
      const deliveryUnread = await companion.evaluate(async () =>
        (await window.wick.getCompanionState()).unreadTaskIds ?? []);
      assert.ok(deliveryUnread.length > 0);
      await companion.evaluate(ids => window.wick.setCompanionSurface({
        action: 'dismiss_delivery', clearUnreadTaskIds: ids,
      }), deliveryUnread);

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
      assert.equal(await companion.getByRole('group', { name: '交付' }).count(), 1);
      assert.equal(await companion.getByRole('group', { name: '请缨' }).count(), 1);
      assert.equal(await companion.getByText('含请缨', { exact: true }).count(), 1);
      await saveIslandShot('island-queue');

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

      await main.getByRole('button', { name: '选择模型' }).click();
      await main.getByRole('option').first().waitFor({ state: 'visible' });
      await main.waitForTimeout(180);
      const modelPopoverClip = await main.evaluate(() => {
        const popover = document.querySelector('[data-radix-popper-content-wrapper]')?.getBoundingClientRect();
        const headerBottom = document.querySelector('header')?.getBoundingClientRect().bottom ?? 0;
        return { innerHeight: window.innerHeight, headerBottom, top: popover?.top ?? -1, bottom: popover?.bottom ?? Infinity };
      });
      assert.ok(
        modelPopoverClip.top >= Math.max(0, modelPopoverClip.headerBottom)
          && modelPopoverClip.bottom <= modelPopoverClip.innerHeight,
        `workbench model picker must not clip or overlap topbar: ${JSON.stringify(modelPopoverClip)}`,
      );
      const modelPickerShot = join(opts.outDir, `workbench-model-picker-${theme}.png`);
      await main.screenshot({ path: modelPickerShot });
      shots.push(modelPickerShot);
      await main.keyboard.press('Escape');
      await main.getByRole('option').first().waitFor({ state: 'hidden' });

      await pasteImages(main, 'Wick 消息', [
        { name: '普通图片.png', type: 'image/png', base64: imageBase64 },
        { name: '空-MIME-图片.PNG', type: '', base64: imageBase64 },
      ]);
      await main.getByRole('button', { name: '预览图片 空-MIME-图片.PNG' }).waitFor({ state: 'visible' });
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

      await main.locator('.task-sidebar button', { hasText: '长执行记录任务' }).first().click();
      await main.getByText('已执行 55 步').waitFor({ state: 'visible', timeout: 8000 });
      await main.waitForTimeout(200);
      const scrollBefore = await main.evaluate(() => document.querySelector('.task-content').scrollTop);
      const details = main.locator('.execution-trace');
      if (!(await details.evaluate(el => el.hasAttribute('open')))) {
        await main.locator('.execution-trace summary').click();
        await main.waitForTimeout(200);
      }
      const scrollAfter = await main.evaluate(() => document.querySelector('.task-content').scrollTop);
      assert.equal(Math.abs(scrollAfter - scrollBefore) <= 1, true, `Trace expand jumped scrollTop (${scrollBefore} -> ${scrollAfter})`);
      const detailShot = join(opts.outDir, `workbench-detail-${theme}.png`);
      await main.screenshot({ path: detailShot });
      shots.push(detailShot);

      await main.locator('.task-sidebar button', { hasText: '双代码块长回复卡' }).first().click();
      await main.getByRole('button', { name: '直接预览' }).waitFor({ state: 'visible' });
      await main.getByRole('button', { name: '直接预览' }).click();
      await main.getByRole('dialog', { name: '任务预览' }).waitFor({ state: 'visible' });
      await main.waitForTimeout(160);
      await assertVisibleInViewport(main, '[role="dialog"]', '主工作台 QuickLook 弹窗', { minWidth: 300, minHeight: 240 });
      const quickLookShot = join(opts.outDir, `workbench-quicklook-${theme}.png`);
      await main.screenshot({ path: quickLookShot });
      shots.push(quickLookShot);
      await main.locator('.quick-look-body').evaluate(element => { element.scrollTop = element.scrollHeight; });
      await main.getByText('本地文件', { exact: true }).waitFor({ state: 'visible' });
      const commandLogRow = main.locator('.artifact-gallery li').filter({ hasText: 'command-demo.log' }).first();
      await commandLogRow.waitFor({ state: 'visible', timeout: 8000 });
      for (const action of ['在访达中显示', '快速预览']) {
        await commandLogRow.getByRole('button', { name: `${action} command-demo.log` }).waitFor();
      }
      const restoreButton = main.getByRole('button', { name: '恢复 plan.md 的改前版本' });
      await restoreButton.waitFor({ state: 'visible', timeout: 8000 });
      const filesShot = join(opts.outDir, `workbench-artifact-files-${theme}.png`);
      await main.screenshot({ path: filesShot });
      shots.push(filesShot);
      await restoreButton.click();
      const restoreFeedback = main.getByText('已恢复 plan.md 的改前版本。');
      await restoreFeedback.waitFor({ state: 'visible', timeout: 8000 });
      assert.equal(await readFile(stageBGrantFile, 'utf8'), stageBGrantOriginal);
      await restoreFeedback.scrollIntoViewIfNeeded();
      await main.waitForTimeout(120);
      const restoredShot = join(opts.outDir, `workbench-artifact-restored-${theme}.png`);
      await main.screenshot({ path: restoredShot });
      shots.push(restoredShot);
      await main.getByRole('button', { name: '预览截图' }).click();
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
      await main.evaluate(taskId => window.wick.renameTask({ taskId, title: '实时运行任务' }), activeTask.task.id);
      await main.locator('.task-sidebar button', { hasText: '实时运行任务' }).first().click();
      await main.getByText('正在执行 · 正在整理实时步骤').waitFor({ state: 'visible', timeout: 8000 });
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
      const finishedStore = new Store(join(dataDir, TASK_DATABASE));
      for (const run of finishedStore.agents.runningRuns()) {
        finishedStore.agents.finishTurn(run.agentId, run.id, 'interrupted', null, '烟测结束');
      }
      finishedStore.close();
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
      assert.equal(await main.getByRole('button', { name: '发送' }).evaluate(element => element.classList.contains('bg-[var(--bg-elevated)]')), true);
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
      const voiceLayout = await companion.evaluate(() => {
        const rectOf = selector => {
          const element = document.querySelector(selector);
          if (!element || element.hidden || getComputedStyle(element).visibility === 'hidden') return null;
          const rect = element.getBoundingClientRect();
          return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
        };
        return {
          width: window.innerWidth,
          height: window.innerHeight,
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
      if (voiceLayout.notch) {
        assert.ok(inside(voiceLayout.notch), `刘海安全区必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
      }
      assert.ok(inside(voiceLayout.stop), `「停止并识别」按钮必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
      assert.ok(inside(voiceLayout.cancel), `「取消语音」按钮必须完整位于视口内: ${JSON.stringify(voiceLayout)}`);
      await saveIslandShot('companion-voice-listening');
      await companion.evaluate(() => window.wick.cancelVoiceCapture());
      await waitForSurface(surfaceBeforeVoice);
      assert.equal(await companion.locator('[data-surface="voice_listening"]').count(), 0, '取消语音后必须退出聆听态');
    }

    if (opts.preset === 'settings' || opts.preset === 'all') {
      await main.getByTestId('nav-settings').click();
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
        }
        if (slug === 'settings-commands') {
          for (const group of ['受控命令', '技能', 'MCP Server']) {
            await main.getByRole('heading', { name: group, exact: true }).waitFor({ state: 'visible', timeout: 5000 });
          }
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
  for (const [name, page] of [['main', main], ['companion', companion]]) {
    if (!page) continue;
    await page.screenshot({ path: join(opts.outDir, `${prefix}-${name}.png`) }).catch(() => {});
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
