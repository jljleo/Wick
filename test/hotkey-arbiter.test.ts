import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HotkeyArbiter } from '../src/electron/hotkey-arbiter.ts';

function ports(taken: string[] = []) {
  const registered = new Set(taken);
  const helper: Array<{ key: string; holdMs: number }> = [];
  return {
    registered,
    helper,
    ports: {
      globalShortcut: {
        register(accelerator: string) {
          if (registered.has(accelerator)) return false;
          registered.add(accelerator);
          return true;
        },
        unregister(accelerator: string) { registered.delete(accelerator); },
      },
      async setHelperVoiceHotkey(input: { key: string; holdMs: number }) { helper.push(input); },
    },
  };
}

test('急停热键只在操控活跃时占用，未激活时立即注销', () => {
  const { ports: p, registered } = ports();
  const arbiter = new HotkeyArbiter(p);
  assert.equal(registered.has('Option+Esc'), false);
  assert.deepEqual(arbiter.setDesktopControlActive(true), { activeAccelerator: 'Option+Esc', label: '⌥Esc' });
  assert.equal(registered.has('Option+Esc'), true);
  assert.deepEqual(arbiter.setDesktopControlActive(false), { activeAccelerator: null, label: '点击急停' });
  assert.equal(registered.has('Option+Esc'), false);
  assert.equal(registered.has('CommandOrControl+Shift+Escape'), false);
});

test('Option+Esc 被占用时回退 CommandOrControl+Shift+Escape，两者都被占时降级为点击急停', () => {
  const { ports: p, registered } = ports(['Option+Esc']);
  const arbiter = new HotkeyArbiter(p);
  assert.deepEqual(arbiter.setDesktopControlActive(true), { activeAccelerator: 'CommandOrControl+Shift+Escape', label: '⌘⇧Esc' });
  arbiter.setDesktopControlActive(false);
  assert.equal(registered.has('CommandOrControl+Shift+Escape'), false);

  const busy = new HotkeyArbiter(ports(['Option+Esc', 'CommandOrControl+Shift+Escape']).ports);
  assert.deepEqual(busy.setDesktopControlActive(true), { activeAccelerator: null, label: '点击急停' });
  busy.dispose();
  arbiter.dispose();
});

test('急停回调触发后立刻注销，避免残留全局快捷键', () => {
  const registered = new Set<string>();
  let stop: () => void = () => {};
  let stopped = 0;
  const arbiter = new HotkeyArbiter({
    globalShortcut: {
      register(accelerator, callback) {
        registered.add(accelerator);
        if (accelerator === 'Option+Esc') stop = callback;
        return true;
      },
      unregister: accelerator => { registered.delete(accelerator); },
    },
    async setHelperVoiceHotkey() {},
  });
  arbiter.setDesktopControlActive(true, () => { stopped += 1; });
  assert.equal(registered.has('Option+Esc'), true);
  stop();
  assert.equal(stopped, 1);
  assert.equal(registered.has('Option+Esc'), false);
  arbiter.dispose();
});

test('分层 Escape 栈：annotation_overlay 优先于 voice_capture，栈空立即注销', () => {
  const registered = new Set<string>();
  const order: string[] = [];
  let press: () => void = () => {};
  const arbiter = new HotkeyArbiter({
    globalShortcut: {
      register(accelerator, callback) {
        if (accelerator !== 'Escape') return false;
        press = callback;
        registered.add(accelerator);
        return true;
      },
      unregister: accelerator => { registered.delete(accelerator); },
    },
    async setHelperVoiceHotkey() {},
  });
  arbiter.setEscapeLayer('voice_capture', true, () => order.push('voice'));
  arbiter.setEscapeLayer('annotation_overlay', true, () => order.push('annotation'));
  assert.equal(registered.has('Escape'), true);
  press();
  assert.deepEqual(order, ['annotation']);
  arbiter.setEscapeLayer('annotation_overlay', false);
  press();
  assert.deepEqual(order, ['annotation', 'voice']);
  arbiter.setEscapeLayer('voice_capture', false);
  assert.equal(registered.has('Escape'), false);
  // 重复关闭已移除的层不得抛错或恢复注册。
  arbiter.setEscapeLayer('voice_capture', false);
  assert.equal(registered.has('Escape'), false);
  arbiter.dispose();
});

test('伴侣窗注册走同一收口：仲裁器记账自冲突并在换键时释放旧加速键', () => {
  const { ports: p, registered } = ports();
  const arbiter = new HotkeyArbiter(p);
  const shortcuts = arbiter.shortcutsPort();
  assert.equal(shortcuts.register('Alt+Space', () => {}), true);
  assert.equal(shortcuts.register('Alt+Space', () => {}), true, '重设同一加速键先释放再接管');
  assert.deepEqual([...registered], ['Alt+Space']);
  shortcuts.unregister('Alt+Space');
  assert.equal(registered.has('Alt+Space'), false);
  assert.equal(shortcuts.register('CommandOrControl+Shift+K', () => {}), true);
  assert.deepEqual([...registered], ['CommandOrControl+Shift+K']);
  arbiter.dispose();
  assert.equal(registered.size, 0);
});

