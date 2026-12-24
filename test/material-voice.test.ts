import { randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { HostWindow } from '../src/electron/host-app.ts';
import { MaterialWindows } from '../src/electron/material-windows.ts';
import { MockWindow } from './proactivity-host-harness.ts';

const answer = () => ({ kind: 'message' as const, taskId: randomUUID(), messageId: randomUUID() });

function fixture(t: TestContext) {
  const windows: MockWindow[] = [];
  const pushed: Array<{ window: MockWindow; payload: unknown; channel: string }> = [];
  const workArea = { x: 0, y: 25, width: 1400, height: 800 };
  const home = answer();
  const weekly = answer();
  const reads: unknown[] = [];
  const state = { sources: 0, focused: 0, home, library: 0, reading: Promise.resolve() };
  const manager = new MaterialWindows({
    state: () => ({ theme: 'light' }), hidden: () => false, island() {},
    showLibrary() { state.library++; },
    showSource() { state.sources++; },
    shell: { webPreferences: () => ({ additionalArguments: [] }), windowUrl: () => 'wick://app/index.html?window=material', configureWindow() {} },
    library: {
      checkAccess(source: unknown) { if (source === home) return state.reading; },
      answer: (title?: string) => !title ? state.home : title === '周报' ? weekly : undefined,
      read(source: unknown) { reads.push(source); return state.reading; },
    },
    os: {
      createWindow(options: Record<string, unknown>) {
        const i = windows.length;
        const win = Object.assign(new MockWindow(options, { pushed }, i), { isFocused: () => state.focused === i });
        windows.push(win);
        return win;
      },
      display: { getCursorScreenPoint: () => ({ x: 200, y: 80 }), getDisplayNearestPoint: () => ({ workArea }), getDisplayMatching: () => ({ workArea }) },
    },
  } as unknown as ConstructorParameters<typeof MaterialWindows>[0]);
  t.after(() => manager.closeAll(true));
  const read = (i: number) => manager.action(windows[i] as unknown as HostWindow, { action: 'read' });
  return { manager, windows, state, home, weekly, reads, read, events: () => pushed.map(e => e.payload as Record<string, unknown>) };
}

test('桌面资料语音只命中明确指令，刚才的回答与选段分别绑定按键时的消息和窗口', async t => {
  const { manager, windows, state, home, weekly, reads, read, events } = fixture(t);
  const open = manager.prepareVoice();
  state.home = answer();
  assert.equal(open('请概括桌面资料'), undefined);
  assert.equal(await open('把刚才的回答放到桌面。'), '');
  await read(0);
  assert.deepEqual(reads, [home]);
  assert.equal(await manager.prepareVoice()('请把周报放到桌面上！'), '');
  await read(1);
  assert.deepEqual(reads, [home, weekly]);
  const edit = manager.prepareVoice();
  const id = events().at(-1)?.captureId;
  assert.ok(id);
  assert.equal(await edit('这部分再短一点。'), '');
  assert.deepEqual(events().at(-1), { kind: 'material-command', command: 'shorten', captureId: id });
  const stale = manager.prepareVoice();
  windows[0]!.emit('blur');
  assert.match((await stale('关闭这份资料'))!, /已切换/);
  assert.equal(events().some(event => event.kind === 'material-close'), false);
  await manager.prepareVoice()('打开资料库');
  assert.equal(state.library, 1);
});

test('回到来源和引用等待期间切走不抢键盘，即使原窗重新聚焦也不继续', async t => {
  const { manager, windows, state, home } = fixture(t);
  await manager.open(home);
  const win = windows[0]!;
  for (const input of [{ action: 'source' }, { action: 'quote', revision: 0, start: 0, end: 1 }] as const) {
    const block = Promise.withResolvers<void>();
    state.reading = block.promise;
    const pending = manager.action(win as unknown as HostWindow, input);
    win.emit('blur');
    block.resolve();
    assert.match((await pending).notice ?? '', /切换/);
  }
  assert.equal(state.sources, 0);
});

test('语音固定资料时若等待权限核对期间失焦，即使焦点回到原窗也不执行', async t => {
  const { manager, windows, state, home, read } = fixture(t);
  await manager.open(home);
  const block = Promise.withResolvers<void>();
  state.reading = block.promise;
  const pin = manager.prepareVoice()('固定这份资料');
  windows[0]!.emit('blur');
  block.resolve();
  assert.match((await pin)!, /已切换/);
  assert.equal((await read(0)).view?.pinned, false);
});

test('并排操作从按键到提交均绑定同一组资料，等待读取期间新增窗口不能一起移动', async t => {
  const { manager, windows, state, home, weekly } = fixture(t);
  await manager.open(home);
  await manager.open(weekly);
  const before = windows.map(win => win.getBounds());
  const block = Promise.withResolvers<void>();
  state.reading = block.promise;
  const arrange = manager.prepareVoice()('把这两份资料并排展示');
  await manager.open(answer());
  block.resolve();
  assert.match((await arrange)!, /变化/);
  assert.deepEqual(windows.slice(0, 2).map(win => win.getBounds()), before);
});
