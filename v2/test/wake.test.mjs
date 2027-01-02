import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';

export const app = new EventEmitter();
const root = resolve(import.meta.dirname, '..');
app.dock = { setIcon(icon) { this.icon = icon; } };
export const Menu = {
  buildFromTemplate(items) { return { items }; },
  setApplicationMenu(menu) { this.menu = menu; },
};
export const nativeImage = {
  createFromPath(path) {
    return { path, isEmpty: () => !readFileSync(path).length, setTemplateImage(value) { this.template = value; } };
  },
};
let tray;
export class Tray extends EventEmitter {
  constructor(icon) {
    super();
    assert.ok(icon.template);
    this.icon = icon;
    tray = this;
  }
  setToolTip(label) { this.label = label; }
  popUpContextMenu(menu) { this.menu = menu; }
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
  assert.ok(Menu.menu);
  const roles = Menu.menu.items.flatMap(item => item.submenu.map(child => child.role));
  assert.ok(roles.includes('quit') && roles.includes('paste'));
  assert.ok(!roles.includes('reload') && !roles.includes('toggleDevTools'));
  tray.emit('right-click');
  assert.equal(tray.menu.items.at(-1).role, 'quit');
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

test('开发 Dock 与独立包共用 1024 像素的透明暹罗猫原图', () => {
  const png = readFileSync(join(root, 'icons/Pearl.png'));
  assert.equal(png.readUInt32BE(16), 1024);
  assert.equal(png.readUInt32BE(20), 1024);
  assert.equal(png[25], 6, 'RGBA');
  const icns = readFileSync(join(root, 'icons/Pearl.icns'));
  assert.equal(icns.toString('ascii', 0, 4), 'icns');
  assert.equal(icns.readUInt32BE(4), icns.length);
  assert.ok(icns.includes(png));
});

for (const packaged of [false, true]) {
  test(`${packaged ? '独立包' : '开发模式'}使用暹罗猫菜单栏模板，只有开发模式覆盖 Dock`, async () => {
    const { installWake } = await import('../main/wake.ts');
    app.isPackaged = packaged;
    tray = undefined;
    app.dock.icon = undefined;
    const dispose = installWake(() => {});
    try {
      assert.equal(tray.icon.path, join(root, 'icons/WickTemplate.png'));
      for (const [suffix, size] of [['', 18], ['@2x', 36]]) {
        const png = readFileSync(join(root, `icons/WickTemplate${suffix}.png`));
        assert.equal(png.readUInt32BE(16), size);
        assert.equal(png.readUInt32BE(20), size);
      }
      if (packaged) assert.equal(app.dock.icon, undefined);
      else assert.equal(app.dock.icon, join(root, 'icons/Pearl.png'));
    } finally {
      dispose();
    }
  });
}
