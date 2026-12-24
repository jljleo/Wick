import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';

export function canonicalPath(target) {
  if (!target) return target;
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

export function parseProcessTable(text) {
  return String(text).split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : [];
  });
}

export function descendantProcesses(rows, rootPid) {
  const descendants = [];
  const visited = new Set([rootPid]);
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    for (const row of rows) {
      if (row.ppid !== parent || visited.has(row.pid)) continue;
      visited.add(row.pid);
      descendants.push(row);
      queue.push(row.pid);
    }
  }
  return descendants;
}

const USER_DATA_DIR_RE = /--user-data-dir=(.*?)(?=\s+-[a-zA-Z-]|\s+--[a-zA-Z0-9-]|$)/g;
const USER_DATA_DIR_SINGLE_RE = /--user-data-dir=(.*?)(?=\s+-[a-zA-Z-]|\s+--[a-zA-Z0-9-]|$)/;

export function checkProcessProfile({ rows, rootPid, appBundle, userData, forbiddenProfiles = [] }) {
  const canonicalBundle = canonicalPath(appBundle);
  const canonicalUserData = canonicalPath(userData);
  const canonicalForbidden = forbiddenProfiles.map(item => canonicalPath(item));
  const descendants = descendantProcesses(rows, rootPid);
  const root = rows.find(row => row.pid === rootPid);
  const matchesBundle = command =>
    command.includes(`${appBundle}/Contents/`) || command.includes(`${canonicalBundle}/Contents/`);
  const appProcesses = [root, ...descendants].filter(row => row && matchesBundle(row.command));
  const userDataDirs = [
    ...new Set(
      appProcesses.flatMap(row =>
        [...row.command.matchAll(USER_DATA_DIR_RE)].map(value => value[1].trim()),
      ),
    ),
  ];
  const violations = [];
  if (!appProcesses.length) violations.push('没有找到属于目标 Wick.app 的子进程。');
  let checkedHelpers = 0;
  for (const row of appProcesses) {
    if (!/--type=(?:gpu-process|utility|renderer)\b/.test(row.command)) continue;
    checkedHelpers += 1;
    const match = USER_DATA_DIR_SINGLE_RE.exec(row.command);
    const actualDir = match ? match[1].trim() : null;
    if (!actualDir) violations.push(`Electron 子进程 ${row.pid} 缺少 --user-data-dir，无法证明使用隔离 profile。`);
    else if (actualDir !== userData && canonicalPath(actualDir) !== canonicalUserData) {
      violations.push(`Electron 子进程 ${row.pid} 未使用隔离 profile: ${actualDir}`);
    }
  }
  if (appProcesses.length > 0 && checkedHelpers === 0) {
    violations.push('未发现任何 Electron 子进程（renderer/gpu-process/utility），无法证明隔离 profile 已生效。');
  }
  for (let i = 0; i < forbiddenProfiles.length; i += 1) {
    const raw = forbiddenProfiles[i];
    const canon = canonicalForbidden[i];
    if (appProcesses.some(row => row.command.includes(raw) || row.command.includes(canon))) {
      violations.push(`发现 host profile 路径 ${raw}，隔离环境不能回退到日常 Wick profile。`);
    }
  }
  return { ok: violations.length === 0, rootPid, appBundle, userData, userDataDirs, processCount: appProcesses.length, violations };
}

export function inspectRunningProfile({ rows = undefined, rootPid, appBundle, userData, forbiddenProfiles = [] }) {
  const table = rows ?? parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }));
  return checkProcessProfile({ rows: table, rootPid, appBundle, userData, forbiddenProfiles });
}
