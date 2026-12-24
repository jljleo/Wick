// Codex interrupts active turns on stdin EOF. Keep only its transport alive after Wick exits.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

delete process.env.ELECTRON_RUN_AS_NODE;
const server = spawn('codex', ['app-server', '-c', 'thread_unload_delay_secs=0'], {
  stdio: ['pipe','pipe','ignore'], windowsHide: true,
});
const starting = new Map<number, { threadId: string; completed: Set<string> }>();
const active = new Set<string>();
const requests = new Set<string | number>();
const rawDrainMs = Number(process.env.WICK_CODEX_RELAY_DRAIN_MS);
const drainTimeoutMs = Number.isFinite(rawDrainMs) && rawDrainMs > 0 ? rawDrainMs : 15 * 60 * 1000;
let detached = false;
let closing = false;
let drainTimer: NodeJS.Timeout | undefined;

function closeServer() {
  if (closing) return;
  closing = true;
  if (drainTimer) clearTimeout(drainTimer);
  server.stdin.end();
  setTimeout(() => server.kill('SIGKILL'), 2000).unref();
}

function drain() {
  if (!detached || closing) return;
  for (const id of requests) {
    server.stdin.write(JSON.stringify({ id, error: { code: -32000, message: 'Wick 已断开，未授权' } })+'\n');
  }
  requests.clear();
  if (active.size || starting.size) return;
  closeServer();
}
function detach() {
  if (detached) return;
  detached = true;
  drain();
  if (!closing) drainTimer = setTimeout(closeServer, drainTimeoutMs);
}
const input = createInterface({ input: process.stdin });
input.on('line', line => {
  if (detached) return;
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (!message || typeof message !== 'object' || Array.isArray(message)) return;
  if (message.method === 'turn/start') {
    if (typeof message.id !== 'number' || typeof message.params?.threadId !== 'string') return;
    starting.set(message.id, { threadId: message.params.threadId, completed: new Set() });
  }
  if (!message.method) requests.delete(message.id);
  server.stdin.write(line+'\n');
});
input.once('close', detach);
input.once('error', detach);
process.stdout.on('error', detach);
server.once('error', () => process.exit(1));
server.once('close', () => process.exit());
server.stdin.on('error', () => server.kill());
const output = createInterface({ input: server.stdout });
output.on('error', closeServer);
server.stdout.on('error', closeServer);
output.on('line', line => {
  let message;
  try { message = JSON.parse(line); } catch { return; }
  if (!message || typeof message !== 'object' || Array.isArray(message)) return;
  if (message.method) {
    if (message.id != null) requests.add(message.id);
    const turn = message.params?.turn?.id;
    const key = message.params?.threadId + ':' + turn;
    if (turn && message.method === 'turn/started') active.add(key);
    if (turn && message.method === 'turn/completed') {
      active.delete(key);
      // A completion may precede its start response. Retain it only until that request settles.
      for (const pending of starting.values()) {
        if (pending.threadId === message.params.threadId) pending.completed.add(turn);
      }
    }
    if (message.method === 'serverRequest/resolved') requests.delete(message.params?.requestId);
  } else if (starting.has(message.id)) {
    const turn = message.result?.turn;
    const pending = starting.get(message.id)!;
    if (turn?.id && !pending.completed.has(turn.id) && (!turn.status || turn.status === 'inProgress')) {
      active.add(pending.threadId + ':' + turn.id);
    }
    starting.delete(message.id);
  }
  if (!detached) process.stdout.write(line+'\n');
  drain();
});
