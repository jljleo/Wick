import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import test from 'node:test';

export const app = new EventEmitter();
export const nativeImage = {
  createFromBitmap(data, { width, height }) {
    assert.ok(data.some(Boolean));
    assert.equal(data.length, width * height * 4);
    return { setTemplateImage(value) { this.template = value; } };
  },
};
let tray;
export class Tray extends EventEmitter {
  constructor(icon) {
    super();
    assert.ok(icon.template);
    tray = this;
  }
  setToolTip(label) { this.label = label; }
  destroy() { this.destroyed = true; }
}
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'electron' && context.parentURL.endsWith('/main/wake.ts')) {
    return { url: import.meta.url, shortCircuit: true };
  }
  return next(specifier, context);
} });

test('菜单栏、Dock、再次启动共用一个打开动作，关闭窗口后释放入口', async () => {
  const { installWake } = await import('../main/wake.ts');
  let calls = 0;
  const dispose = installWake(() => calls++);
  assert.equal(calls, 0);
  assert.equal(tray.label, 'Wick V2');
  tray.emit('click');
  assert.equal(calls, 1);
  app.emit('activate');
  app.emit('second-instance');
  assert.equal(calls, 3);
  dispose();
  assert.ok(tray.destroyed);
  app.emit('activate');
  app.emit('second-instance');
  assert.equal(calls, 3);
});
