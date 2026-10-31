// Loads the complete production renderer; only the goallead IPC boundary is synthetic.
import { app, BrowserWindow } from 'electron';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { build } from 'esbuild';

const [bug, directory] = process.argv.slice(2);
const root = fileURLToPath(new URL('../../', import.meta.url));
app.setPath('userData', process.env.GOALLEAD_USER_DATA_DIR);
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});
const windows = new Set();
const watchdog = setTimeout(() => { for (const win of windows) win.destroy(); app.exit(1); }, 35000);

const boundary = `
  window.fixture = {
    state: {
      settings: {version:3,agent:{provider:'fixture',model:'one',thinkingLevel:'medium'}},
      catalog: [{id:'fixture',name:'合成供应商',configured:true,authTypes:[],models:[
        {id:'one',name:'Model One',thinkingLevels:['low','medium','high']},
        {id:'two',name:'Model Two',thinkingLevels:['low','medium','high']}
      ]}],
      auth:{state:'idle'},authProvider:null,locked:false,configurationLocked:false,available:true
    },
    project:{id:'11111111-1111-4111-8111-111111111111',name:'合成项目',path:'/synthetic',busy:false},
    calls:[], save:null, holdSave:false, holdProjects:false, projectsWaiting:[], stateReads:0,
    agent:null, failLoad:false, detailReads:0
  };
  window.goallead = {
    getProjects:async()=>{
      const rows=[structuredClone(fixture.project)];
      if(fixture.holdProjects) await new Promise(resolve=>fixture.projectsWaiting.push(resolve));
      return rows;
    },
    getAgentState:async()=>{fixture.stateReads++;return structuredClone(fixture.state)},
    getProject:async()=>({...fixture.project,agents:fixture.agent?[structuredClone(fixture.agent)]:[],messages:[],taskGroups:[]}),
    getAgentDetail:async()=>{fixture.detailReads++;if(fixture.failLoad)throw new Error('合成读取失败');return {agent:structuredClone(fixture.agent),messages:[{role:'assistant',text:'合成恢复消息',at:'2026-10-29T00:00:00.000Z'}],runs:[]}},
    sendAgentMessage:async()=>{throw new Error('合成发送失败')},
    getEvents:async()=>[],
    refreshProviders:async()=>structuredClone(fixture.state),
    selectModel:async settings=>{
      fixture.calls.push(structuredClone(settings));
      if(fixture.holdSave) await new Promise((resolve,reject)=>fixture.save={resolve,reject});
      fixture.state.settings=structuredClone(settings);
      return structuredClone(fixture.state);
    }
  };
  window.rendererErrors=[];
  window.addEventListener('error',event=>rendererErrors.push(event.message));
  window.addEventListener('unhandledrejection',event=>rendererErrors.push(String(event.reason)));
  void 0;
`;

