import { app, Menu, nativeImage, Tray } from 'electron';
import { join } from 'node:path';

export function installWake(show: () => void) {
  app.on('activate', show);
  app.on('second-instance', show);
  const quit = { role: 'quit' as const, label: '退出 Wick V2' };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'Wick V2', submenu: [
      { label: '显示 Wick', click: show }, { role: 'hide' }, { role: 'unhide' }, quit,
    ] },
    { label: '编辑', submenu: [
      { role: 'undo' }, { role: 'redo' }, { type: 'separator' }, { role: 'cut' },
      { role: 'copy' }, { role: 'paste' }, { role: 'selectAll' },
    ] },
    { label: '窗口', submenu: [{ role: 'minimize' }, { role: 'close' }] },
  ]));
  let tray: Tray | undefined;
  try {
    const icons = join(import.meta.dirname, '../icons');
    const icon = nativeImage.createFromPath(join(icons, 'WickTemplate.png'));
    if (icon.isEmpty()) throw new Error('无法加载 WickTemplate.png');
    icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('Wick V2');
    tray.on('click', show);
    const menu = Menu.buildFromTemplate([{ label: '显示 Wick', click: show }, quit]);
    tray.on('right-click', () => tray?.popUpContextMenu(menu));
    if (!app.isPackaged) app.dock?.setIcon(join(icons, 'Pearl.png'));
  } catch (error) {
    console.warn('Wick V2 图标初始化失败', error);
  }
  return () => {
    app.off('activate', show);
    app.off('second-instance', show);
    tray?.destroy();
  };
}