test('语音热键统一归口：全局加速键与 Swift Helper 绑定同步，冲突只报告不抛错', async () => {
  const { ports: p, registered, helper } = ports();
  const arbiter = new HotkeyArbiter(p);
  assert.deepEqual(await arbiter.setVoiceHotkey('RightOption', () => {}), { registered: true, conflict: false });
  assert.equal(registered.has('Option+Esc'), false);
  assert.deepEqual(helper.at(-1), { key: 'right_option', holdMs: 300 });

  await arbiter.setVoiceHotkey('CommandOrControl+Shift+V', () => {});
  assert.equal(registered.has('CommandOrControl+Shift+V'), true);
  await arbiter.setVoiceHotkey('RightOption', () => {});
  assert.equal(registered.has('CommandOrControl+Shift+V'), false);

  const busy = new HotkeyArbiter(ports(['Alt+Shift+V']).ports);
  assert.deepEqual(await busy.setVoiceHotkey('Alt+Shift+V', () => {}), { registered: false, conflict: true });
  await busy.setVoiceHotkey('disabled', () => {});
  busy.dispose();
  arbiter.dispose();
});

test('自定义组合键走 Electron，单个修饰键走原生 helper', async () => {
  const { ports: p, registered, helper } = ports();
  const arbiter = new HotkeyArbiter(p);
  assert.deepEqual(await arbiter.setVoiceHotkey('Custom', () => {}, { accelerator: 'Alt+K', label: '⌥ K' }), { registered: true, conflict: false });
  assert.equal(registered.has('Alt+K'), true);
  assert.deepEqual(helper.at(-1), { key: 'none', holdMs: 300 });
  assert.deepEqual(await arbiter.setVoiceHotkey('Custom', () => {}, { accelerator: 'Control', label: '⌃', keyCode: 59, modifier: 'control' }), { registered: true, conflict: false });
  assert.equal(registered.has('Alt+K'), false);
  assert.deepEqual(helper.at(-1), { key: 'custom', holdMs: 300, keyCode: 59, modifier: 'control' });
  // 切到 disabled 或组合键预设时，即使残留 recorded.modifier，helper 也必须收到 none。
  await arbiter.setVoiceHotkey('disabled', () => {}, { accelerator: 'Control', label: '⌃', keyCode: 59, modifier: 'control' });
  assert.deepEqual(helper.at(-1), { key: 'none', holdMs: 300 });
  await arbiter.setVoiceHotkey('Alt+Shift+V', () => {}, { accelerator: 'Control', label: '⌃', keyCode: 59, modifier: 'control' });
  assert.deepEqual(helper.at(-1), { key: 'none', holdMs: 300 });
  arbiter.dispose();

  const failing = new HotkeyArbiter({
    globalShortcut: { register: () => true, unregister: () => {} },
    async setHelperVoiceHotkey() { throw new Error('helper offline'); },
  });
  const res = await failing.setVoiceHotkey('LeftOption', () => {});
  assert.equal(res.helperFailed, true, 'helper 同步失败必须显式回报以便宿主清缓存重试');
  failing.dispose();
});

test('唤出热键冲突只报告不抛错，切换与 disabled 会释放旧加速键，dispose 释放全部', async () => {
  const { ports: p, registered } = ports(['Alt+Space']);
  const arbiter = new HotkeyArbiter(p);
  assert.deepEqual(arbiter.setCompanionHotkey('Alt+Space', () => {}), { registered: false, conflict: true });
  assert.deepEqual(arbiter.setCompanionHotkey('CommandOrControl+Shift+Space', () => {}), { registered: true, conflict: false });
  assert.equal(registered.has('CommandOrControl+Shift+K'), false);
  assert.deepEqual(arbiter.setCompanionHotkey('CommandOrControl+Shift+K', () => {}), { registered: true, conflict: false });
  assert.equal(registered.has('CommandOrControl+Shift+Space'), false);
  assert.deepEqual(arbiter.setCompanionHotkey('disabled', () => {}), { registered: false, conflict: false });
  assert.equal(registered.has('CommandOrControl+Shift+K'), false);
  await arbiter.setVoiceHotkey('Alt+Shift+V', () => {});
  assert.equal(registered.has('Alt+Shift+V'), true);
  arbiter.dispose();
  assert.deepEqual([...registered], ['Alt+Space']);
});

test('独立听写键与 LeftOption 和组合键共用一次注册，停用语音仍保留听写', async () => {
  const { ports: p, helper, registered } = ports();
  const arbiter = new HotkeyArbiter(p);
  await arbiter.setVoiceHotkey('LeftOption', () => {}, undefined, 'RightOption');
  assert.deepEqual(helper.at(-1), { key: 'left_option', holdMs: 300, dictationKey: 'RightOption' });
  await arbiter.setVoiceHotkey('Alt+Shift+V', () => {}, undefined, 'Fn');
  assert.ok(registered.has('Alt+Shift+V'));
  await arbiter.setVoiceHotkey('disabled', () => {}, undefined, 'Fn');
  assert.deepEqual(helper.at(-1), { key: 'none', holdMs: 300, dictationKey: 'Fn' });
  arbiter.dispose();
  assert.deepEqual(helper.at(-1), { key: 'none', holdMs: 300 });
});
