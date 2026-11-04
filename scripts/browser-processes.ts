export type ProcessRow = { pid: number; parent: number; command: string };

// 更新器与崩溃报告器由浏览器共享、可脱离父进程长期存活，不属于单次会话。
const shared = /EdgeUpdater|GoogleUpdater|crashpad_handler/i;

export function sessionProcessIds(processes: ProcessRow[], internal: string, daemon: number) {
  const external = (item: ProcessRow) => shared.test(item.command) && !item.command.includes(internal);
  const owned = new Set([daemon, ...processes
    .filter(item => item.command.includes(internal))
    .map(item => item.pid)]);
  let previous = 0;
  while (previous !== owned.size) {
    previous = owned.size;
    for (const item of processes) if (owned.has(item.parent) && !external(item)) owned.add(item.pid);
  }
  return [...owned];
}
