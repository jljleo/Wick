import { utilityProcess } from 'electron';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { lstatSync, mkdirSync, realpathSync } from 'node:fs';
import {
  fromHome, type ToolReply, type HomeAction, type HomeEvents, type Prepare, type Prepared, type ToHome,
} from '../core/home-protocol.ts';

export function homeProcess(profile: string, events: HomeEvents) {
  const home = join(profile, 'home');
  mkdirSync(home, { recursive: true, mode: 0o700 });
  if (!lstatSync(home).isDirectory()) throw new Error('storage');
  const cwd = realpathSync(home);
  const child = utilityProcess.fork(join(import.meta.dirname, 'home.mjs'), [], {
    cwd, serviceName: 'Wick Home', stdio: 'ignore',
    env: { HOME: cwd, PI_CODING_AGENT_DIR: join(cwd, 'agent'), PATH: '/usr/bin:/bin', LANG: 'zh_CN.UTF-8' },
  });
  const inflight = new Map<string, AbortController>();
  let preparing: { ticket: string; resolve: (value: Prepared) => void; reject: (error: Error) => void } | undefined;
  let closing = false;
  let dead = false;
  const exited = Promise.withResolvers<void>();

  function post(message: ToHome) {
    if (dead) throw new Error('interrupted');
    child.postMessage(message);
  }

  function abortAll() {
    for (const controller of inflight.values()) controller.abort();
    inflight.clear();
  }

  async function respond(id: string, handle: (signal: AbortSignal) => Promise<ToHome>) {
    if (inflight.has(id)) return;
    const controller = new AbortController();
    inflight.set(id, controller);
    try {
      const message = await handle(controller.signal);
      if (!dead && !closing && !controller.signal.aborted) post(message);
    } finally { inflight.delete(id); }
  }

  child.once('exit', () => {
    dead = true;
    abortAll();
    preparing?.reject(new Error('interrupted'));
    exited.resolve();
    if (!closing) events.lost();
  });
  child.on('message', (raw: unknown) => {
    if (dead || closing) return;
    const parsed = fromHome.safeParse(raw);
    if (!parsed.success) { child.kill(); return; }
    const event = parsed.data;
    switch (event.type) {
      case 'ready':
        if (preparing?.ticket === event.ticket) {
          if (event.state) preparing.resolve(event.state);
          else preparing.reject(new Error('recovery'));
        }
        break;
      case 'cancel': inflight.get(event.requestId)?.abort(); break;
      case 'tool':
        void respond(event.callId, async signal => {
          let reply: ToolReply;
          try { reply = { ok: true, result: await events.tool(event, signal) }; }
          catch (error) {
            reply = { ok: false, error: error instanceof Error && error.message === 'cancelled' ? 'cancelled' : 'stale' };
          }
          return { type: 'tool_result', callId: event.callId, reply };
        });
        break;
      case 'ask':
        void respond(event.request.requestId, async signal => {
          const result = await events.call(event.request, signal).catch(() => ({ ok: false, error: 'model' } as const));
          return { type: 'reply', requestId: event.request.requestId, result };
        });
        break;
      default: events.event(event);
    }
  });

  return {
    pid: () => child.pid,
    send(action: HomeAction) { post(action); },
    async prepare(state: Prepare) {
      if (preparing || closing) throw new Error('busy');
      const ticket = randomUUID();
      const gate = Promise.withResolvers<Prepared>();
      preparing = { ticket, resolve: gate.resolve, reject: gate.reject };
      const timer = setTimeout(() => { child.kill(); gate.reject(new Error('interrupted')); }, 15_000);
      try {
        post({ type: 'prepare', ticket, state });
        return await gate.promise;
      } finally {
        clearTimeout(timer);
        preparing = undefined;
      }
    },
    async close() {
      if (dead || closing) return exited.promise;
      closing = true;
      abortAll();
      post({ type: 'close' });
      const force = setTimeout(() => child.kill(), 2500);
      try { await exited.promise; }
      finally { clearTimeout(force); }
    },
  };
}
