import { app, BrowserWindow } from 'electron';
import { join } from 'node:path';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import assert from 'node:assert/strict';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const artifacts = join(root, 'work/provider-directory-ui');
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});

const names = [
  ['anthropic', 'Anthropic', true], ['kimi-coding', 'Kimi', true], ['openai', 'OpenAI', true],
  ['deepseek', 'DeepSeek', false], ['google', 'Google Gemini', false], ['mistral', 'Mistral', false],
  ['groq', 'Groq', false], ['xai', 'xAI', false], ['openrouter', 'OpenRouter', false],
  ['azure', 'Azure OpenAI', false], ['bedrock', 'Amazon Bedrock', false], ['vertex', 'Google Vertex AI', false],
  ['cohere', 'Cohere', false], ['together', 'Together AI', false], ['fireworks', 'Fireworks AI', false],
  ['perplexity', 'Perplexity', false], ['cerebras', 'Cerebras', false], ['huggingface', 'Hugging Face', false],
];
const catalog = names.map(([id, name, configured]) => ({
  id, name, configured, authTypes: ['api_key'], models: id === 'kimi-coding'
    ? [{ id: 'k3.1-pro', name: 'Kimi K3.1 Pro', thinkingLevels: ['low', 'high', 'max'] }] : [],
  ...(id === 'kimi-coding' ? { warning: '模型目录刷新失败，仍显示当前已保存的目录；请检查网络后重试。' } : {}),
}));
const boundary = `
window.fixture={calls:0,failRefresh:false,failConnect:false,originalCatalog:${JSON.stringify(catalog)},state:{settings:{version:3,agent:{provider:'kimi-coding',model:'k3.1-pro',thinkingLevel:'high'},timeoutMinutes:5,maxTurns:16},catalog:structuredClone(${JSON.stringify(catalog)}),locked:false,configurationLocked:false,available:true,detail:'',auth:{state:'idle'},authProvider:null}};
window.goallead={
  getProjects:async()=>[],
  getWorkspace:async()=>({projects:[],tasks:[],agents:[],skills:[],busy:false}),
  getAgentState:async()=>{fixture.calls++;return structuredClone(fixture.state)},
  getEvents:async()=>[],
  refreshProviders:async()=>{if(fixture.failRefresh)throw new Error('合成刷新失败');return structuredClone(fixture.state)},
  connectProvider:async()=>{if(fixture.failConnect)throw new Error('合成连接失败');return structuredClone(fixture.state)},
  disconnectProvider:async()=>structuredClone(fixture.state),
};
window.rendererErrors=[];window.addEventListener('error',event=>rendererErrors.push(event.message));window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
`;

