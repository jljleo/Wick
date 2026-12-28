import { EventEmitter } from 'node:events';
import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { failureNotices } from '../main/failure-notice.ts';

type Action = 'post' | 'click' | 'close' | 'failed' | 'late-click' | 'shutdown' | 'restart';
type State = { live: boolean; closed: boolean; posted: number; opened: number[] };

function fixture() {
  const posted: EventEmitter[] = [];
  const opened: number[] = [];
  class StubNotification extends EventEmitter {
    static isSupported() { return true; }
    show() { posted.push(this); }
  }
  const create = () => failureNotices(StubNotification as unknown as typeof Electron.Notification, id => opened.push(Number(id)));
  let owner = create();
  return {
    act(op: Action) {
      if (op === 'post') owner.show(String(posted.length));
      else if (op === 'shutdown') owner.close();
      else if (op === 'restart') { owner.close(); owner = create(); }
      else if (op === 'late-click') posted.at(-2)?.emit('click');
      else posted.at(-1)?.emit(op);
    },
    observe: () => ({ posted: posted.length, opened: [...opened] }),
    close: () => owner.close(),
  };
}

const notices = host<ReturnType<typeof fixture>, Action, void, Pick<State, 'posted' | 'opened'>>({
  open: fixture, act: (app, op) => app.act(op), observe: app => app.observe(), close: app => app.close(),
});

export default test<Action, State, { notices: typeof notices }>({
  id: 'v2-failure-notice', maxSteps: 18, hosts: { notices },
  state: () => ({ live: false, closed: false, posted: 0, opened: [] }),
  choices({ state }) {
    const ops: Action[] = ['restart', 'shutdown'];
    if (!state.live) ops.push('post');
    if (state.posted) ops.push('click', 'close', 'failed');
    if (state.posted >= 2) ops.push('late-click');
    return ops.map(op => choice(op));
  },
  act({ hosts, state }, op) {
    hosts.notices.send(op);
    if (op === 'late-click') return;
    if (state.live && op === 'click') state.opened.push(state.posted - 1);
    if (op === 'shutdown' || op === 'restart') state.closed = op === 'shutdown';
    state.live = op === 'post' && !state.closed;
    if (state.live) state.posted++;
  },
  check({ state, snapshots }) {
    expect(snapshots.notices, 'only-live-notifications-open-once').toEqual({ posted: state.posted, opened: [...state.opened] });
  },
});
