import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../src/core/process.ts', import.meta.url), 'utf8');
const helper = source.replace(/^(?:import .*\n)+\s*const exec = promisify\(execFile\);\s*/, '')
  .replace('function isProcessMissing(error: unknown): boolean', 'function isProcessMissing(error)')
  .replace('let command: string;', 'let command;')
  .replace('export async function recoverAgentProcess(pid: number, marker: string): Promise<boolean>', 'async function recoverAgentProcess(pid, marker)');
const marker = 'controlled-agent-marker';

type Signal = number | NodeJS.Signals | undefined;
type Outcome = 'ok' | 'ESRCH' | 'EPERM' | 'UNKNOWN';

async function recover(outcomes: Outcome[], command = `node pi-session-worker.mjs --wick-agent ${marker}`) {
  let call = 0;
  const context = vm.createContext({
    process: {
      kill(pid: number, signal?: Signal) {
        assert.equal(pid, 987654321, '只操作受控的虚拟 PID');
        const expectedSignals = outcomes[0] === 'ESRCH' ? [0, 0] : [0, 'SIGTERM', 0, 'SIGKILL', 0];
        assert.equal(signal, expectedSignals[call], '系统调用阶段');
        const outcome = outcomes[call++];
        if (outcome !== 'ok') throw Object.assign(new Error(outcome), { code: outcome === 'UNKNOWN' ? 'EIO' : outcome });
        return true;
      },
    },
    exec: async () => ({ stdout: command }),
    setTimeout(callback: () => void) { callback(); return 0; },
  });
  vm.runInContext(`${helper}\nglobalThis.recoverAgentProcess = recoverAgentProcess;`, context);
  const result = await (context as { recoverAgentProcess(pid: number, marker: string): Promise<boolean> }).recoverAgentProcess(987654321, marker);
  return { result, calls: call };
}

test('恢复识别旧版与双 Worker 的真实启动参数，但不操作无关进程', async () => {
  const cases = [
    { name: '旧版常驻 Worker', command: `node pi-worker.mjs --wick-agent ${marker}`, outcomes: ['ok', 'ESRCH'] as Outcome[], expected: true },
    { name: '新版会话 Worker', command: `node pi-session-worker.mjs --wick-agent ${marker}`, outcomes: ['ok', 'ESRCH'] as Outcome[], expected: true },
    { name: '新版控制 Worker', command: `node pi-control-worker.mjs --wick-agent ${marker}`, outcomes: ['ok', 'ESRCH'] as Outcome[], expected: true },
    { name: '同名参数但无关入口', command: `node unrelated-worker.mjs --wick-agent ${marker}`, outcomes: ['ok'] as Outcome[], expected: false },
    { name: '旧入口但身份 marker 不符', command: 'node pi-worker.mjs --wick-agent another-marker', outcomes: ['ok'] as Outcome[], expected: false },
    { name: 'PID 已被系统回收给无关进程', command: 'node /usr/local/bin/vim notes.md', outcomes: ['ok'] as Outcome[], expected: true },
    { name: 'Electron Helper 无参数回显时不得误判已死', command: '/Applications/Wick.app/Contents/Frameworks/Electron Helper.app/Contents/MacOS/Electron Helper --type=utility', outcomes: ['ok'] as Outcome[], expected: false },
    { name: 'Electron Helper 携带 --wick-agent 与身份 marker 时可安全回收', command: `Electron Helper --type=utility --wick-agent ${marker}`, outcomes: ['ok', 'ESRCH'] as Outcome[], expected: true },
    { name: '跨版本升级残留的旧 Electron Helper 携带历史前缀与身份 marker 时仍可安全回收', command: `Electron Helper --type=utility --${'goallead'}-agent ${marker}`, outcomes: ['ok', 'ESRCH'] as Outcome[], expected: true },
  ];
  for (const scenario of cases) {
    const actual = await recover(scenario.outcomes, scenario.command);
    assert.equal(actual.result, scenario.expected, scenario.name);
    assert.equal(actual.calls, scenario.outcomes.length, scenario.name);
  }
});

test('S02-7：ps 命令失败时复查 ESRCH 以免进程刚退出导致永久锁定', async () => {
  const mk = (killOutcomes: Outcome[]) => {
    let call = 0;
    const context = vm.createContext({
      process: {
        kill(_pid: number, signal?: Signal) {
          assert.equal(signal, 0);
          const outcome = killOutcomes[call++];
          if (outcome !== 'ok') throw Object.assign(new Error(outcome), { code: outcome });
          return true;
        },
      },
      exec: async () => { throw new Error('ps failed'); },
      setTimeout(callback: () => void) { callback(); return 0; },
    });
    vm.runInContext(`${helper}\nglobalThis.recoverAgentProcess = recoverAgentProcess;`, context);
    return (context as { recoverAgentProcess(pid: number, marker: string): Promise<boolean> }).recoverAgentProcess(987654321, marker);
  };
  assert.equal(await mk(['ok', 'ESRCH']), true);
  assert.equal(await mk(['ok', 'ok']), false);
});

test('BUG-0058：只有 ESRCH 能确认恢复进程结束', async () => {
  const cases: { name: string; outcomes: Outcome[]; expected: boolean }[] = [
    { name: '初始探测 EPERM', outcomes: ['EPERM'], expected: false },
    { name: '初始探测未知错误', outcomes: ['UNKNOWN'], expected: false },
    { name: 'SIGTERM EPERM', outcomes: ['ok', 'EPERM'], expected: false },
    { name: 'SIGTERM 未知错误', outcomes: ['ok', 'UNKNOWN'], expected: false },
    { name: 'SIGTERM 返回 ESRCH', outcomes: ['ok', 'ESRCH'], expected: true },
    { name: 'SIGTERM 后探测 EPERM', outcomes: ['ok', 'ok', 'EPERM'], expected: false },
    { name: 'SIGTERM 后探测未知错误', outcomes: ['ok', 'ok', 'UNKNOWN'], expected: false },
    { name: 'SIGKILL EPERM', outcomes: ['ok', 'ok', 'ok', 'EPERM'], expected: false },
    { name: 'SIGKILL 未知错误', outcomes: ['ok', 'ok', 'ok', 'UNKNOWN'], expected: false },
    { name: '最终探测 EPERM', outcomes: ['ok', 'ok', 'ok', 'ok', 'EPERM'], expected: false },
    { name: '最终探测未知错误', outcomes: ['ok', 'ok', 'ok', 'ok', 'UNKNOWN'], expected: false },
    { name: '进程仍可探测', outcomes: ['ok', 'ok', 'ok', 'ok', 'ok'], expected: false },
    { name: '初始探测 ESRCH 且二次确认仍不存在', outcomes: ['ESRCH', 'ESRCH'], expected: true },
    { name: '初始探测 ESRCH 但二次确认存活', outcomes: ['ESRCH', 'ok'], expected: false },
    { name: 'SIGTERM 后探测 ESRCH', outcomes: ['ok', 'ok', 'ESRCH'], expected: true },
    { name: 'SIGKILL 返回 ESRCH', outcomes: ['ok', 'ok', 'ok', 'ESRCH'], expected: true },
    { name: '最终探测 ESRCH', outcomes: ['ok', 'ok', 'ok', 'ok', 'ESRCH'], expected: true },
  ];

  for (const scenario of cases) {
    const actual = await recover(scenario.outcomes);
    assert.equal(actual.result, scenario.expected, scenario.name);
    assert.equal(actual.calls, scenario.outcomes.length, `${scenario.name}: 调用数`);
  }
});
