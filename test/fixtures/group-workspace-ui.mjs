// Production renderer and CSP in real Electron; only the approved IPC API boundary is synthetic.
import { app, BrowserWindow, protocol } from 'electron';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const artifacts = join(root, 'work/group-workspace-ui');
const projectA = '11111111-1111-4111-8111-111111111111';
const projectB = '22222222-2222-4222-8222-222222222222';
const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const taskB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const requestA = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const requestB = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const planId = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const at = '2026-10-31T00:00:00.000Z';
protocol.registerSchemesAsPrivileged([{ scheme: 'goallead', privileges: { standard: true, secure: true } }]);
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
app.on('window-all-closed', () => {});

function task(id, title, pendingRequest = null) {
  return { id, projectId: projectA, title, model: { provider: 'fixture', model: 'one', thinkingLevel: 'medium' },
    status: 'idle', generation: 1, pid: 40000, lastRunId: null, action: '实际 Agent 状态', error: null,
    exitReason: null, createdAt: at, updatedAt: at, latestRun: null, pendingPlan: null, pendingRequest };
}
const inputRequest = { requestId: requestA, kind: 'input', prompt: '请补充公开资料范围 <范围>', options: [] };
const questionsRequest = { requestId: requestA, kind: 'questions', prompt: '需要确认资料范围与交付方式', options: [], questions: [
  { id: 'scope', prompt: '哪些公开来源可以纳入比较？', description: '你已说明只使用公开资料，这里只确认具体范围。', required: true, placeholder: '补充来源或排除范围', options: [
    { id: 'official', label: '仅官方网站', description: '来源清楚，便于逐项核对。', recommended: true },
    { id: 'public', label: '全部公开来源', description: '包括公开报道与第三方资料。' }] },
  { id: 'delivery', prompt: '结果需要怎样呈现？', required: true, placeholder: '例如：列出价格、日期和来源链接', options: [] },
  { id: 'extra', prompt: '还有需要注意的吗？', required: false, options: [] },
] };
const seed = {
  projects: [{ id: projectA, name: '合成项目 A', path: '/synthetic/a', createdAt: at, busy: false },
    { id: projectB, name: '合成项目 B', path: '/synthetic/b', createdAt: at, busy: false }],
  tasks: [task(taskA, '公开价格 <img src=x onerror="window.injected=1">', inputRequest), task(taskB, '资料汇总')],
  conversation: [
    { id: '10000000-0000-4000-8000-000000000001', taskId: taskA, taskTitle: '公开价格', role: 'user', text: '用户 <img src=x onerror="window.injected=1">', at, runId: null, senderAgentId: null },
    { id: '10000000-0000-4000-8000-000000000002', taskId: taskB, taskTitle: '资料汇总', role: 'assistant', text: 'Assistant & 实际回复', at: '2026-10-31T00:00:01.000Z', runId: null, senderAgentId: null },
    { id: '10000000-0000-4000-8000-000000000003', taskId: taskA, taskTitle: '公开价格', role: 'system', text: '系统反馈 <script>window.injected=2</script>', at: '2026-10-31T00:00:02.000Z', runId: null, senderAgentId: null },
  ],
};

const boundary = `
window.fixture={...${JSON.stringify(seed)},calls:[],reads:0,failSend:false,failRequest:false,holdRequest:false,releaseRequest:null,failRead:false,holdRead:false,releaseRead:null,
state:{settings:{version:3,agent:{provider:'fixture',model:'one',thinkingLevel:'medium'},timeoutMinutes:5,maxTurns:16},catalog:[{id:'fixture',name:'合成供应商',configured:true,authTypes:[],models:[{id:'one',name:'合成模型',thinkingLevels:['medium']}]}],auth:{state:'idle'},authProvider:null,locked:false,configurationLocked:false,available:true}};
window.goallead={
getProjects:async()=>structuredClone(fixture.projects),
getAgentState:async()=>structuredClone(fixture.state),
getProject:async id=>{fixture.reads++;if(fixture.holdRead)await new Promise(resolve=>fixture.releaseRead=resolve);if(fixture.failRead)throw new Error('合成项目读取失败');const p=fixture.projects.find(p=>p.id===id);const tasks=fixture.tasks.filter(t=>t.projectId===id);return {...p,agents:structuredClone(tasks),tasks:structuredClone(tasks),messages:[{role:'system',text:'旧 manager 消息不得显示',at:'${at}'}],taskGroups:[],conversation:structuredClone(id==='${projectA}'?fixture.conversation:[])}},
getEvents:async()=>[],
getAgentDetail:async({agentId})=>({agent:structuredClone(fixture.tasks.find(t=>t.id===agentId)),messages:[],runs:[]}),
createAgent:async input=>{fixture.calls.push({method:'create',input:structuredClone(input)});const n=fixture.calls.filter(c=>c.method==='create').length;const id='99999999-9999-4999-8999-'+String(n).padStart(12,'0');const t={...structuredClone(fixture.tasks[0]||${JSON.stringify(task(taskA, 'new'))}),id,projectId:input.id,title:input.title,pendingRequest:null,pendingPlan:null};fixture.tasks.push(t);return structuredClone(t)},
sendAgentMessage:async input=>{fixture.calls.push({method:'send',input:structuredClone(input)});if(fixture.failSend)throw new Error('合成首次发送失败');return {runId:'77777777-7777-4777-8777-777777777777'}},
deleteAgent:async input=>{fixture.calls.push({method:'delete-agent',input:structuredClone(input)});const idx=fixture.tasks.findIndex(task=>task.id===input.agentId&&task.projectId===input.id);if(idx<0)throw new Error('找不到该任务');if(fixture.tasks[idx].pid!==null)throw new Error('请先退出 Agent 进程');fixture.tasks.splice(idx,1);fixture.conversation=fixture.conversation.filter(message=>message.taskId!==input.agentId);},
respondToRequest:async input=>{fixture.calls.push({method:'request',input:structuredClone(input)});if(fixture.holdRequest)await new Promise(resolve=>fixture.releaseRequest=resolve);if(fixture.failRequest)throw new Error('合成人工响应失败');const task=fixture.tasks.find(t=>t.id===input.agentId);if(task.pendingRequest?.requestId===input.requestId)task.pendingRequest=null},
respondToPlan:async input=>{fixture.calls.push({method:'plan',input:structuredClone(input)});fixture.tasks.find(t=>t.id===input.agentId).pendingPlan=null},
refreshProviders:async()=>structuredClone(fixture.state),
};
window.rendererErrors=[];window.addEventListener('error',e=>rendererErrors.push(e.message));window.addEventListener('unhandledrejection',e=>rendererErrors.push(String(e.reason)));
`;

