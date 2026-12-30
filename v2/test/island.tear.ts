import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { nextMode, type Mode } from '../core/island.ts';

type Action = { op: Parameters<typeof nextMode>[1] };
const transitions = {
  idle:       { enter: 'hover',      leave: 'idle',   pin: 'pinned', dismiss: 'suppressed' },
  hover:      { enter: 'hover',      leave: 'idle',   pin: 'pinned', dismiss: 'suppressed' },
  pinned:     { enter: 'pinned',     leave: 'pinned', pin: 'pinned', dismiss: 'suppressed' },
  suppressed: { enter: 'suppressed', leave: 'idle',   pin: 'pinned', dismiss: 'suppressed' },
} satisfies Record<Mode, Record<Action['op'], Mode>>;

const island = host<{ mode: Mode }, Action, void, Mode>({
  open: () => ({ mode: 'idle' }),
  act(app, { op }) { app.mode = nextMode(app.mode, op); },
  observe: app => app.mode,
});

export default test<Action, { mode: Mode }, { island: typeof island }>({
  id: 'v2-island',
  hosts: { island },
  maxSteps: 18,
  state: () => ({ mode: 'idle' }),
  choices: () => (['enter', 'leave', 'pin', 'dismiss'] as const).map(op => choice({ op })),
  act(w, action) {
    w.hosts.island.send(action);
    w.state.mode = transitions[w.state.mode][action.op];
  },
  check(w) {
    expect(w.snapshots.island, 'hover-pin-dismiss-reentry').toEqual(w.state.mode);
  },
});
