#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspectRunningProfile, parseProcessTable } from './profile-preflight.mjs';

function option(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

const rows = parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }));
const explicitApp = option('--app');
const explicitPid = Number(option('--pid')) || undefined;
const profile = resolve(option('--profile') ?? process.env.WICK_USER_DATA_DIR ?? '');
const appRow = explicitPid
  ? rows.find(row => row.pid === explicitPid)
  : rows.find(row => /\/Wick\.app\/Contents\/MacOS\/Wick(?:\s|$)/.test(row.command));
const appBundle = explicitApp
  ? resolve(explicitApp)
  : appRow?.command.match(/^(.*\/Wick\.app)\/Contents\/MacOS\/Wick(?:\s|$)/)?.[1];
const violations = [];
if (!profile || profile === resolve('.')) violations.push('必须提供绝对的 --profile 或 WICK_USER_DATA_DIR。');
if (!appBundle) violations.push('没有找到运行中的 Wick.app。');
if (explicitPid && !appRow) violations.push(`找不到指定 PID ${explicitPid}。`);
if (appBundle) {
  const appName = appBundle.split('/').pop()?.replace(/\.app$/, '') ?? 'Wick';
  try { await access(join(appBundle, 'Contents', 'MacOS', appName)); } catch { violations.push(`Wick.app 不存在或不可执行: ${appBundle}`); }
}
try { await access(join(profile, 'data')); } catch { violations.push(`profile/data 不存在: ${profile}`); }
const profileReport = appRow && appBundle
  ? inspectRunningProfile({
    rootPid: appRow.pid,
    appBundle,
    userData: profile,
    forbiddenProfiles: [join(homedir(), 'Library', 'Application Support', 'Wick')],
  })
  : null;
if (profileReport && !profileReport.ok) violations.push(...profileReport.violations);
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
  violations,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (!report.ok) process.exitCode = 1;
