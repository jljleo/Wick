import { execFileSync } from 'node:child_process';

export function parseProcessTable(text) {
  return String(text).split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), command: match[3] }] : [];
  });
}

export function descendantProcesses(rows, rootPid) {
  const descendants = [];
  const queue = [rootPid];
  while (queue.length) {
    const parent = queue.shift();
    for (const row of rows) {
      if (row.ppid !== parent) continue;
      descendants.push(row);
      queue.push(row.pid);
    }
  }
  return descendants;
}

export function checkProcessProfile({ rows, rootPid, appBundle, userData, forbiddenProfiles = [] }) {
  const descendants = descendantProcesses(rows, rootPid);
  const root = rows.find(row => row.pid === rootPid);
  const appProcesses = [root, ...descendants].filter(row => row?.command.includes(`${appBundle}/Contents/`));
  const userDataDirs = [...new Set(appProcesses.flatMap(row => [...row.command.matchAll(/--user-data-dir=(.*?)(?=\s+--[a-z-]|$)/g)].map(value => value[1])))];
  const violations = [];
  if (!appProcesses.length) violations.push('没有找到属于目标 Wick.app 的子进程。');
  for (const row of appProcesses) {
    if (!/--type=(?:gpu-process|utility|renderer)\b/.test(row.command)) continue;
    const match = /--user-data-dir=(.*?)(?=\s+--[a-z-]|$)/.exec(row.command);
    if (!match) violations.push(`Electron 子进程 ${row.pid} 缺少 --user-data-dir，无法证明使用隔离 profile。`);
    else if (match[1] !== userData) violations.push(`Electron 子进程 ${row.pid} 未使用隔离 profile: ${match[1]}`);
  }
  for (const forbidden of forbiddenProfiles) {
    if (appProcesses.some(row => row.command.includes(forbidden))) violations.push(`发现 host profile 路径 ${forbidden}，隔离环境不能回退到日常 Wick profile。`);
  }
  return { ok: violations.length === 0, rootPid, appBundle, userData, userDataDirs, processCount: appProcesses.length, violations };
}

export function inspectRunningProfile({ rootPid, appBundle, userData, forbiddenProfiles = [] }) {
  const rows = parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' }));
  return checkProcessProfile({ rows, rootPid, appBundle, userData, forbiddenProfiles });
}