async function main() {
  await app.whenReady();
  await mkdir(artifacts, { recursive: true });
  const css = await readFile(join(root, 'web/style.css'), 'utf8');
  const html = (await readFile(join(root, 'web/index.html'), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '').replace(/<link\b[^>]*>/g, '')
    .replace('</head>', `<style>${css}</style></head>`);
  const page = join(directory, 'fixture.html');
  await writeFile(page, html);
  const bundle = await build({ entryPoints: [join(root, 'web/task-workspace.js')], bundle: true, write: false, format: 'esm',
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
        const end = Date.now() + 3500;
        while (Date.now() < end) { if (await run(condition)) return; await new Promise(resolve => setTimeout(resolve, 25)); }
        throw new Error(`等待失败：${condition}`);
      };
      const settle = () => new Promise(resolve => setTimeout(resolve, 60));
      const refresh = async condition => {
        const before = await run('fixture.calls');
        await run(`window.dispatchEvent(new Event('focus'))`);
        await wait(`fixture.calls > ${before}`);
        if (condition) await wait(condition);
        await settle();
      };
      const search = async value => {
        await run(`(()=>{const input=document.querySelector('#provider-search');input.focus();input.value=${JSON.stringify(value)};input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
        await settle();
      };
      const capture = async state => {
        const image = await win.webContents.capturePage();
        await writeFile(join(artifacts, `provider-${width}-${state}.png`), image.toPNG());
      };
      await run(boundary);
      await run(`(async()=>{${bundle.outputFiles[0].text}})()`);
      await run(`document.querySelector('#open-settings').click();document.querySelector('[data-settings-page="providers"]').click()`);
      await wait(`document.querySelectorAll('#provider-cards [data-provider-action]').length === ${catalog.length}`);

      // Existing refresh-help behavior remains available inside the sticky toolbar.
      // The fixture runs in a hidden window alongside other Electron suites.
      const debuggerClient = win.webContents.debugger;
      debuggerClient.attach('1.3');
      await debuggerClient.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      const helpOpen = `document.querySelector('#action-tooltip').matches(':popover-open') && document.querySelector('#action-tooltip').textContent.includes('四小时')`;
      await run(`document.querySelector('#provider-refresh-help').focus()`);
      await wait(helpOpen);
      const focusTooltipState = await run(`(()=>({open:document.querySelector('#action-tooltip').matches(':popover-open'),active:document.activeElement.id}))()`);
      const focusTooltip = focusTooltipState.open;
      await run(`document.querySelector('#provider-refresh-help').blur()`);
      await wait(`!document.querySelector('#action-tooltip').matches(':popover-open')`);
      const point = await run(`(()=>{const r=document.querySelector('#provider-refresh-help').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()`);
      const outside = { x: 1, y: 1 };
      const moveMouse = point => debuggerClient.sendCommand('Input.dispatchMouseEvent', { type: 'mouseMoved', ...point });
      await moveMouse(outside);
      await moveMouse(point);
      await wait(helpOpen);
      const hover = await run(`(()=>{const tip=document.querySelector('#action-tooltip');const rect=tip.getBoundingClientRect();return {hoverTooltip:tip.matches(':popover-open'),text:tip.textContent,within:rect.left>=0&&rect.right<=innerWidth&&rect.top>=0&&rect.bottom<=innerHeight}})()`);
      assert.equal(focusTooltip, true, JSON.stringify(focusTooltipState)); assert.equal(hover.hoverTooltip, true);
      assert.match(hover.text, /自动检查/); assert.match(hover.text, /四小时/); assert.match(hover.text, /强制/);
      assert.equal(hover.within, true, JSON.stringify({ hover, point }));
      await run('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
      await capture('refresh-help-hover');
      await moveMouse(outside);
      assert.equal(await run(`document.querySelector('#action-tooltip').matches(':popover-open')`), false);
      debuggerClient.detach();

      // Same long directory at top, middle and bottom: search and current group remain visible.
      const scrollStates = [];
      for (const [state, fraction] of [['top', 0], ['middle', 0.55], ['bottom', 1]]) {
        await run(`(()=>{const body=document.querySelector('.settings-body');body.scrollTop=(body.scrollHeight-body.clientHeight)*${fraction};body.dispatchEvent(new Event('scroll'));})()`);
        await settle();
        const geometry = await run(`(()=>{
          const body=document.querySelector('.settings-body'),toolbar=document.querySelector('.provider-directory-toolbar'),search=document.querySelector('#provider-search');
          const tr=toolbar.getBoundingClientRect(),sr=search.getBoundingClientRect();
          const groups=[...document.querySelectorAll('.provider-group-heading')].map(h=>({text:h.textContent,top:h.getBoundingClientRect().top,bottom:h.getBoundingClientRect().bottom,cssTop:getComputedStyle(h).top,variable:document.querySelector('#provider-directory').style.getPropertyValue('--provider-group-top')}));
          return {scrollTop:body.scrollTop,toolbar:{top:tr.top,bottom:tr.bottom},search:{top:sr.top,bottom:sr.bottom},groups,overflow:document.documentElement.scrollWidth>innerWidth,bodyOverflow:body.scrollWidth>body.clientWidth};
        })()`);
        assert.ok(geometry.search.top >= 0 && geometry.search.bottom <= height, `${width} ${state} 搜索不可见`);
        assert.equal(geometry.overflow, false); assert.equal(geometry.bodyOverflow, false);
        if (state !== 'top') assert.ok(geometry.groups.some(group => Math.abs(group.top - geometry.toolbar.bottom) < 2), `${width} ${state} 分组未吸附 ${JSON.stringify(geometry)}`);
        await capture(state);
        scrollStates.push({ state, ...geometry });
      }

      // Unchanged refreshes preserve a directory action's focus and the scroll position.
      await run(`(()=>{const body=document.querySelector('.settings-body');body.scrollTop=(body.scrollHeight-body.clientHeight)*0.55;document.querySelector('[data-provider-id="deepseek"]').focus();})()`);
      await settle();
      const stableBefore = await run(`(()=>({scroll:document.querySelector('.settings-body').scrollTop,focus:document.activeElement.dataset.providerId}))()`);
      await refresh();
      const stableAfter = await run(`(()=>({scroll:document.querySelector('.settings-body').scrollTop,focus:document.activeElement.dataset.providerId}))()`);
      assert.equal(stableAfter.focus, 'deepseek', JSON.stringify({ stableBefore, stableAfter })); assert.ok(Math.abs(stableAfter.scroll - stableBefore.scroll) < 2);

      // A changed action keeps provider identity; disabled or removed actions fall back to search.
      await run(`document.querySelector('[data-provider-id="deepseek"]').focus();fixture.state.catalog.find(item=>item.id==='deepseek').configured=true`);
      await refresh(`document.querySelector('[data-provider-id="deepseek"]')?.dataset.providerAction === 'disconnect'`);
      assert.equal(await run(`document.activeElement?.dataset?.providerId`), 'deepseek');
      assert.equal(await run(`document.activeElement?.dataset?.providerAction`), 'disconnect');
      await run(`fixture.state.locked=true`);
      await refresh(`document.querySelector('[data-provider-id="deepseek"]').disabled`);
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      await run(`fixture.state.locked=false;document.querySelector('[data-provider-id="deepseek"]').focus();fixture.state.catalog=fixture.state.catalog.filter(item=>item.id!=='deepseek')`);
      await refresh(`!document.querySelector('[data-provider-id="deepseek"]')`);
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      await run(`fixture.state.catalog=structuredClone(fixture.originalCatalog)`);
      await refresh(`document.querySelector('[data-provider-id="deepseek"]')`);

      // Search by name/id, no-match and clearing all keep input available and show the first result.
      await run(`(()=>{const body=document.querySelector('.settings-body');body.scrollTop=(body.scrollHeight-body.clientHeight)*0.6})()`);
      await search('i');
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      assert.equal(await run(`document.querySelector('.settings-body').scrollTop`), 0);
      const firstResult = await run(`(()=>{const card=document.querySelector('.provider-card'),toolbar=document.querySelector('.provider-directory-toolbar');if(!card)return null;const r=card.getBoundingClientRect(),t=toolbar.getBoundingClientRect();return {top:r.top,bottom:r.bottom,toolbarBottom:t.bottom,viewport:innerHeight}})()`);
      assert.ok(firstResult && firstResult.top >= firstResult.toolbarBottom && firstResult.top < firstResult.viewport);
      await search('deepseek');
      assert.equal(await run(`document.querySelectorAll('#provider-cards [data-provider-action]').length`), 1);
      assert.equal(await run(`document.querySelector('#provider-cards [data-provider-action]').dataset.providerId`), 'deepseek');
      await search('DeepSeek');
      assert.equal(await run(`document.querySelectorAll('#provider-cards [data-provider-action]').length`), 1);
      await search('not-found');
      assert.equal(await run(`document.querySelectorAll('#provider-cards .provider-group-empty').length`), 1);
      assert.match(await run(`document.querySelector('#provider-cards').textContent`), /没有匹配的供应商/);
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      await search('');
      assert.equal(await run(`document.querySelectorAll('#provider-cards [data-provider-action]').length`), catalog.length);

      // Detail round-trips retain the query and choose a usable return target.
      await search('deepseek');
      await run(`document.querySelector('[data-provider-id="deepseek"]').click()`);
      await wait(`!document.querySelector('#provider-detail').hidden`);
      await run(`document.querySelector('#provider-back').click()`);
      assert.equal(await run(`document.querySelector('#provider-search').value`), 'deepseek');
      assert.equal(await run(`document.activeElement.dataset.providerId`), 'deepseek');
      await run(`document.querySelector('[data-provider-id="deepseek"]').click();fixture.state.catalog=fixture.state.catalog.filter(item=>item.id!=='deepseek')`);
      await refresh(`document.querySelector('#provider-directory').hidden === false`);
      await run(`document.querySelector('#provider-back').click()`);
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      await run(`fixture.state.catalog=structuredClone(fixture.originalCatalog)`);
      await refresh(`document.querySelector('[data-provider-id="deepseek"]')`);
      await run(`document.querySelector('[data-provider-id="deepseek"]').click();fixture.state.locked=true`);
      await refresh();
      await run(`document.querySelector('#provider-back').click()`);
      assert.equal(await run(`document.activeElement.id`), 'provider-search');
      await run(`fixture.state.locked=false`);
      await refresh();

      // Refresh errors stay visible in the sticky directory toolbar; detail errors move with the detail.
      await search('');
      await run(`(()=>{const body=document.querySelector('.settings-body');body.scrollTop=(body.scrollHeight-body.clientHeight)*0.55;fixture.failRefresh=true;document.querySelector('#provider-refresh').click()})()`);
      await wait(`!document.querySelector('#settings-error').hidden`);
      const directoryError = await run(`(()=>{const error=document.querySelector('#settings-error'),toolbar=document.querySelector('.provider-directory-toolbar');const r=error.getBoundingClientRect(),t=toolbar.getBoundingClientRect();return {text:error.textContent,inToolbar:toolbar.contains(error),top:r.top,bottom:r.bottom,toolbarTop:t.top,toolbarBottom:t.bottom,viewport:innerHeight}})()`);
      assert.match(directoryError.text, /合成刷新失败/); assert.equal(directoryError.inToolbar, true);
      assert.ok(directoryError.top >= directoryError.toolbarTop && directoryError.bottom <= directoryError.toolbarBottom && directoryError.bottom <= directoryError.viewport);
      await capture('error');
      await run(`fixture.failRefresh=false;document.querySelector('#provider-refresh').click()`);
      await wait(`document.querySelector('#settings-error').hidden`);
      await search('deepseek');
      await run(`document.querySelector('[data-provider-id="deepseek"]').click();fixture.failConnect=true`);
      await wait(`!document.querySelector('#provider-detail').hidden`);
      await run(`document.querySelector('[data-provider-auth="deepseek"]').click()`);
      await wait(`!document.querySelector('#settings-error').hidden`);
      assert.match(await run(`document.querySelector('#settings-error').textContent`), /合成连接失败/);
      assert.equal(await run(`document.querySelector('#provider-detail').contains(document.querySelector('#settings-error'))`), true);
      assert.equal(await run(`document.querySelector('#settings-error').getClientRects().length > 0`), true);
      await run(`fixture.failConnect=false;document.querySelector('#provider-back').click()`);
      await search('');
      await run(`document.querySelector('#provider-refresh').click()`);
      await wait(`document.querySelector('#settings-error').hidden`);

      // Authentication progress and failure retain their existing resume and detail feedback.
      await run(`fixture.state.auth={state:'running',message:'等待浏览器授权',prompt:null};fixture.state.authProvider='deepseek'`);
      await refresh(`!document.querySelector('#provider-resume').hidden`);
      assert.match(await run(`document.querySelector('#provider-resume').textContent`), /DeepSeek · 认证进行中/);
      await run(`document.querySelector('.settings-body').scrollTop=0;document.querySelector('#provider-resume').click()`);
      await wait(`!document.querySelector('#provider-auth-panel').hidden`);
      assert.match(await run(`document.querySelector('#provider-auth-title').textContent`), /DeepSeek · 认证中/);
      await run(`fixture.state.auth={state:'failed',message:'合成认证失败',prompt:null}`);
      await refresh(`document.querySelector('#provider-auth-panel').dataset.state === 'failed'`);
      assert.match(await run(`document.querySelector('#provider-auth-status').textContent`), /合成认证失败/);
      assert.equal(await run(`document.querySelector('#provider-auth-panel').getClientRects().length > 0`), true);
      await capture('auth-failed');
      await run(`fixture.state.auth={state:'idle'};fixture.state.authProvider=null;document.querySelector('#provider-back').click()`);
      await refresh();

      // Empty catalog, one empty group, long text and special characters retain usable layout and semantics.
      await run(`fixture.state.catalog=[]`);
      await refresh(`document.querySelector('#provider-cards .empty-state')`);
      assert.match(await run(`document.querySelector('#provider-cards').textContent`), /模型供应商暂不可用/);
      assert.equal(await run(`document.querySelector('#provider-search').getClientRects().length > 0`), true);
      await run(`fixture.state.catalog=structuredClone(fixture.originalCatalog).map(item=>({...item,configured:true}))`);
      await refresh();
      assert.match(await run(`document.querySelector('#provider-cards').textContent`), /所有供应商均已配置/);
      const special = { id:'special" onclick="alert(1)', name:'Deep & <Seek> "Pro" '+ 'VeryLongProviderName'.repeat(8), configured:false, authTypes:['api_key'], models:[], warning:'目录警告'.repeat(60) };
      await run(`fixture.state.catalog=[...structuredClone(fixture.originalCatalog),${JSON.stringify(special)}]`);
      await refresh(`document.querySelectorAll('#provider-cards [data-provider-action]').length === ${catalog.length + 1}`);
      const specialState = await run(`(()=>{const button=[...document.querySelectorAll('#provider-cards [data-provider-action]')].find(item=>item.dataset.providerId.startsWith('special'));const row=button.closest('.provider-row'),br=button.getBoundingClientRect(),rr=row.getBoundingClientRect();return {label:button.getAttribute('aria-label'),injected:document.querySelectorAll('#provider-cards [onclick]').length,buttonRight:br.right,rowRight:rr.right,overflow:document.documentElement.scrollWidth>innerWidth,bodyOverflow:document.querySelector('.settings-body').scrollWidth>document.querySelector('.settings-body').clientWidth}})()`);
      assert.match(specialState.label, /连接 Deep & <Seek> "Pro"/); assert.equal(specialState.injected, 0);
      assert.ok(specialState.buttonRight <= specialState.rowRight); assert.equal(specialState.overflow, false); assert.equal(specialState.bodyOverflow, false);
      await run(`fixture.state.catalog=structuredClone(fixture.originalCatalog)`);
      await refresh(`document.querySelectorAll('#provider-cards [data-provider-action]').length === ${catalog.length}`);

      // Real Tab and Shift+Tab input never leaves a focused action under a sticky region.
      await run(`document.querySelector('.settings-body').scrollTop=0;document.querySelector('#provider-search').focus()`);
      const keyboard = [];
      for (const [key, count] of [['Tab', 9], ['Shift+Tab', 5]]) {
        for (let index = 0; index < count; index++) {
          const modifiers = key === 'Shift+Tab' ? { modifiers: ['shift'] } : {};
          if (key === 'Shift+Tab') win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Shift', modifiers: ['shift'] });
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Tab', ...modifiers });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Tab', ...modifiers });
          if (key === 'Shift+Tab') win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Shift' });
          await settle();
          const state = await run(`(()=>{const active=document.activeElement;if(!active.matches('[data-provider-action]'))return {skip:true};const r=active.getBoundingClientRect(),body=document.querySelector('.settings-body').getBoundingClientRect(),toolbar=document.querySelector('.provider-directory-toolbar').getBoundingClientRect();const stuck=[...document.querySelectorAll('.provider-group-heading')].map(h=>h.getBoundingClientRect()).filter(g=>Math.abs(g.top-toolbar.bottom)<2);const coveredTop=Math.max(toolbar.bottom,...stuck.map(g=>g.bottom));return {id:active.dataset.providerId,top:r.top,bottom:r.bottom,coveredTop,bodyBottom:body.bottom,visible:r.top>=coveredTop-1&&r.bottom<=body.bottom+1}})()`);
          if (!state.skip) { assert.equal(state.visible, true, `${width} ${key} 焦点被遮挡 ${JSON.stringify(state)}`); keyboard.push(state); }
        }
      }

      // Shared settings navigation, close and reopen retain a single usable scroll container.
      await run(`document.querySelector('[data-settings-page="appearance"]').click()`);
      assert.equal(await run(`document.querySelector('#settings-appearance').hidden`), false);
      assert.equal(await run(`document.querySelector('.settings-body').scrollTop`), 0);
      await run(`document.querySelector('[data-settings-page="general"]').click()`);
      assert.equal(await run(`document.querySelector('#settings-general').hidden`), false);
      await run(`document.querySelector('[data-settings-page="providers"]').click()`);
      assert.equal(await run(`document.querySelector('#provider-directory').hidden`), false);
      assert.equal(await run(`document.querySelector('.settings-body').scrollTop`), 0);
      await run(`document.querySelector('#close-settings').click();document.querySelector('#open-settings').click();document.querySelector('[data-settings-page="providers"]').click()`);
      await wait(`document.querySelector('#settings-dialog').open && !document.querySelector('#provider-directory').hidden`);
      const finalState = await run(`(()=>({errors:rendererErrors,overflow:document.documentElement.scrollWidth>innerWidth,bodyCount:document.querySelectorAll('.settings-body').length,providerVisible:!document.querySelector('#provider-directory').hidden}))()`);
      assert.deepEqual(finalState.errors, []); assert.equal(finalState.overflow, false); assert.equal(finalState.bodyCount, 1); assert.equal(finalState.providerVisible, true);
      results.push({ width, height, focusTooltip, ...hover, overflow: finalState.overflow, errors: finalState.errors, scrollStates, keyboardChecks: keyboard.length });
      win.destroy();
    }
    console.log(`PROVIDER_REFRESH_UI_RESULT ${JSON.stringify(results)}`);
  } finally { app.quit(); }
}
void main().catch(error => { console.error(error); app.exit(1); });
