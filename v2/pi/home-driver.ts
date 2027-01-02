import { lstatSync } from 'node:fs';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { generationError } from '../core/home-protocol.ts';
import type { CallTool, CallModel, HomeAction, HomeEvent, Prepare, Prepared } from '../core/home-protocol.ts';
import { startSession, type HomeSession, type UserInput } from './home-session.ts';
import { openTranscript, recoverInputs } from './transcript.ts';

function execution(manager: SessionManager, start: Extract<HomeAction, { type: 'start' }>,
  call: CallModel, report: (value: HomeEvent) => void, tool?: CallTool) {
  const { runId, spec } = start;
  const queue: UserInput[] = [];
  let session: HomeSession | undefined;
  let closed = false;
  let running: Promise<void> | undefined;
  let acceptingSteer = false;
  let steering = Promise.resolve();
  let failureReason: unknown;
  let consumed = 0;

  function steer(s: HomeSession, input: UserInput, marked = false) {
    steering = steering.then(async () => {
      if (closed || failureReason) return;
      if (marked) await s.agent.steer(input.text);
      else await s.steer(input);
    }).catch(error => { failureReason = error; });
  }

  async function pump() {
    session ??= await startSession(manager, runId, spec, call, tool);
    if (closed) return;
    const s = session;
    let marked = false;
    while (!closed && consumed < queue.length) {
      const first = queue[consumed]!;
      acceptingSteer = true;
      const task = marked ? s.agent.prompt(first.text, { expandPromptTemplates: false }) : s.prompt(first);
      for (const input of queue.slice(consumed + 1)) steer(s, input, marked);
      await task;
      await s.agent.waitForIdle();
      let pending;
      do {
        pending = steering;
        await pending;
      } while (pending !== steering);
      acceptingSteer = false;
      if (closed) return;
      if (failureReason) throw failureReason;
      const answer = s.answer();
      if (answer.inputs.length <= consumed || answer.inputs.some((ref, i) => ref.id !== queue[i]?.id)) throw new Error('storage');
      consumed = answer.inputs.length;
      if (consumed === queue.length) {
        report({ type: 'answer', answer });
        return;
      }
      if (s.agent.getSteeringMessages().length !== queue.length - consumed) throw new Error('storage');
      s.agent.clearQueue();
      marked = true;
    }
  }

  function drive() {
    if (closed || running || consumed === queue.length) return;
    running = pump().catch(error => {
      if (closed) return;
      closed = true;
      const code = generationError.safeParse(error instanceof Error ? error.message : '');
      report({ type: 'failure', runId, error: code.success ? code.data : 'model' });
    }).finally(() => {
      running = undefined;
      drive();
    });
  }

  function add(input: UserInput) {
    if (closed || queue.some(q => q.id === input.id)) return;
    queue.push(input);
    if (acceptingSteer && session) steer(session, input);
    else drive();
  }

  add(start.input);
  return {
    runId, add,
    async close() {
      closed = true;
      if (!session) await running;
      await session?.close();
      await Promise.allSettled([running, steering]);
    },
  };
}

export function homeDriver(root: string, call: CallModel, report: (event: HomeEvent) => void, tool?: CallTool) {
  let manager: SessionManager | undefined;
  let active: ReturnType<typeof execution> | undefined;
  let stamp: string | undefined;

  function fileStamp() {
    const path = manager?.getSessionFile();
    if (!path) return;
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (stat) return [stat.ino, stat.size, stat.ctimeNs].join('/');
  }

  return {
    async close() {
      await active?.close();
      active = undefined;
      manager = undefined;
    },
    async prepare(state: Prepare): Promise<Prepared> {
      await active?.close();
      active = undefined;
      if (!manager) {
        manager = openTranscript(root, state.home, state.required);
        const before = state.pending?.legacyBefore;
        if (state.lastEntry && !manager.getEntry(state.lastEntry)) throw new Error('recovery');
        if (before || (!state.pending && state.lastEntry)) {
          let last = before ? (before.kind === 'leaf' ? manager.getEntry(before.entry) : undefined) : manager.getLeafEntry();
          while (last?.parentId && (last.type === 'compaction' || last.type === 'usage')) last = manager.getEntry(last.parentId);
          if ((last?.id ?? null) !== state.lastEntry) throw new Error('recovery');
        }
      } else if (manager.getSessionId() !== state.home || (!state.pending && fileStamp() !== stamp)) {
        throw new Error('recovery');
      }
      const restored = state.pending ? recoverInputs(manager, state.pending) : null;
      stamp = fileStamp();
      return { restored };
    },
    send(action: HomeAction) {
      if (action.type === 'start') {
        if (!manager || active) throw new Error('invalid');
        active = execution(manager, action, call, event => {
          if (event.type === 'answer') stamp = fileStamp();
          report(event);
        }, tool);
      } else if (active?.runId === action.runId) {
        active.add(action.input);
      }
    },
  };
}
