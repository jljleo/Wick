const { app, BrowserWindow } = require('electron');
if (!process.argv.includes('--wick-v2-fixture')) throw new Error('isolated smoke only');
app.setName('Wick 输入焦点测试');
app.whenReady().then(async () => {
  const editor = new BrowserWindow({ width: 440, height: 240, show: false,
    webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true } });
  await editor.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'"><title>隔离编辑器</title>' +
    '<label>行程备注 <input value="周末去杭州"></label>'));
  editor.show();
  app.focus({ steal: true });
  editor.focus();
});
app.on('window-all-closed', () => app.quit());
