import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { Store } from '../src/storage/store.ts';
import {
  formatLastRunDiagnostics, inspectExternalAgents, inspectLastRun, inspectPiAuth,
} from '../scripts/profile-diagnostics.mjs';

const model = { provider: 'openai', model: 'gpt-5', thinkingLevel: 'medium' };

async function seedTaskProfile(profile, { externalAt = new Date(Date.now() + 60_000).toISOString() } = {}) {
  const store = new Store(join(profile, 'data', 'tasks.sqlite'));
  try {
    const home = store.workspace.createTask({ title: 'Home', model, home: true });
    const background = store.workspace.createTask({ title: '修复导出', model });
    const run = store.agents.startTurn(background.session.id, '修复导出', null);
    const approval = (approvalId, phase) => ({
      kind: 'status', text: '审批', exitCode: null,
      approval: {
        approvalId, phase, capability: 'command', actionSummary: '运行 npm test',
        targetApp: 'Wick', riskReason: '执行命令',
      },
    });
    store.agents.event(background.session.id, run.id, approval('approval-1', 'requested'));
    store.agents.event(background.session.id, run.id, approval('approval-1', 'approved'));
    store.agents.event(background.session.id, run.id, approval('approval-2', 'requested'));
    store.agents.event(background.session.id, run.id, approval('approval-2', 'rejected'));
    store.agents.finishTurn(background.session.id, run.id, 'succeeded', '已完成修复', null);

    const dispatchId = randomUUID();
    store.agents.event(home.session.id, null, {
      kind: 'change', text: '创建后台任务', exitCode: null,
      taskDispatch: { dispatchId, kind: 'spawned', taskIds: [background.task.id], sourceText: '修复导出' },
    });
    store.agents.event(home.session.id, null, {
      kind: 'status', text: '已交办', exitCode: null,
      dispatchReceipt: {
        dispatchId, taskId: background.task.id, sessionId: background.session.id, runId: run.id, outcome: 'accepted',
      },
    });

    const externalSessionId = randomUUID();
    store.externalSessions.register(externalSessionId, 'thread-1', '/projects/shop', '修复登录');
    const externalDispatchId = randomUUID();
    store.externalSessions.record({
      dispatchId: externalDispatchId, externalSessionId, homeRunId: randomUUID(), kind: 'initial',
      userRawText: '修复登录', deliveryMode: 'started', receiptState: 'running', externalTurnId: null,
      createdAt: externalAt,
    });
    store.externalSessions.receipt(externalDispatchId, 'running', 'started', 'turn-1');
    store.externalSessions.finish('thread-1', 'turn-1', 'completed');
    return { backgroundTaskId: background.task.id };
  } finally {
    store.close();
  }
}