async function main() {
  await app.whenReady();
  const css = await readFile(join(root, 'web/style.css'), 'utf8');
  const html = (await readFile(join(root, 'web/index.html'), 'utf8'))
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, '')
    .replace(/<link\b[^>]*>/g, '')
    .replace('</head>', `<style>${css}</style></head>`);
  const htmlPath = join(directory, 'fixture.html');
  await writeFile(htmlPath, html);
  const bundle = await build({
    entryPoints: [join(root, 'web/app.js')], bundle: true, write: false, format: 'esm',
    plugins: [{ name: 'web-root', setup(builder) {
      builder.onResolve({ filter: /^\// }, args => args.path.startsWith(root) ? undefined : { path: join(root, 'web', args.path) });
    } }],
  });
  const records = [];

  async function scenario(size, name, operation) {
    const win = new BrowserWindow({
      width: size[0], height: size[1], show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false },
    });
    windows.add(win);
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, callback) => callback({ cancel: true }));
    const run = code => win.webContents.executeJavaScript(code);
    const wait = async (condition, label = condition) => {
      const end = Date.now() + 3000;
      while (Date.now() < end) {
        if (await run(condition)) return;
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      throw new Error(`${name}: 等待失败 ${label}; active=${await run('document.activeElement.id||document.activeElement.tagName')}`);
    };
    const click = selector => run(`document.querySelector(${JSON.stringify(selector)}).click()`);
    const key = async keyCode => {
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode });
      await run('new Promise(resolve=>setTimeout(resolve,0))');
    };
    // Hidden windows cannot receive OS focus; dispatch the actual DOM outside-click path.
    const pointer = async selector => {
      await run(`(()=>{const element=document.querySelector(${JSON.stringify(selector)});element.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));element.focus();element.dispatchEvent(new PointerEvent('pointerup',{bubbles:true}));element.click()})()`);
    };
    const record = (suffix, actual, expected) => records.push({ name: `${size.join('×')} ${name}${suffix ? ` ${suffix}` : ''}`, actual, expected });
    try {
      await win.loadFile(htmlPath);
      await run(boundary);
      // This hook only schedules the existing refresh; all rendering and handlers stay production code.
      await run(`(async()=>{${bundle.outputFiles[0].text}\nwindow.dropdownRuntime={refresh};})()`);
      await operation({ run, wait, click, key, pointer, record });
      record('renderer errors', await run('rendererErrors'), []);
    } finally {
      windows.delete(win);
      win.destroy();
    }
  }

  for (const size of [[1500, 960], [1024, 720]]) {
    if (bug === '0028') for (const kind of ['model', 'thinking']) for (const outcome of ['success', 'failure']) {
      await scenario(size, `${kind} ${outcome}`, async ({ run, wait, click, pointer, record }) => {
        await click('#toggle-messages');
        await wait(`document.activeElement.id==='message'`);
        await run('fixture.holdSave=true');
        await click(`#${kind}-trigger`);
        await click(kind === 'model' ? '[data-model="two"]' : '[data-thinking-level="low"]');
        await wait('fixture.calls.length===1 && !!fixture.save');
        await pointer('#message');
        await wait(`document.activeElement.id==='message'`);
        record('外点已关闭菜单', await run(`document.querySelector('#${kind}-popover').hidden`), true);
        await run(outcome === 'success' ? 'fixture.save.resolve()' : `fixture.save.reject(new Error('合成保存失败'))`);
        await wait(`!document.querySelector('#${kind}-trigger').disabled`);
        record('完成后焦点', await run('document.activeElement.id'), 'message');
        record('完成后菜单', await run(`document.querySelector('#${kind}-popover').hidden`), true);
      });
    }
    if (bug === '0029') for (const kind of ['model', 'thinking']) {
      await scenario(size, `设置 ${kind}`, async ({ run, wait, click, record }) => {
        await click('#open-settings');
        await run('fixture.holdSave=true');
        await click(`#agent-${kind}-trigger`);
        await click(kind === 'model' ? '#agent-model-select-option-1' : '#agent-thinking-select-option-0');
        await wait('fixture.calls.length===1 && !!fixture.save');
        record('四入口 disabled', await run(`['agent-model-trigger','agent-thinking-trigger','model-trigger','thinking-trigger'].map(id=>document.getElementById(id).disabled)`), [true, true, true, true]);
        await run('fixture.save.resolve()');
        await wait(`!document.querySelector('#agent-model-trigger').disabled`);
        record('保存所选值', await run(`fixture.state.settings.agent.${kind === 'model' ? 'model' : 'thinkingLevel'}`), kind === 'model' ? 'two' : 'low');
      });
    }
    if (bug === '0030') for (const initial of [true, false]) {
      await scenario(size, `locked ${initial}→${!initial}`, async ({ run, click, key, record }) => {
        await run(`fixture.state.locked=${initial};dropdownRuntime.refresh()`);
        await click('#open-settings');
        await run(`document.querySelector('#setting-send-shortcut').closest('.settings-choice').querySelector('button').focus()`);
        await key('Down');
        record('刷新前选项获焦', await run(`document.activeElement.getAttribute('role')==='option'`), true);
        await run(`fixture.state.locked=${!initial};dropdownRuntime.refresh()`);
        record('刷新后焦点', await run(`(()=>{const element=document.activeElement;return {connected:element.isConnected,usable:element!==document.body&&!element.disabled&&element.getClientRects().length>0}})()`), { connected: true, usable: true });
      });
    }
    if (bug === '0030') for (const kind of ['model', 'thinking']) for (const expanded of [true, false]) {
      await scenario(size, `${kind} trigger focus expanded=${expanded}`, async ({ run, click, record }) => {
        await click('#open-settings');
        if (expanded) await click(`#agent-${kind}-trigger`);
        await run(`document.querySelector('#agent-${kind}-trigger').focus()`);
        record('锁前触发器获焦', await run('document.activeElement.id'), `agent-${kind}-trigger`);
        await run('fixture.state.locked=true;dropdownRuntime.refresh()');
        record('锁后焦点退路', await run(`({focus:document.activeElement.id,disabled:document.querySelector('#agent-${kind}-trigger').disabled,expanded:document.querySelector('#agent-${kind}-trigger').getAttribute('aria-expanded')})`), { focus: 'close-settings', disabled: true, expanded: 'false' });
      });
    }
    if (bug === '0031') for (const event of [{ isComposing: true, keyCode: 13 }, { isComposing: false, keyCode: 229 }, { isComposing: true, keyCode: 229 }]) {
      await scenario(size, `IME ${JSON.stringify(event)}`, async ({ run, wait, click, key, record }) => {
        await click('#open-settings');
        await click('#agent-model-trigger');
        await run(`const search=document.querySelector('#agent-model-select-options input');search.value='Model Two';search.dispatchEvent(new Event('input',{bubbles:true}));search.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true,...${JSON.stringify(event)}}));void 0`);
        // Flush async IPC continuations before observing whether a composition event committed.
        await run('new Promise(resolve=>setTimeout(resolve,0))');
        record('组合态不保存', await run(`({calls:fixture.calls.length,model:fixture.state.settings.agent.model,expanded:document.querySelector('#agent-model-trigger').getAttribute('aria-expanded')})`), { calls: 0, model: 'one', expanded: 'true' });
        await key('Return');
        await wait(`!document.querySelector('#agent-model-trigger').disabled`);
        record('普通 Enter 保存', await run(`({calls:fixture.calls.length,model:fixture.state.settings.agent.model,expanded:document.querySelector('#agent-model-trigger').getAttribute('aria-expanded')})`), { calls: 1, model: 'two', expanded: 'false' });
      });
    }
    if (bug === '0032') for (const [keyName, value] of [['Home', '低'], ['End', '高']]) {
      await scenario(size, keyName, async ({ run, click, key, record }) => {
        await click('#open-settings');
        record('初始思考等级', await run(`document.querySelector('#agent-thinking-select').value`), 'medium');
        await run(`document.querySelector('#agent-thinking-trigger').focus()`);
        await key(keyName);
        record('首尾选项获焦', await run(`({text:document.activeElement.textContent,expanded:document.querySelector('#agent-thinking-trigger').getAttribute('aria-expanded')})`), { text: value, expanded: 'true' });
      });
    }
    if (bug === '0033') await scenario(size, '思考菜单 locked 到达', async ({ run, wait, click, record }) => {
      await click('#toggle-messages');
      await wait(`document.activeElement.id==='message'`);
      await click('#thinking-trigger');
      record('刷新前中选项获焦', await run(`document.activeElement.dataset.thinkingLevel`), 'medium');
      await run('fixture.state.locked=true;fixture.state.configurationLocked=false;dropdownRuntime.refresh()');
      record('锁到达后', await run(`(()=>{const element=document.activeElement;return {menuClosed:document.querySelector('#thinking-popover').hidden,triggerDisabled:document.querySelector('#thinking-trigger').disabled,focusUsable:element!==document.body&&element.isConnected&&!element.disabled&&element.getClientRects().length>0}})()`), { menuClosed: true, triggerDisabled: true, focusUsable: true });
    });
    if (bug === '0078') await scenario(size, '对话错误恢复', async ({ run, wait, click, record }) => {
      await run(`fixture.agent={id:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',projectId:fixture.project.id,title:'合成目标',status:'idle',pid:null,model:{provider:'fixture',model:'one',thinkingLevel:'medium'},action:'等待消息',error:null,exitReason:null,lastRunId:null};fixture.failLoad=true;dropdownRuntime.refresh()`);
      await wait(`!!document.querySelector('[data-agent-chat]')`);
      await click('[data-agent-chat] summary');
      await wait(`document.querySelector('[data-agent-chat-error]').textContent==='合成读取失败'`);
      record('读取失败可见', await run(`({hidden:document.querySelector('[data-agent-chat-error]').hidden,text:document.querySelector('[data-agent-chat-error]').textContent})`), { hidden: false, text: '合成读取失败' });
      await run(`fixture.failLoad=false;dropdownRuntime.refresh()`);
      await wait(`document.querySelector('[data-agent-chat-messages]').textContent.includes('合成恢复消息')`);
      record('成功后清除读取错误', await run(`({hidden:document.querySelector('[data-agent-chat-error]').hidden,text:document.querySelector('[data-agent-chat-error]').textContent})`), { hidden: true, text: '' });
      await run(`(()=>{const input=document.querySelector('[data-agent-chat-input]');input.value='合成补充要求';input.dispatchEvent(new Event('input',{bubbles:true}));document.querySelector('[data-agent-chat-form]').requestSubmit()})()`);
      if (await run("localStorage.getItem('goallead-local-execution-v1')!=='accepted'")) {
        await wait("document.querySelector('#local-execution-dialog').open");
        await run("document.querySelector('#accept-local-execution').click()");
      }
      await wait(`document.querySelector('[data-agent-chat-error]').textContent==='合成发送失败'`);
      await run('dropdownRuntime.refresh()');
      await wait('fixture.detailReads>=3');
      record('重读保留发送错误', await run(`({hidden:document.querySelector('[data-agent-chat-error]').hidden,text:document.querySelector('[data-agent-chat-error]').textContent})`), { hidden: false, text: '合成发送失败' });
    });
    if (bug === '0075') for (const event of [{ isComposing: true, keyCode: 40 }, { isComposing: false, keyCode: 229 }]) {
      await scenario(size, `composer IME ${JSON.stringify(event)}`, async ({ run, click, record }) => {
        await click('#toggle-messages');
        await click('#model-trigger');
        const search = await run(`(()=>{const search=document.querySelector('#model-search');search.focus();const event=new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true,...${JSON.stringify(event)}});search.dispatchEvent(event);return {focus:document.activeElement.id,prevented:event.defaultPrevented,calls:fixture.calls.length}})()`);
        record('搜索组合态', search, { focus: 'model-search', prevented: false, calls: 0 });
        const menu = await run(`(()=>{const option=document.querySelector('[data-model="one"]');option.focus();const event=new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true,...${JSON.stringify(event)}});option.dispatchEvent(event);return {focus:document.activeElement.dataset.model,prevented:event.defaultPrevented,calls:fixture.calls.length}})()`);
        record('菜单组合态', menu, { focus: 'one', prevented: false, calls: 0 });
        await run(`document.querySelector('#model-search').focus()`);
        const normal = await run(`(()=>{const event=new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true,cancelable:true});document.querySelector('#model-search').dispatchEvent(event);return {model:document.activeElement.dataset.model??null,prevented:event.defaultPrevented,keyCode:event.keyCode}})()`);
        record('普通方向键', normal, { model: 'one', prevented: true, keyCode: 0 });
      });
    }
    if (bug === '0034') await scenario(size, '保存与旧轮询交错', async ({ run, wait, click, record }) => {
      await click('#open-settings');
      await run('fixture.holdProjects=true;void dropdownRuntime.refresh();');
      await wait('fixture.projectsWaiting.length===1');
      await click('#agent-model-trigger');
      await click('#agent-model-select-option-1');
      await wait(`fixture.state.settings.agent.model==='two'`);
      record('成功保存后端', await run('fixture.state.settings.agent.model'), 'two');
      await run('fixture.projectsWaiting.shift()()');
      await wait('fixture.projectsWaiting.length===1');
      record('旧轮询后显示', await run(`({select:document.querySelector('#agent-model-select').value,label:document.querySelector('#model-trigger-label').textContent,backend:fixture.state.settings.agent.model})`), { select: 'fixture/two', label: 'Model Two', backend: 'two' });
    });
  }
  console.log(`DROPDOWN_RESULT ${JSON.stringify(records)}`);
}

main().then(() => { clearTimeout(watchdog); app.quit(); }).catch(error => {
  console.error(error);
  clearTimeout(watchdog);
  for (const win of windows) win.destroy();
  app.exit(1);
});