async function main() {
  await app.whenReady();
  await mkdir(artifacts, { recursive: true });
  const allowed = new Set(['index.html', 'app.js', 'settings.js', 'provider-list.js', 'agent-conversations.js', 'icons.js', 'style.css', 'favicon.svg', 'workspace.js']);
  protocol.handle('goallead', async request => {
    const url = new URL(request.url), name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.host !== 'app' || !allowed.has(name)) return new Response('Not found', { status: 404 });
    let content = await readFile(join(root, 'web', name));
    if (name === 'index.html') content = Buffer.from(content.toString().replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, ''));
    const type = name.endsWith('.html') ? 'text/html' : name.endsWith('.css') ? 'text/css' : name.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript';
    return new Response(content, { headers: { 'Content-Type': `${type}; charset=utf-8`,
      'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'" } });
  });
  const results = [];
  async function scenario(size, name, operation, empty = false) {
    const [width, height] = size;
    const win = new BrowserWindow({ width, height, useContentSize: true, show: false,
      webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false } });
    win.webContents.session.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (_details, callback) => callback({ cancel: true }));
    const run = code => win.webContents.executeJavaScript(code);
    const record = { width, height, name, screenshots: [], rendererErrors: [] };
    const wait = async condition => {
      const end = Date.now() + 3500;
      while (Date.now() < end) { if (await run(condition)) return; await new Promise(resolve => setTimeout(resolve, 20)); }
      throw new Error(`等待失败：${condition}; UI=${JSON.stringify(await run("({dialogs:[...document.querySelectorAll('dialog[open]')].map(e=>e.id),calls:fixture.calls,submitDisabled:document.querySelector('#request-submit')?.disabled,input:document.querySelector('#request-input')?.value,error:document.querySelector('#request-error')?.textContent})"))}`);
    };
    const click = selector => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||!e.getClientRects().length||getComputedStyle(e).visibility==='hidden'||e.disabled)throw new Error('操作入口不可见或不可用：'+${JSON.stringify(selector)});e.click()})()`);
    const type = (selector, text) => run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.focus();e.value=${JSON.stringify(text)};e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const showTasks = async () => {
      if (width <= 1100 && !await run("document.querySelector('#workspace-tasks').getClientRects().length>0")) await click('#toggle-workspace-tasks');
    };
    const poll = async () => {
      const before = await run('fixture.reads');
      await run("window.dispatchEvent(new Event('focus'))");
      await wait(`fixture.reads>${before}`);
      await run('new Promise(resolve=>setTimeout(resolve,40))');
    };
    const capture = async (state, verify = true) => {
      await run('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>setTimeout(resolve,80))))');
      const path = join(artifacts, `${width}-${name}-${state}.png`);
      await writeFile(path, (await win.webContents.capturePage()).toPNG());
      record.screenshots.push(path);
      if (verify) await noOverflow();
    };
    const noOverflow = async () => {
      const geometry = await run(`(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,dialogs:[...document.querySelectorAll('dialog[open]')].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,overflow:e.scrollWidth>e.clientWidth}})}))()`);
      assert.equal(geometry.width, width); assert.equal(geometry.height, height);
      assert.equal(geometry.overflow, false, JSON.stringify(geometry));
      for (const dialog of geometry.dialogs) { assert.equal(dialog.overflow, false, JSON.stringify(geometry)); assert.ok(dialog.left>=0&&dialog.right<=geometry.width&&dialog.top>=0&&dialog.bottom<=geometry.height, JSON.stringify(geometry)); }
    };
    try {
      await win.loadURL('goallead://app/');
      await run('localStorage.clear()');
      await run(boundary);
      if (empty) await run('fixture.tasks=[];fixture.conversation=[]');
      if (name.startsWith('dynamic-')) await run(`fixture.tasks[0].title='比较三款降噪耳机的公开价格';fixture.conversation[0].text='比较三款降噪耳机的价格与续航，只使用公开资料，结果请保留来源链接。';fixture.conversation[2].role='assistant';fixture.conversation[2].text='已明确比较目标。我会先核对资料范围与交付方式，再开始查找。';`);
      await run("import('goallead://app/app.js').then(()=>undefined)");
      assert.equal(await run("!!document.querySelector('#workspace-chat')"), true, '缺少群聊工作区');
      await wait("document.querySelector('#project-switcher-name').textContent==='合成项目 A'");
      await operation({ run, wait, click, type, poll, capture, noOverflow, showTasks, win });
      await noOverflow();
      record.rendererErrors = await run('rendererErrors');
    } catch (error) { record.error = error.stack; await capture('failure', false); record.rendererErrors = await run('window.rendererErrors||[]'); }
    finally { win.destroy(); }
    results.push(record);
  }

  for (const size of [[1500, 960], [1024, 720]]) {
    await scenario(size, 'dynamic-other-labels', async ({ run, click, poll, capture, showTasks }) => {
      for (const [variantIndex, label] of ['其他', '其它（请补充）', '其他(请注明)', 'Other (please specify)', 'CUSTOM (please describe)', '其他（自行填写）', '其他（请具体说明）', 'Other (please describe your answer)', '其它（请填写具体来源，例如官网/报告）', '其他（可填写具体来源）', '其他（输入自己的答案）'].entries()) {
        const request = { requestId: crypto.randomUUID(), kind: 'questions', prompt: '确认来源范围', options: [], questions: [
          { id: 'sources', prompt: '可使用哪些资料？', required: true, options: [
            { id: 'official', label: '官方网站' }, { id: 'public', label: '其他公开资料' },
            { id: 'research', label: ['其他（公开研究资料）', '其他（可公开研究资料）', 'Other (public documents)', 'Custom (published reports)', '其他（说明文档）', '其他（自定义模板）', 'Other (write access)'][variantIndex % 7] }, { id: 'english', label: 'Other public documents' },
            { id: 'fallback', label },
          ] },
        ] };
        await run(`fixture.tasks[0].pendingRequest=${JSON.stringify(request)}`); await poll(); await showTasks();
        await click(`#workspace-pending [data-task-id="${taskA}"]`);
        assert.equal(await run("document.querySelectorAll('[data-request-option]').length"), 5, `模型选项应完整保留：${label}`);
        assert.equal(await run("document.querySelectorAll('.request-other textarea').length"), 1);
        assert.equal(await run("document.querySelectorAll('.request-other .request-option-number').length"), 0, '填写入口不是另一个编号Other选项');
        assert.equal(await run("document.querySelector('.request-other textarea').placeholder"), '或自行填写答案');
        assert.deepEqual(await run("[...document.querySelectorAll('[data-request-option]')].map(e=>e.value)"), ['official','public','research','english','fallback']);
        await click('#close-task-request');
      }
      await showTasks(); await click(`#workspace-pending [data-task-id="${taskA}"]`); await capture('variants');
    });

    await scenario(size, 'dynamic-answer-list', async ({ run, wait, click, type, poll, capture, showTasks, win }) => {
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ ...questionsRequest, questions: [{ id: 'topic', prompt: '需要收集哪些资料？', required: true, options: [], placeholder: '填写具体主题、关键词或字段范围', inputReason: '具体主题只能由用户提供' }, { ...questionsRequest.questions[0], options: [...questionsRequest.questions[0].options, { id: 'archive', label: '其他公开资料', description: '公开行业报告与第三方研究。' }, { id: 'other', label: '其他', description: '请在最后补充具体范围' }] }, { id: 'format', prompt: '希望以什么形式交付？', required: true, options: [{ id: 'summary', label: '结构化摘要' }, { id: 'table', label: '表格清单' }, { id: 'raw', label: '原始资料与链接' }, { id: 'other', label: '其他' }] }] })}`); await poll(); await showTasks();
      await click(`#workspace-pending [data-task-id="${taskA}"]`);
      assert.deepEqual(await run("[...document.querySelectorAll('[data-question-id]')].map(e=>e.dataset.questionId)"), ['topic','scope','format']);
      await type('[data-question-id="topic"] textarea', '降噪耳机公开价格');
      await click('[data-question-id="format"] [data-request-option][value="table"]');
      const textarea = '[data-question-id="scope"] textarea';
      const option = id => `[data-question-id="scope"] [data-request-option][value="${id}"]`;
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] textarea').length"), 1);
      assert.equal(await run("document.querySelectorAll('[data-request-clear]').length"), 0);
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] [data-request-option]:checked').length"), 0, '推荐不得预选');
      const rows = await run("[...document.querySelectorAll('[data-question-id=scope] .request-option-row, [data-question-id=scope] .request-other')].map(e=>{const r=e.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}})");
      assert.equal(rows.length, 5, 'BUG-0035：保留4项预设，末尾只有一个非编号填写入口');
      assert.equal(await run("document.querySelectorAll('[data-request-option][value=archive]').length"), 1);
      assert.equal(await run("document.querySelectorAll('[data-request-option][value=other]').length"), 2, '原始Other选项属于各自问题，不能删除');
      assert.equal(await run("document.querySelectorAll('.request-other .request-option-number').length"), 0);
      assert.equal(await run("getComputedStyle(document.querySelector('.request-other')).borderTopWidth"), '0px');
      assert.equal(await run("[...document.querySelectorAll('textarea')].every(e=>getComputedStyle(e).resize==='none')"), true, 'BUG-0036：所有填写框均无手动拖拽手柄');
      assert.equal(await run("CSS.supports('field-sizing','content')"), true);

      assert.ok(rows.every((row,index)=>index===0||row.top>=rows[index-1].bottom), '预设答案逐行排列，其他输入在最后');
      assert.ok(rows.every(row=>row.left===rows[0].left&&row.right===rows[0].right));
      await type(textarea, '自定义公开来源'); await click(option('official'));
      assert.equal(await run(`document.querySelector('${textarea}').value`), '', '选择预设答案切换当前答案');
      await run(`document.querySelector('${option('official')}').focus()`);
      win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Down' });
      win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Down' });
      await wait("document.querySelector('[data-request-option][value=public]').checked");
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] [data-request-option]:checked').length"), 1);
      await capture('selected');
      await type(textarea, '仅收集公开文档，排除凭证'); await poll();
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] [data-request-option]:checked').length"), 0, '填写其他即切换到自定义回答');
      assert.equal(await run('document.activeElement.dataset.questionText'), 'scope');
      const shortHeight = await run(`document.querySelector('${textarea}').clientHeight`);
      const longDraft = Array.from({ length: 20 }, (_, i) => `第${i+1}行补充内容`).join('\n');
      await type(textarea, longDraft); await poll();
      assert.ok(await run(`document.querySelector('${textarea}').clientHeight`)>shortHeight, '输入随内容自动增高');
      assert.ok(await run(`document.querySelector('${textarea}').clientHeight`)<=160, '超过上限在输入框内滚动');
      await click('#close-task-request'); await showTasks(); await click(`#workspace-pending [data-task-id="${taskA}"]`);
      assert.equal(await run(`document.querySelector('${textarea}').value`), longDraft, '恢复完整长草稿');
      assert.ok(await run(`document.querySelector('${textarea}').clientHeight`)>shortHeight);
      await type(textarea, '仅收集公开文档，排除凭证');
      await capture('custom');
      await run("localStorage.setItem('goallead-local-execution-v1','accepted')"); await click('#request-submit');
      await wait("!document.querySelector('#task-request-dialog').open");
      assert.deepEqual(await run('fixture.calls.at(-1).input.answer'), { answers: [{ questionId: 'topic', text: '降噪耳机公开价格' }, { questionId: 'scope', text: '仅收集公开文档，排除凭证' }, { questionId: 'format', optionId: 'table' }] });
    });

    await scenario(size, 'dynamic-questions', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      const open = async id => { await showTasks(); await click(`#workspace-pending [data-task-id="${id}"]`); await wait("document.querySelector('#task-request-dialog').open"); };
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ ...questionsRequest, questions: [questionsRequest.questions[1], questionsRequest.questions[0], questionsRequest.questions[2]] })};fixture.tasks[1].pendingRequest=${JSON.stringify({ ...questionsRequest, requestId: requestB, prompt: '确认汇总内容', questions: [{ id: 'audience', prompt: '这份汇总给谁阅读？', required: true, placeholder: '读者与用途', options: [{ id: 'team', label: '项目成员' }, { id: 'client', label: '客户' }] }] })}`); await poll();
      await run('fixture.tasks[0].title=fixture.conversation[0].text'); await poll();
      await open(taskA);
      assert.equal(await run("document.querySelector('#request-title').textContent"), '需要你处理');
      assert.match(await run("document.querySelector('#request-context').textContent"), /比较三款降噪耳机/);
      assert.doesNotMatch(await run("document.querySelector('#request-context').textContent"), /Assistant & 实际回复/);
      assert.equal(await run("document.querySelector('#request-context .request-task-source')===null"), true, 'BUG-0032：同文标题不能重复展示');
      const conversation = await run('structuredClone(fixture.conversation)');
      await run('fixture.conversation=[]'); await poll();
      assert.match(await run("document.querySelector('#request-context .request-task-source').textContent"), /比较三款降噪耳机/);
      assert.match(await run("document.querySelector('#request-context').textContent"), /暂无任务对话记录/);
      await run(`fixture.conversation=${JSON.stringify(conversation)};fixture.tasks[0].title='耳机价格对比'`); await poll();
      assert.equal(await run("document.querySelector('#request-context .request-task-source').textContent"), '耳机价格对比', '不同标题须保留');
      await run('fixture.tasks[0].title=fixture.conversation[0].text'); await poll();
      assert.equal(await run("document.querySelectorAll('[data-question-id]').length"), 3);
      assert.deepEqual(await run("[...document.querySelectorAll('[data-question-id]')].map(e=>e.dataset.questionId)"), ['delivery','scope','extra'], '按 Agent 给出的顺序呈现混合问题，答案按身份关联');
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] .request-other textarea').length"), 1);
      assert.equal(await run("document.querySelectorAll('[data-question-id=scope] input[type=radio]').length"), 2);
      assert.equal(await run("document.querySelectorAll('[data-request-option]:checked').length"), 0, '推荐项不得预选');
      assert.match(await run("document.querySelector('#request-content').textContent"), /推荐[\s\S]*来源清楚/);
      assert.equal(await run("document.querySelector('#request-submit').disabled"), true);
      assert.equal(await run("(()=>{const r=document.querySelector('#request-submit').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()"), true, '长问答仍须能看见提交操作');
      await click('[data-question-id="scope"] [data-request-option][value="official"]');
      assert.equal(await run("document.querySelector('#request-submit').disabled"), false, '只回答一题也可以继续澄清');
      await type('[data-question-id="scope"] textarea', '仅官方网站\n排除登录后内容');
      await type('[data-question-id="delivery"] textarea', '  \n ');
      assert.equal(await run("document.querySelector('#request-submit').disabled"), false, '其他题空白不阻塞已有有效回答');
      await type('[data-question-id="delivery"] textarea', ' 表格并附来源链接 ');
      await run("document.querySelector('[data-question-id=delivery] textarea').setSelectionRange(3,6)");
      await poll();
      assert.deepEqual(await run("(()=>{const e=document.activeElement;return [e.dataset.questionText,e.selectionStart,e.selectionEnd,e.value]})()"), ['delivery', 3, 6, ' 表格并附来源链接 ']);
      await run("document.querySelector('.request-fields').scrollTop=0");
      await capture('answered');
      await run("document.querySelector('.request-fields').scrollTop=document.querySelector('.request-fields').scrollHeight");
      await capture('remaining-question');
      await click('[data-request-later]');
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), false);
      assert.equal(await run('fixture.calls.length'), 0, '稍后处理不发送响应');
      assert.equal(await run('fixture.tasks.filter(t=>t.pendingRequest).length'), 2, '稍后处理保留待办');
      await open(taskB);
      assert.match(await run("document.querySelector('#request-content').textContent"), /这份汇总给谁阅读/);
      await type('[data-question-id="audience"] textarea', '管理层');
      await click('[data-question-id="audience"] [data-request-option][value="team"]');
      assert.equal(await run("document.querySelector('[data-question-id=audience] textarea').value"), '');
      await type('[data-question-id="audience"] textarea', '管理层');
      assert.equal(await run("document.querySelectorAll('[data-request-option]:checked').length"), 0);
      assert.equal(await run("document.querySelector('[data-question-id=audience] textarea').value"), '管理层', '建议填入后仍可自由编辑');
      await click('#close-task-request'); await open(taskA);
      assert.equal(await run("document.querySelector('[data-question-id=delivery] textarea').value"), ' 表格并附来源链接 ');
      await run("localStorage.setItem('goallead-local-execution-v1','accepted');fixture.failRequest=true");
      await click('#request-submit'); await wait("!document.querySelector('#request-error').hidden");
      await capture('failed');
      assert.equal(await run("document.querySelector('[data-question-id=delivery] textarea').value"), ' 表格并附来源链接 ');
      await run("fixture.failRequest=false;fixture.tasks[0].status='running';fixture.holdRequest=true"); await click('#request-submit');
      await wait('!!fixture.releaseRequest');
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ requestId: '12121212-1212-4121-8121-121212121212', kind: 'questions', prompt: '继续确认最后一个细节', options: [], questions: [{ id: 'deadline', prompt: '什么时候需要结果？', required: false, placeholder: '例如今天下午', options: [{ id: 'today', label: '今天' }, { id: 'week', label: '本周内' }] }] })}`); await poll();
      await run('fixture.holdRequest=false;fixture.releaseRequest()'); await poll();
      await wait("document.querySelector('#task-request-dialog').open && document.querySelector('[data-question-id=deadline]')");
      assert.deepEqual(await run("fixture.calls.at(-1).input"), { id: projectA, agentId: taskA, requestId: requestA, answer: { answers: [{ questionId: 'delivery', text: '表格并附来源链接' }, { questionId: 'scope', text: '仅官方网站\n排除登录后内容' }] } });
      assert.match(await run("document.querySelector('#request-content').textContent"), /什么时候需要结果/);
      assert.match(await run("document.querySelector('#request-context').textContent"), /本轮澄清[\s\S]*表格并附来源链接[\s\S]*仅官方网站/);
      await capture('continuing');
      await run("document.querySelector('#request-context').scrollTop=160");
      const previousScroll = await run("document.querySelector('#request-context').scrollTop");
      assert.ok(previousScroll > 0, '上下文需要具有可滚动内容');
      await run("fixture.tasks[0].action='Agent 更新当前步骤'"); await poll();
      assert.equal(await run("document.querySelector('#request-context').scrollTop"), previousScroll, '轮询更新左侧状态时保留阅读位置');
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), true, '下一轮问题沿用同一个人工处理窗口');
      assert.match(await run("document.querySelector('#request-content').textContent"), /什么时候需要结果/);
      assert.match(await run("document.querySelector('#request-context').textContent"), /表格并附来源链接/);
      await capture('follow-up');
      await click('#close-task-request'); await run("fixture.tasks[0].status='idle';fixture.tasks[0].pendingRequest=null");
      await open(taskB); assert.equal(await run("document.querySelector('[data-question-id=audience] textarea').value"), '管理层');
      await click('#request-submit'); await wait("!document.querySelector('#task-request-dialog').open");
      assert.deepEqual(await run("fixture.calls.at(-1).input.answer"), { answers: [{ questionId: 'audience', text: '管理层' }] });
    });


    await scenario(size, 'submitted-while-closed', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      await run("fixture.tasks[0].status='running';fixture.holdRequest=true;localStorage.setItem('goallead-local-execution-v1','accepted')");
      await showTasks(); await click('#workspace-pending [data-task-id="' + taskA + '"]');
      await type('#request-input', '先收集公开资料，之后再确认细节');
      await click('#request-submit'); await wait('!!fixture.releaseRequest');
      await click('[data-request-later]');
      await wait("!document.querySelector('#task-request-dialog').open");
      await run('new Promise(resolve=>setTimeout(resolve,40))');
      await run("fixture.holdRequest=false;fixture.releaseRequest()"); await poll();
      assert.deepEqual(await run("fixture.calls.at(-1).input.answer"), { text: '先收集公开资料，之后再确认细节' });
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), false, '主动关闭仍应保持关闭');
      await run('fixture.tasks[0].pendingRequest=' + JSON.stringify({ requestId: requestB, kind: 'input', prompt: '下一轮需要确认什么？', options: [] })); await poll();
      await showTasks(); await click('#workspace-pending [data-task-id="' + taskA + '"]');
      assert.match(await run("document.querySelector('#request-content').textContent"), /下一轮需要确认什么/);
      assert.match(await run("document.querySelector('#request-context').textContent"), /本轮澄清[\s\S]*先收集公开资料，之后再确认细节/, '后端成功但提交期间关闭窗口，已答内容仍应记录');
      await capture('reopened-with-answer');
    });

    await scenario(size, 'continuing-before-next-question', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      await run("fixture.tasks[0].status='running';localStorage.setItem('goallead-local-execution-v1','accepted')");
      await showTasks(); await click('#workspace-pending [data-task-id="' + taskA + '"]');
      await type('#request-input', '先明确公开来源');
      await click('#request-submit');
      await wait("document.querySelector('#task-request-dialog').open && !!document.querySelector('[data-request-continuing]')");
      assert.match(await run("document.querySelector('#request-content').textContent"), /Agent 正在继续处理/);
      assert.match(await run("document.querySelector('#request-context').textContent"), /先明确公开来源/);
      await capture('processing');
      await poll();
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), true, '没有下一轮问题时也不可自动关窗');
      assert.ok(await run("!!document.querySelector('[data-request-continuing]')"));
      await run('fixture.tasks[0].pendingRequest=' + JSON.stringify({ requestId: requestB, kind: 'input', prompt: '继续明确时间范围', options: [] })); await poll();
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), true);
      assert.match(await run("document.querySelector('#request-content').textContent"), /继续明确时间范围/);
      await capture('next-question');
      await run("fixture.tasks[0].status='idle';fixture.tasks[0].pendingRequest=null"); await poll();
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), false, '任务完成后窗口应自动结束');
    });


    await scenario(size, 'delete-task-card', async ({ run, wait, click, poll, capture }) => {
      await run("fixture.tasks[0].pid=null;fixture.tasks[0].status='exited';fixture.tasks[1].status='running';fixture.confirmDeletes=false;window.confirm=text=>{fixture.confirmPrompt=text;return fixture.confirmDeletes};undefined");
      await poll(); await click('#nav-cards');
      const deleteA = '[data-agent-id="' + taskA + '"] [data-agent-action="delete"]';
      const deleteB = '[data-agent-id="' + taskB + '"] [data-agent-action="delete"]';
      assert.equal(await run('!!document.querySelector(' + JSON.stringify(deleteA) + ')'), true, '结束的任务卡片应提供删除入口');
      assert.equal(await run('document.querySelector(' + JSON.stringify(deleteA) + ').disabled'), false);
      assert.equal(await run('document.querySelector(' + JSON.stringify(deleteB) + ').disabled'), true, '活动任务不能删除');
      await click(deleteA);
      assert.equal(await run('fixture.tasks.length'), 2, '取消确认不得删除');
      assert.equal(await run("fixture.calls.filter(c=>c.method==='delete-agent').length"), 0);
      await run('fixture.confirmDeletes=true'); await click(deleteA);
      await wait('fixture.tasks.length===1'); await poll();
      assert.match(await run('fixture.confirmPrompt'), /消息|记录/);
      assert.equal(await run("fixture.calls.filter(c=>c.method==='delete-agent').length"), 1);
      assert.equal(await run('!!document.querySelector(' + JSON.stringify('[data-agent-id="' + taskA + '"]') + ')'), false);
      assert.equal(await run('!!document.querySelector(' + JSON.stringify('[data-agent-id="' + taskB + '"]') + ')'), true);
      assert.equal(await run('fixture.conversation.some(m=>m.taskId===' + JSON.stringify(taskA) + ')'), false);
      await capture('deleted');
    });


    await scenario(size, 'delete-failed-new-task-then-recreate', async ({ run, wait, click, type, poll, capture }) => {
      await run("localStorage.setItem('goallead-local-execution-v1','accepted');fixture.failSend=true");
      await type('#message', '失败任务删除后仍保留的新目标');
      await click('#send');
      await wait("fixture.calls.filter(c=>c.method==='send').length===1 && !document.querySelector('#send').disabled");
      assert.equal(await run("fixture.calls.filter(c=>c.method==='create').length"), 1);
      const deletedId = await run("fixture.calls.find(c=>c.method==='send').input.agentId");
      await run("fixture.tasks.find(t=>t.id===" + JSON.stringify(deletedId) + ").pid=null;fixture.tasks.find(t=>t.id===" + JSON.stringify(deletedId) + ").status='exited';window.confirm=()=>true;undefined");
      await poll(); await click('#nav-cards');
      await click('[data-agent-id="' + deletedId + '"] [data-agent-action="delete"]');
      await wait("!fixture.tasks.some(t=>t.id===" + JSON.stringify(deletedId) + ")");
      await poll();
      await click('#nav-chat');
      assert.equal(await run("document.querySelector('#message').value"), '失败任务删除后仍保留的新目标');
      await run('fixture.failSend=false');
      await click('#send');
      await wait("fixture.calls.filter(c=>c.method==='create').length===2 && fixture.calls.filter(c=>c.method==='send').length===2");
      const recreatedId = await run("fixture.calls.filter(c=>c.method==='send')[1].input.agentId");
      assert.notEqual(recreatedId, deletedId, '不能继续把消息发往已删除的 Agent ID');
      assert.equal(await run("fixture.calls.filter(c=>c.method==='send')[1].input.text"), '失败任务删除后仍保留的新目标');
      await wait("document.querySelector('#message').value===''");
      await capture('new-task-success');
    });

    await scenario(size, 'delete-card-keyboard-focus', async ({ run, wait, click, poll, capture }) => {
      await run("fixture.tasks.forEach(task=>{task.pid=null;task.status='exited'});window.confirm=()=>true;undefined");
      await poll(); await click('#nav-cards');
      const deleteA = '[data-agent-id="' + taskA + '"] [data-agent-action="delete"]';
      await run('document.querySelector(' + JSON.stringify(deleteA) + ').focus();undefined');
      assert.equal(await run("document.activeElement.dataset.agentAction"), 'delete');
      await click(deleteA);
      await wait('fixture.tasks.length===1'); await poll();
      assert.equal(await run("document.activeElement.closest('[data-agent-id]')?.dataset.agentId"), taskB, '删除后焦点应移到剩余卡片');
      assert.equal(await run("document.activeElement.dataset.agentAction"), 'message', '剩余卡片标题可继续用键盘操作');
      await capture('next-card-focused');
      await click('[data-agent-id="' + taskB + '"] [data-agent-action="delete"]');
      await wait('fixture.tasks.length===0'); await poll();
      assert.equal(await run("document.activeElement.id"), 'nav-cards', '删除最后一张卡片后焦点应回到可用的卡片导航');
      await capture('empty-focused');
    });

    await scenario(size, 'partial-clarification', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ ...questionsRequest, questions: questionsRequest.questions.map(q => ({ ...q, required: true })) })}`); await poll(); await showTasks();
      await click(`#workspace-pending [data-task-id="${taskA}"]`);
      assert.equal(await run("document.querySelector('#request-submit').disabled"), true, '全空不可提交');
      await type('[data-question-id="scope"] textarea', '   ');
      assert.equal(await run("document.querySelector('#request-submit').disabled"), true, '全空白不可提交');
      await type('[data-question-id="scope"] textarea', '只看公开网页，其他还没想好，请继续帮我明确');
      assert.equal(await run("document.querySelector('#request-submit').disabled"), false, '三题都标记关键时仍可只答一题');
      assert.doesNotMatch(await run("document.querySelector('#request-content').textContent"), /必答/);
      await capture('one-answer');
      await run("localStorage.setItem('goallead-local-execution-v1','accepted')");
      await click('#request-submit'); await wait("!document.querySelector('#task-request-dialog').open");
      assert.deepEqual(await run("fixture.calls.at(-1).input.answer"), { answers: [{ questionId: 'scope', text: '只看公开网页，其他还没想好，请继续帮我明确' }] });
    });

    await scenario(size, 'dynamic-identity', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify(questionsRequest)}`); await poll(); await showTasks();
      await click(`#workspace-pending [data-task-id="${taskA}"]`);
      await type('[data-question-id="scope"] textarea', '自定义公开来源');
      await type('[data-question-id="delivery"] textarea', '清单');
      await click('#request-submit'); await wait("document.querySelector('#local-execution-dialog').open");
      await run(`fixture.tasks[0].pendingRequest.requestId='ffffffff-ffff-4fff-8fff-ffffffffffff'`); await poll();
      await click('#accept-local-execution');
      await wait("!document.querySelector('#local-execution-dialog').open");
      assert.equal(await run("fixture.calls.filter(c=>c.method==='request').length"), 0, '授权期间更换身份不得提交旧草稿');
      assert.equal(await run("document.querySelector('[data-question-id=scope] textarea').value"), '');
      assert.equal(await run("document.querySelector('#request-submit').disabled"), true);
      await capture('new-request');
      await run(`fixture.tasks[0].pendingRequest.requestId='${requestA}'`); await poll();
      assert.equal(await run("document.querySelector('[data-question-id=scope] textarea').value"), '自定义公开来源');
      await run('fixture.holdRequest=true'); await click('#request-submit'); await wait('!!fixture.releaseRequest');
      await run(`fixture.tasks[0].pendingRequest.requestId='${requestB}'`); await poll();
      await type('[data-question-id="scope"] textarea', '下一轮草稿');
      await run('fixture.holdRequest=false;fixture.releaseRequest()'); await poll();
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), true, '迟到响应不能关闭新身份的请求');
      assert.equal(await run("document.querySelector('[data-question-id=scope] textarea').value"), '下一轮草稿');
      await capture('late-response');
      await run(`fixture.tasks[0].pendingRequest=null`); await poll();
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), false);
    });

    await scenario(size, 'authorization-retry', async ({ run, wait, click, type, capture }) => {
      assert.equal(await run("document.querySelector('#send').disabled"), true);
      await type('#message', '在公开合成页面核对价格');
      await click('#send');
      await wait("document.querySelector('#local-execution-dialog').open");
      assert.deepEqual(await run('fixture.calls'), [], '同意前不能创建任务或执行');
      const disclosure = await run("document.querySelector('#local-execution-dialog').textContent");
      assert.match(disclosure, /Python/); assert.match(disclosure, /权限/); assert.doesNotMatch(disclosure, /安全沙箱|安全隔离/);
      await capture('gate');
      await click('#decline-local-execution');
      assert.equal(await run("document.querySelector('#message').value"), '在公开合成页面核对价格');
      assert.deepEqual(await run('fixture.calls'), []);
      await run('fixture.failSend=true');
      await click('#send'); await wait("document.querySelector('#local-execution-dialog').open");
      await click('#accept-local-execution');
      await wait("fixture.calls.filter(c=>c.method==='send').length===1 && !document.querySelector('#send').disabled");
      assert.equal(await run("document.querySelector('#message').value"), '在公开合成页面核对价格');
      assert.match(await run("document.querySelector('#toast').textContent"), /合成首次发送失败/);
      await capture('failed-send');
      await run('fixture.failSend=false'); await click('#send');
      await wait("fixture.calls.filter(c=>c.method==='send').length===2 && document.querySelector('#message').value===''");
      const calls = await run('fixture.calls');
      assert.equal(calls.filter(c=>c.method==='create').length, 1);
      assert.equal(calls.filter(c=>c.method==='send')[0].input.agentId, calls.filter(c=>c.method==='send')[1].input.agentId);
      await type('#message', '新的独立任务'); await click('#send');
      await wait("fixture.calls.filter(c=>c.method==='send').length===3");
      const sends = await run("fixture.calls.filter(c=>c.method==='send')");
      assert.notEqual(sends[2].input.agentId, sends[1].input.agentId);
      assert.equal(await run("document.querySelector('#local-execution-dialog').open"), false);
      await capture('success');
    }, true);

    await scenario(size, 'conversation-navigation', async ({ run, wait, click, type, poll, capture, noOverflow, showTasks }) => {
      await run(`fixture.tasks[1].status='running';fixture.tasks[1].lastRunId='77777777-7777-4777-8777-777777777777';fixture.tasks[1].latestRun=${JSON.stringify({ id: '77777777-7777-4777-8777-777777777777', agentId: taskB, projectId: projectA, senderAgentId: null, status: 'running', text: '读取公开资料', result: null, error: null, startedAt: at, finishedAt: null })};fixture.projects[0].busy=true`);
      await poll();
      const text = await run("document.querySelector('#workspace-messages').textContent");
      assert.match(text, /用户 <img src=x/); assert.match(text, /Assistant & 实际回复/); assert.match(text, /系统反馈 <script>/);
      assert.ok(text.indexOf('用户') < text.indexOf('Assistant') && text.indexOf('Assistant') < text.indexOf('系统反馈'));
      assert.match(text, /公开价格/); assert.match(text, /资料汇总/); assert.doesNotMatch(text, /旧 manager/);
      assert.equal(await run("document.querySelectorAll('#workspace-messages img,#workspace-messages script,#workspace-tasks img').length"), 0);
      assert.equal(await run('window.injected'), undefined);
      assert.match(await run("document.querySelector('#workspace-pending').textContent"), /需要你处理|补充/);
      assert.match(await run("document.querySelector('#workspace-running').textContent"), /资料汇总[\s\S]*运行中/);
      await run("document.querySelectorAll('#workspace-messages [data-task-id]')[2].focus()");
      await run(`fixture.conversation.push(${JSON.stringify({ id: '10000000-0000-4000-8000-000000000004', taskId: taskA, taskTitle: '公开价格', role: 'assistant', text: '本次新增的真实回复', at: '2026-10-31T00:00:03.000Z', runId: null, senderAgentId: null })})`);
      await poll();
      assert.match(await run("document.activeElement.closest('article')?.textContent??''"), /系统反馈/, '同任务有多条消息时轮询应保留原消息来源焦点');
      await capture('chat'); await noOverflow();
      if (size[0] === 1024) {
        await showTasks();
        assert.equal(await run("document.querySelector('#toggle-workspace-tasks').getAttribute('aria-expanded')"), 'true');
        assert.equal(await run("document.querySelector('#workspace-tasks').getClientRects().length>0"), true);
        await capture('task-list');
        await click('#close-workspace-tasks');
        assert.equal(await run('document.activeElement.id'), 'toggle-workspace-tasks');
      }
      await run('fixture.tasks.reverse()'); await poll();
      await click('#nav-cards');
      assert.equal(await run("[...document.querySelectorAll('#agent-grid [data-agent-id]')][0]?.dataset.agentId"), taskA, '等待人工的卡片排在前面');
      await capture('cards');
      await click(`#agent-grid [data-agent-id="${taskA}"] [data-agent-action="message"]`);
      const cardInput = `[data-agent-chat-input="${taskA}"]`;
      const shortCardHeight = await run(`document.querySelector('${cardInput}').clientHeight`);
      await type(cardInput, Array.from({length:20},()=> '卡片中的多行草稿').join('\n')); await poll();
      assert.ok(await run(`document.querySelector('${cardInput}').clientHeight`)>shortCardHeight);
      assert.ok(await run(`document.querySelector('${cardInput}').clientHeight`)<=160);
      await type(`[data-agent-chat-input="${taskA}"]`, '卡片继续草稿不能因轮询丢焦点');
      await poll();
      assert.equal(await run('document.activeElement.dataset.agentChatInput'), taskA);
      assert.equal(await run(`document.querySelector('[data-agent-chat-input="${taskA}"]').value`), '卡片继续草稿不能因轮询丢焦点');
      await click('#nav-chat');
      await type('#message', '项目 A 的未发草稿');
      await click('#project-switcher'); await run('new Promise(resolve=>setTimeout(resolve,10))');
      await click(`[data-project-select="${projectB}"]`);
      await wait("document.querySelector('#project-switcher-name').textContent==='合成项目 B'");
      assert.equal(await run("document.querySelector('#message').value"), '');
      await type('#message', '项目 B 的草稿');
      await click('#project-switcher'); await run('new Promise(resolve=>setTimeout(resolve,10))');
      await click(`[data-project-select="${projectA}"]`);
      await wait("document.querySelector('#project-switcher-name').textContent==='合成项目 A'");
      assert.equal(await run("document.querySelector('#message').value"), '项目 A 的未发草稿');
      await type('#message', '保留输入与焦点'); await poll();
      assert.equal(await run('document.activeElement.id'), 'message');
      assert.equal(await run("document.querySelector('#message').value"), '保留输入与焦点');
      await run(`Object.assign(fixture.tasks.find(t=>t.id==='${taskB}'),{status:'failed',latestRun:null,error:'合成启动失败',action:'启动失败',pid:null,lastRunId:null});fixture.projects[0].busy=false`); await poll();
      assert.match(await run("document.querySelector('#workspace-recent').textContent"), /资料汇总[\s\S]*失败[\s\S]*合成启动失败/);
      await showTasks(); await capture('startup-failed');
      await run(`Object.assign(fixture.tasks.find(t=>t.id==='${taskB}'),{status:'running',latestRun:null,error:null,action:'读取公开资料',pid:40000,lastRunId:'77777777-7777-4777-8777-777777777777'});fixture.projects[0].busy=true`); await poll();
      await click('#nav-cards');
      await click(`#agent-grid [data-agent-id="${taskB}"] [data-agent-action="history"]`);
      await wait("document.querySelector('#message-history').open");
      assert.match(await run("document.querySelector('#agent-messages').textContent"), /等待任务回复/, '运行中且尚无回复时消息记录应显示静态等待提示');
      await capture('waiting-history');
      await click('#close-message-history');
    });

    await scenario(size, 'request-drafts', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      const open = async id => { await showTasks(); await click(`#workspace-pending [data-task-id="${id}"]`); await wait("document.querySelector('#task-request-dialog').open"); };
      await run(`fixture.tasks[1].pendingRequest=${JSON.stringify({ ...inputRequest, requestId: requestB, prompt: '第二项任务输入' })}`); await poll();
      await open(taskA);
      await type('#request-input', '第一项的回答草稿');
      await poll();
      assert.equal(await run('document.activeElement.id'), 'request-input');
      assert.equal(await run("document.querySelector('#request-input').value"), '第一项的回答草稿');
      await capture('input');
      await click('#close-task-request'); await open(taskB);
      assert.equal(await run("document.querySelector('#request-input').value"), '');
      await type('#request-input', '第二项回答'); await click('#close-task-request');
      await open(taskA);
      assert.equal(await run("document.querySelector('#request-input').value"), '第一项的回答草稿');
      await run("document.querySelector('#request-submit').focus()");
      await click('#request-submit');
      await wait("document.querySelector('#local-execution-dialog').open");
      assert.equal(await run("fixture.calls.filter(c=>c.method==='request').length"), 0);
      await click('#decline-local-execution');
      assert.equal(await run("document.querySelector('#task-request-dialog').open"), true);
      assert.equal(await run("document.querySelector('#request-input').value"), '第一项的回答草稿');
      assert.equal(await run("fixture.calls.filter(c=>c.method==='request').length"), 0);
      await wait("document.activeElement.id==='request-submit'");
      assert.equal(await run("document.activeElement.id"), 'request-submit', '取消首次授权后应回到仍可用的待办操作');
      await capture('declined-authorization');
      await click('#request-submit');
      await wait("document.querySelector('#local-execution-dialog').open");
      await click('#accept-local-execution'); await wait("fixture.calls.some(c=>c.method==='request')");
      assert.deepEqual(await run("fixture.calls.find(c=>c.method==='request').input"), { id: projectA, agentId: taskA, requestId: requestA, answer: { text: '第一项的回答草稿' } });
      await run('fixture.failRequest=true'); await open(taskB);
      assert.equal(await run("document.querySelector('#request-input').value"), '第二项回答');
      await run("document.querySelector('#request-submit').focus()");
      await click('#request-submit');
      await wait("!document.querySelector('#request-error').hidden");
      assert.match(await run("document.querySelector('#request-error').textContent"), /合成人工响应失败/);
      assert.equal(await run("document.querySelector('#request-input').value"), '第二项回答');
      await wait("document.activeElement.id==='request-submit'");
      assert.equal(await run("document.activeElement.id"), 'request-submit', '响应失败后应回到仍可用的待办操作');
    });

    await scenario(size, 'request-identities', async ({ run, wait, click, type, poll, capture, showTasks }) => {
      const open = async () => { await showTasks(); await click(`#workspace-pending [data-task-id="${taskA}"]`); await wait("document.querySelector('#task-request-dialog').open"); };
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ requestId: requestA, kind: 'confirmation', prompt: '是否允许本次提交？', options: [] })}`); await poll();
      await open(); await capture('confirmation');
      await click('[data-request-confirm="true"]');
      await wait("document.querySelector('#local-execution-dialog').open");
      await click('#accept-local-execution'); await wait("fixture.calls.some(c=>c.method==='request')");
      assert.deepEqual(await run("fixture.calls.at(-1).input"), { id: projectA, agentId: taskA, requestId: requestA, answer: { confirmed: true } });
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ requestId: requestB, kind: 'choice', prompt: '选择来源', options: [{ id: 'public', label: '公开资料' }, { id: 'archive', label: '历史档案' }] })}`); await poll();
      await open(); await capture('choice');
      const optionWidths = await run("[...document.querySelectorAll('.request-option-row')].map(e=>({width:e.getBoundingClientRect().width}))");
      assert.ok(optionWidths.length===2&&optionWidths.every(option=>option.width>=120), `选择项文字空间不足：${JSON.stringify(optionWidths)}`);
      await click('[data-request-option][value="archive"]'); await click('#request-submit');
      await wait("fixture.calls.filter(c=>c.method==='request').length===2");
      assert.deepEqual(await run("fixture.calls.at(-1).input"), { id: projectA, agentId: taskA, requestId: requestB, answer: { optionId: 'archive' } });
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ requestId: requestA, kind: 'choice', prompt: '选择公开来源或说明其他来源', options: [{ id: 'public', label: '公开资料' }, { id: 'archive', label: '历史档案' }] })}`); await poll();
      await open(); await type('#request-input', '其他公开数据库'); await click('[data-request-option][value="archive"]'); await type('#request-input', '其他公开数据库');
      assert.equal(await run("document.querySelector('#request-input').value"), '其他公开数据库');
      assert.equal(await run("document.querySelectorAll('[data-request-option]:checked').length"), 0);
      await click('#request-submit');
      await wait("fixture.calls.filter(c=>c.method==='request').length===3");
      assert.deepEqual(await run("fixture.calls.at(-1).input.answer"), { text: '其他公开数据库' });
      await run(`fixture.tasks[0].pendingRequest=${JSON.stringify({ requestId: requestB, kind: 'choice', prompt: '确认公开资料的补充范围', options: [{ id: 'public', label: '公开资料' }, { id: 'archive', label: '历史档案' }] })}`); await poll();
      await open(); await type('#request-input', '只看最近一年'); await click('[data-request-option][value="public"]'); await click('#request-submit');
      await wait("fixture.calls.filter(c=>c.method==='request').length===4");
      assert.deepEqual(await run("fixture.calls.at(-1).input.answer"), { optionId: 'public' });
      await run(`fixture.tasks[0].pendingRequest=null;fixture.tasks[0].pendingPlan=${JSON.stringify({ planId, revision: 3, change: 'material', summary: '核对后提交', details: '先确认资料范围，再提交。', reason: '页面信息变化', basis: '最新页面', phase: 'proposed' })}`); await poll();
      await open(); await capture('plan'); await click('[data-plan-confirm="true"]');
      await wait("fixture.calls.some(c=>c.method==='plan')");
      assert.deepEqual(await run("fixture.calls.find(c=>c.method==='plan').input"), { id: projectA, agentId: taskA, planId, revision: 3, accepted: true });
    });

    await scenario(size, 'poll-states', async ({ run, wait, click, type, poll, capture, noOverflow }) => {
      await capture('empty');
      assert.match(await run("document.querySelector('#workspace-messages').textContent"), /暂无|开始|发送|新任务/);
      await run('fixture.holdRead=true');
      await click('#project-switcher'); await run('new Promise(resolve=>setTimeout(resolve,10))'); await click(`[data-project-select="${projectB}"]`);
      await wait('!!fixture.releaseRead');
      assert.equal(await run("document.querySelector('#send').disabled"), true);
      await capture('loading');
      await run('fixture.holdRead=false;fixture.releaseRead()');
      await wait("document.querySelector('#project-switcher-name').textContent==='合成项目 B'");
      await run('fixture.failRead=true'); await poll(); await wait("!document.querySelector('#app-error').hidden");
      assert.match(await run("document.querySelector('#app-error').textContent"), /合成项目读取失败/); await capture('error');
      assert.equal(await run("(()=>{const a=document.querySelector('#app-error').getBoundingClientRect(),b=document.querySelector('#project-switcher').getBoundingClientRect();return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top})()"), false, '读取失败提示不能遮住项目选择');
      assert.equal(await run("(()=>{const r=document.querySelector('#app-error').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()"), true, '读取失败提示应完整显示在窗口内');
      await run('fixture.failRead=false;fixture.state.configurationLocked=true'); await poll();
      await type('#message', '锁定时仍保留可编辑草稿');
      assert.equal(await run("document.querySelector('#send').disabled"), true);
      await capture('disabled');
      await run('fixture.state.configurationLocked=false'); await poll();
      await click('#project-switcher'); await run('new Promise(resolve=>setTimeout(resolve,10))'); await click(`[data-project-select="${projectA}"]`);
      await wait("document.querySelector('#project-switcher-name').textContent==='合成项目 A'");
      await run(`fixture.conversation=Array.from({length:70},(_,i)=>({id:'message-'+i,taskId:'${taskA}',taskTitle:'长历史任务',role:'assistant',text:'真实消息边界 '+i+' '+('长内容'.repeat(30)),at:new Date(Date.UTC(2026,9,31,0,i)).toISOString(),runId:null,senderAgentId:null}))`); await poll();
      await run("document.querySelector('#workspace-messages').scrollTop=70;document.querySelector('#message').focus()");
      const before = await run("document.querySelector('#workspace-messages').scrollTop");
      assert.ok(before>0, '消息区需要独立滚动');
      await poll();
      assert.equal(await run('document.activeElement.id'), 'message');
      assert.ok(Math.abs(await run("document.querySelector('#workspace-messages').scrollTop")-before)<2, '轮询不强制滚动');
      await capture('history'); await noOverflow();
    }, true);
  }
  await writeFile(join(artifacts, 'report.json'), JSON.stringify(results, null, 2));
  console.log(`GROUP_WORKSPACE_UI_RESULT ${JSON.stringify(results)}`);
  app.quit();
}
void main().catch(error => { console.error(error); app.exit(1); });
