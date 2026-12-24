import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { homedir } from 'node:os';
import type { CodexConnection } from './codex-port.ts';

export function connectAppServer(env: NodeJS.ProcessEnv, onEvent: (event: unknown) => void, onDisconnect: () => void, timeoutMs = 30000): CodexConnection {
  const entry = import.meta.url.endsWith('.ts') ? 'codex-relay.ts' : 'codex-relay.mjs';
  const child = spawn(process.execPath, [fileURLToPath(new URL(entry, import.meta.url))], {
    cwd: homedir(), env: { ...env, ELECTRON_RUN_AS_NODE: '1' }, detached: true, stdio: ['pipe','pipe','ignore'], windowsHide: true,
  });
  const pending = new Map<number, (value: unknown, error?: Error) => void>();
  let sequence = 0;
  let stopped = false;
  child.unref();
  function disconnect() {
    if (stopped) return;
    stopped = true;
    for (const settle of pending.values()) settle(null, new Error('Codex 连接中断'));
    child.stdin.end();
    child.stdout.destroy();
    onDisconnect();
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
  // Prevent unhandledRejection when close()/disconnect() runs before any caller awaits ready.
  ready.catch(() => {});
  let starting = Promise.resolve();
  return {
    async request(method, params) { await ready; return call(method, params); },
    startSession(cwd) {
      // Concurrent thread/start calls can overwrite each other's native trust updates.
      const next = starting.then(() => this.request('thread/start', cwd === undefined ? {} : { cwd }));
      starting = next.then(() => {}, () => {});
      return next;
    },
    sendTurn(params) { return this.request(params.expectedTurnId ? 'turn/steer' : 'turn/start', params); },
    rejectRequest(id) { send({ id, error: { code: -32601, message: 'Unsupported Codex server request' } }); },
    respondApproval(id, result) { send({ id, result }); },
    async close() { disconnect(); },
  };
}
