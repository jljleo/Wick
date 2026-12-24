#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { canonicalPath, inspectRunningProfile, parseProcessTable } from './profile-preflight.mjs';
import { inspectAcceptanceProfile, probeAcceptancePermissions } from './m1-acceptance-state.mjs';
import {
  formatLastRunDiagnostics, inspectExternalAgents, inspectLastRun, inspectPiAuth,
} from './profile-diagnostics.mjs';

function option(name) {
  for (let i = 2; i < process.argv.length; i += 1) {
    const arg = process.argv[i];
    if (arg === name) {
      const next = process.argv[i + 1];
      return next && !next.startsWith('--') ? next : undefined;
    }
    if (arg.startsWith(`${name}=`)) return arg.slice(name.length + 1) || undefined;
  }
  return undefined;
}

async function main() {
  const rawProfile = option('--profile') ?? process.env.WICK_USER_DATA_DIR ?? '';
  const profile = rawProfile ? canonicalPath(rawProfile) : '';
  if (process.argv.includes('--last-run')) {
    if (!rawProfile || !isAbsolute(rawProfile)) {
      process.stdout.write('必须提供绝对的 --profile 或 WICK_USER_DATA_DIR 才能运行 --last-run 只读诊断。\n');
      process.exitCode = 1;
      return;
    }
    const history = await inspectLastRun(profile);
    process.stdout.write(`${formatLastRunDiagnostics(history)}\n`);
    return;
  }
  const rows = parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }));
  const explicitApp = option('--app');
  const explicitPidRaw = option('--pid');
  const explicitPid = explicitPidRaw !== undefined ? Number(explicitPidRaw) : undefined;
  const explicitPidInvalid = explicitPidRaw !== undefined && (!Number.isInteger(explicitPid) || explicitPid <= 0);
  const checkAcceptanceState = process.argv.includes('--check-acceptance-state');
  const resolvedExplicitApp = explicitApp ? canonicalPath(explicitApp) : undefined;
  const appRow = explicitPidRaw !== undefined
    ? (explicitPidInvalid ? undefined : rows.find(row => row.pid === explicitPid))
    : resolvedExplicitApp
      ? rows.find(row => {
        const appName = resolvedExplicitApp.split('/').pop()?.replace(/\.app$/, '') ?? 'Wick';
        const expected = `${resolvedExplicitApp}/Contents/MacOS/${appName}`;
        const rawExpected = `${resolve(explicitApp)}/Contents/MacOS/${appName}`;
        return row.command.startsWith(expected) || row.command.startsWith(rawExpected);
      })
      : rows.find(row => /\/Wick\.app\/Contents\/MacOS\/Wick(?:\s|$)/.test(row.command));
  const appBundle = resolvedExplicitApp
    ?? appRow?.command.match(/^(.*\/[^/\s]+\.app)\/Contents\/MacOS\/[^/\s]+(?:\s|$)/)?.[1];
  const violations = [];
  if (!rawProfile || !isAbsolute(rawProfile)) violations.push('必须提供绝对的 --profile 或 WICK_USER_DATA_DIR。');
  if (!appBundle) violations.push('没有找到运行中的 Wick.app。');
  if (explicitPidInvalid) violations.push(`无效的 --pid: ${explicitPidRaw}（必须是正整数）。`);
  else if (explicitPid !== undefined && !appRow) violations.push(`找不到指定 PID ${explicitPid}。`);
  else if (!appRow) violations.push(`目标应用未在运行: ${appBundle ?? 'Wick.app'}`);
  if (appBundle) {
    const appName = appBundle.split('/').pop()?.replace(/\.app$/, '') ?? 'Wick';
    try { await access(join(appBundle, 'Contents', 'MacOS', appName)); } catch { violations.push(`Wick.app 不存在或不可执行: ${appBundle}`); }
  }
  if (profile) {
    try { await access(join(profile, 'data')); } catch { violations.push(`profile/data 不存在: ${profile}`); }
  }
  const profileReport = appRow && appBundle && profile
    ? inspectRunningProfile({
      rows,
      rootPid: appRow.pid,
      appBundle,
      userData: profile,
      forbiddenProfiles: [join(homedir(), 'Library', 'Application Support', 'Wick')],
    })
    : null;
  if (profileReport && !profileReport.ok) violations.push(...profileReport.violations);
  const acceptanceState = checkAcceptanceState
    ? await inspectAcceptanceProfile({ profile })
    : null;
  if (acceptanceState && !acceptanceState.ok) violations.push(...acceptanceState.violations);
  const expectedSignIdentity = option('--sign-identity') ?? process.env.WICK_MAC_SIGN_IDENTITY;
  const acceptancePermission = checkAcceptanceState && appBundle
    ? await probeAcceptancePermissions({ appBundle, expectedSignIdentity })
    : null;
  if (acceptancePermission && !acceptancePermission.ok) violations.push(...acceptancePermission.violations);
  const externalAgents = profile ? await inspectExternalAgents(profile) : null;
  const piAuth = profile ? await inspectPiAuth(profile) : null;
  const warnings = [...(externalAgents?.warnings ?? []), ...(piAuth?.warnings ?? [])];
  const gitSha = (() => {
    try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return null; }
  })();
  const report = {
    ok: violations.length === 0,
    gitSha,
    profile,
    appBundle: appBundle ?? null,
    running: Boolean(appRow),
    pid: appRow?.pid ?? null,
    profileReport,
    ...(acceptanceState ? { acceptanceState } : {}),
    ...(acceptancePermission ? { acceptancePermission } : {}),
    ...(externalAgents ? { externalAgents } : {}),
    ...(piAuth ? { piAuth } : {}),
    warnings,
    violations,
  };
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok) process.exitCode = 1;
}

await main();