test('只读预检汇报 external-agents 启用状态与凭据过期且不泄露密钥', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-profile-diagnostics-'));
  const profile = join(root, 'profile');
  const now = Date.parse('2026-12-21T12:00:00.000Z');
  try {
    await mkdir(join(profile, 'data', 'pi'), { recursive: true });
    await writeFile(join(profile, 'data', 'external-agents.json'), JSON.stringify({
      codex: { enabled: false, consentAcceptedAt: null },
      developerToolOrder: ['wick', 'codex'],
      confirmedProjectPaths: [],
    }));
    const secrets = ['sk-secret-auth-key', 'oauth-access-secret', 'oauth-refresh-secret', 'jwt-payload-secret'];
    const jwt = [
      Buffer.from(JSON.stringify({ alg: 'RS256' })).toString('base64url'),
      Buffer.from(JSON.stringify({ sub: 'user', exp: Math.floor((now - 120_000) / 1000) })).toString('base64url'),
      'signature-secret',
    ].join('.');
    await writeFile(join(profile, 'data', 'pi', 'auth.json'), JSON.stringify({
      openai: {
        type: 'oauth', access: 'oauth-access-secret', refresh: 'oauth-refresh-secret',
        expires: now - 60_000,
      },
      'kimi-coding': { type: 'api_key', key: 'sk-secret-auth-key' },
      anthropic: { type: 'oauth', access: jwt },
    }));
    const externalAgents = await inspectExternalAgents(profile);
    assert.equal(externalAgents.present, true);
    assert.equal(externalAgents.codexEnabled, false);
    assert.deepEqual(externalAgents.developerToolOrder, ['wick', 'codex']);
    assert.match(externalAgents.warnings.join('\n'), /Codex 未开启/);

    const piAuth = await inspectPiAuth(profile, { now });
    const byProvider = Object.fromEntries(piAuth.providers.map(item => [item.provider, item]));
    assert.equal(byProvider.openai.hasAccess, true);
    assert.equal(byProvider.openai.hasRefresh, true);
    assert.equal(byProvider.openai.expired, true);
    assert.equal(byProvider.openai.expiresAt, new Date(now - 60_000).toISOString());
    assert.equal(byProvider['kimi-coding'].hasApiKey, true);
    assert.equal(byProvider['kimi-coding'].expired, null);
    assert.equal(byProvider.anthropic.expired, true);
    assert.ok(piAuth.warnings.some(message => message.includes('openai') && message.includes('过期')));
    assert.ok(piAuth.warnings.some(message => message.includes('anthropic') && message.includes('过期')));
    const serialized = JSON.stringify({ externalAgents, piAuth });
    for (const secret of secrets) assert.equal(serialized.includes(secret), false, `输出不得包含 ${secret}`);
    assert.equal(serialized.includes(jwt), false, '输出不得包含原始 JWT');

    await writeFile(join(profile, 'data', 'external-agents.json'), JSON.stringify({
      codex: { enabled: true, consentAcceptedAt: new Date(now).toISOString() },
      developerToolOrder: ['codex', 'wick'],
      confirmedProjectPaths: [],
    }));
    const enabled = await inspectExternalAgents(profile);
    assert.equal(enabled.codexEnabled, true);
    assert.deepEqual(enabled.warnings, []);
    assert.deepEqual(enabled.developerToolOrder, ['codex', 'wick']);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('--last-run 只读汇总最近交办、外部会话与内置后台任务', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-last-run-'));
  const profile = join(root, 'profile');
  try {
    await mkdir(join(profile, 'data'), { recursive: true });
    const seeded = await seedTaskProfile(profile);
    const dbPath = join(profile, 'data', 'tasks.sqlite');
    const before = await readFile(dbPath);
    const report = await inspectLastRun(profile);
    assert.deepEqual(await readFile(dbPath), before, '只读诊断不得修改任务库');
    assert.equal(report.ok, true);
    assert.equal(report.homeDispatch.executor, 'Codex');
    assert.equal(report.homeDispatch.receiptState, 'completed');
    assert.equal(report.externalSession.lastKnownStatus, 'completed');
    assert.equal(report.externalSession.latestReceiptState, 'completed');
    assert.equal(report.backgroundTask.taskId, seeded.backgroundTaskId);
    assert.equal(report.backgroundTask.status, 'succeeded');
    assert.equal(report.backgroundTask.approvals, 2);
    const formatted = formatLastRunDiagnostics(report);
    assert.match(formatted, /执行者=Codex/);
    assert.match(formatted, /最终状态=succeeded/);
    assert.match(formatted, /审批次数=2/);

    const cliOut = execFileSync(process.execPath, [
      join(process.cwd(), 'scripts/acceptance-preflight.mjs'), '--profile', profile, '--last-run',
    ], { encoding: 'utf8' });
    assert.match(cliOut, /最近一次 Home 交办：执行者=Codex/);
    assert.match(cliOut, /最近一次内置后台任务：修复导出 · 最终状态=succeeded · 审批次数=2/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('最近 Wick 内置交办更新时 --last-run 报告 wick 且缺失任务库优雅提示', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-last-run-wick-'));
  const profile = join(root, 'profile');
  try {
    await mkdir(join(profile, 'data'), { recursive: true });
    await seedTaskProfile(profile, { externalAt: new Date(Date.now() - 60_000).toISOString() });
    const report = await inspectLastRun(profile);
    assert.equal(report.homeDispatch.executor, 'wick');
    assert.equal(report.homeDispatch.kind, 'spawned');
    assert.equal(report.homeDispatch.outcome, 'accepted');
    assert.match(formatLastRunDiagnostics(report), /执行者=wick/);

    const missingProfile = join(root, 'missing');
    await mkdir(join(missingProfile, 'data'), { recursive: true });
    const missing = await inspectLastRun(missingProfile);
    assert.equal(missing.ok, true);
    assert.equal(missing.present, false);
    assert.equal(missing.empty, true);
    assert.match(formatLastRunDiagnostics(missing), /任务库不存在.*暂无运行记录/);
    const cliOut = execFileSync(process.execPath, [
      join(process.cwd(), 'scripts/acceptance-preflight.mjs'), '--profile', missingProfile, '--last-run',
    ], { encoding: 'utf8' });
    assert.match(cliOut, /任务库不存在.*暂无运行记录/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('acceptance-preflight 保持通过/违规分级但对未开启 Codex 与过期凭据给出 warnings', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-preflight-warnings-'));
  const profile = join(root, 'profile');
  try {
    await mkdir(join(profile, 'data', 'pi'), { recursive: true });
    await writeFile(join(profile, 'data', 'external-agents.json'), JSON.stringify({
      codex: { enabled: false, consentAcceptedAt: null },
      developerToolOrder: ['wick', 'codex'],
      confirmedProjectPaths: [],
    }));
    await writeFile(join(profile, 'data', 'pi', 'auth.json'), JSON.stringify({
      openai: { type: 'oauth', access: 'top-secret-access', refresh: 'top-secret-refresh', expires: 1 },
    }));
    let stdout = '';
    let exitCode = 0;
    try {
      stdout = execFileSync(process.execPath, [
        join(process.cwd(), 'scripts/acceptance-preflight.mjs'), '--profile', profile,
      ], { encoding: 'utf8' });
    } catch (error) {
      exitCode = error.status ?? 1;
      stdout = error.stdout?.toString?.() ?? '';
    }
    assert.notEqual(exitCode, 0, '未运行 Wick.app 仍应 fail-closed');
    const report = JSON.parse(stdout);
    assert.equal(report.ok, false);
    assert.equal(report.externalAgents.codexEnabled, false);
    assert.equal(report.piAuth.providers[0].expired, true);
    assert.ok(report.warnings.some(message => message.includes('Codex 未开启')));
    assert.ok(report.warnings.some(message => message.includes('过期')));
    assert.equal(stdout.includes('top-secret-access'), false);
    assert.equal(stdout.includes('top-secret-refresh'), false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
