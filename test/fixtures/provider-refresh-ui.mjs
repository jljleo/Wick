import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
const boundary = `
window.fixture={state:{settings:{version:3,agent:{provider:'kimi-coding',model:'k3.1-pro',thinkingLevel:'high'},timeoutMinutes:5,maxTurns:16},catalog:[{id:'kimi-coding',name:'Kimi',configured:true,authTypes:['api_key'],models:[{id:'k3.1-pro',name:'Kimi K3.1 Pro',thinkingLevels:['low','high','max']}],warning:'模型目录刷新失败，仍显示当前可用模型；请检查网络后重试。'}],locked:false,configurationLocked:false,available:true,detail:'部分模型目录不可用或未更新，请查看供应商提示。',auth:{state:'idle'},authProvider:null}};
window.goallead={getProjects:async()=>[],getAgentState:async()=>structuredClone(fixture.state),getEvents:async()=>[],refreshProviders:async()=>structuredClone(fixture.state)};
window.rendererErrors=[];window.addEventListener('error',event=>rendererErrors.push(event.message));window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
`;
async function main() {
  await app.whenReady();
  const css = await readFile(join(root, 'web/style.css'), 'utf8');
  const html = (await readFile(join(root, 'web/index.html'), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<link\b[^>]*>/g, '')
    .replace('</head>', `<style>${css}</style></head>`);
  const page = join(directory, 'fixture.html'); await writeFile(page, html);
  const bundle = await build({ entryPoints: [join(root, 'web/app.js')], bundle: true, write: false, format: 'esm',
    plugins: [{ name: 'web-root', setup(builder) {
      builder.onResolve({ filter: /^\// }, args => args.path.startsWith(root) ? undefined : { path: join(root, 'web', args.path) });
    } }] });
  const results = [];
  try {
    for (const [width, height] of [[1500, 960], [1024, 720]]) {
      const win = new BrowserWindow({ width, height, show: false,
        webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
      win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, callback) => callback({ cancel: true }));
      await win.loadFile(page);
      const run = code => win.webContents.executeJavaScript(code);
      const wait = async condition => {
        const end = Date.now() + 2500;
        while (Date.now() < end) { if (await run(condition)) return; await new Promise(resolve => setTimeout(resolve, 20)); }
        throw new Error(`等待失败：${condition}`);
      };
      await run(boundary); await run(`(async()=>{${bundle.outputFiles[0].text}})()`);
      await run(`document.querySelector('#open-settings').click();document.querySelector('[data-settings-page="providers"]').click()`);
      await wait(`document.querySelector('#provider-refresh-help svg path')`);
      // Hidden test windows do not consistently emit OS-focus events; use the production focusin path explicitly.
      await run(`document.querySelector('#provider-refresh-help').focus();document.querySelector('#provider-refresh-help').dispatchEvent(new FocusEvent('focusin',{bubbles:true}))`);
      await wait(`document.querySelector('#action-tooltip').matches(':popover-open')`);
      const focusTooltip = await run(`document.querySelector('#action-tooltip').matches(':popover-open')`);
      await run(`document.querySelector('#provider-search').focus()`);
      const point = await run(`(()=>{const r=document.querySelector('#provider-refresh-help').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      win.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(point.x), y: Math.round(point.y) });
      await wait(`document.querySelector('#action-tooltip').matches(':popover-open')`);
      const state = await run(`(()=>{const tip=document.querySelector('#action-tooltip');const rect=tip.getBoundingClientRect();return {
        hoverTooltip:tip.matches(':popover-open'),text:tip.textContent,within:rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight,
        overflow:document.documentElement.scrollWidth>innerWidth,errors:rendererErrors}})()`);
      assert.equal(focusTooltip, true); assert.equal(state.hoverTooltip, true);
      assert.match(state.text, /自动检查/); assert.match(state.text, /四小时/); assert.match(state.text, /强制/);
      assert.equal(state.within, true); assert.equal(state.overflow, false); assert.deepEqual(state.errors, []);
      await mkdir(join(root, 'work'), { recursive: true });
      const capture = await win.webContents.capturePage();
      await writeFile(join(root, `work/provider-refresh-help-${width}.png`), capture.toPNG());
      results.push({ width, height, focusTooltip, ...state });
      win.destroy();
    }
    console.log(`PROVIDER_REFRESH_UI_RESULT ${JSON.stringify(results)}`);
  } finally { app.quit(); }
}
void main().catch(error => { console.error(error); app.exit(1); });
