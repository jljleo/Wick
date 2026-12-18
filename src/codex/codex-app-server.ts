import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import type { CodexConnection } from './codex-port.ts';

export function connectAppServer(env: NodeJS.ProcessEnv, onEvent: (event: unknown) => void, onDisconnect: () => void, timeoutMs = 30000): CodexConnection {
  const child = spawn('codex', ['app-server', '-c', 'thread_unload_delay_secs=0'], {
    cwd: homedir(), env, stdio: ['pipe','pipe','ignore'], windowsHide: true,
  });
  const pending = new Map<number, (value: unknown, error?: Error) => void>();
  let sequence = 0;
  let stopped = false;
  const exited = new Promise<void>(resolve => child.once('close', () => resolve()));
  function disconnect() {
    if (stopped) return;
    stopped = true;
    for (const settle of pending.values()) settle(null, new Error('Codex 连接中断'));
    onDisconnect();
    child.kill();
  }
  child.once('error', disconnect);
  child.once('close', disconnect);
  child.stdin.on('error', disconnect);
  const lines = createInterface({ input: child.stdout });
  lines.on('error', disconnect);
  lines.on('line', line => {
    if (stopped) return;
    let message;
    try { message = JSON.parse(line); } catch { return; }
    if (typeof message?.method === 'string') onEvent(message);
    else if (typeof message?.id === 'number') {
      const error = message.error;
      pending.get(message.id)?.(message.result, error
        ? Object.assign(new Error(String(error.message)), { code: error.code }) : undefined);
    }
  });

  function send(message: unknown) {
    if (stopped) throw new Error('Codex 连接已关闭');
    child.stdin.write(JSON.stringify(message)+'\n');
  }
  function call(method: string, params: unknown) {
    return new Promise<unknown>((resolve, reject) => {
      const id = ++sequence;
      const timer = setTimeout(() => pending.get(id)?.(null, new Error('Codex 回执超时')), timeoutMs);
      pending.set(id, (value, error) => {
        pending.delete(id);
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      });
      try { send({ id, method, params }); }
      catch (error) { pending.get(id)?.(null, error as Error); }
    });
  }
  const ready = call('initialize', { clientInfo: { name: 'wick', title: 'Wick', version: '1.0.0' } })
    .then(() => send({ method: 'initialized' }));
  return {
    async request(method, params) { await ready; return call(method, params); },
    startSession(cwd) { return this.request('thread/start', { cwd }); },
    sendTurn(params) { return this.request(params.expectedTurnId ? 'turn/steer' : 'turn/start', params); },
    respondApproval(id, result) { send({ id, result }); },
    async close() {
      disconnect();
      const timer = setTimeout(() => child.kill('SIGKILL'), 2000);
      await exited;
      clearTimeout(timer);
    },
  };
}
