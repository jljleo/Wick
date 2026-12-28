import { app, Menu, nativeImage, Tray } from 'electron';

function createTrayBitmap(size: number) {
  const buffer = Buffer.alloc(size * size * 4);
  // 18 pt 模板图只保留银环的几道截面，颜色由菜单栏提供。
  for (const u of [-1, -0.5, 0, 0.5, 1]) {
    const cos = Math.cos(u * 0.59);
    const sin = Math.sin(u * 0.59);
    for (let i = 0; i < size * size; i++) {
      const x = (i % size + 0.5) - size / 2;
      const y = (Math.floor(i / size) + 0.5) - size / 2;
      const radius = Math.hypot((x * cos + y * sin) / (7 - u), (y * cos - x * sin) / (3.65 + u * 0.85));
      const opacity = Math.max(0, Math.min(1, 1.35 - Math.abs(radius - 1) * 5));
      const alpha = i * 4 + 3;
      buffer[alpha] = Math.max(buffer[alpha]!, Math.round(opacity * 255));
    }
  }
  return buffer;
}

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
    const icon = nativeImage.createFromBitmap(createTrayBitmap(18), { width: 18, height: 18 });
    icon.setTemplateImage(true);
    tray = new Tray(icon);
    tray.setToolTip('Wick V2');
    tray.on('click', show);
    const menu = Menu.buildFromTemplate([{ label: '显示 Wick', click: show }, quit]);
    tray.on('right-click', () => tray?.popUpContextMenu(menu));
  } catch (error) {
    console.warn('Wick V2 菜单栏图标初始化失败', error);
  }
  return () => {
    app.off('activate', show);
    app.off('second-instance', show);
    tray?.destroy();
  };
}
