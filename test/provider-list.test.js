import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { renderProviderList, renderProviderDisconnectDialog, renderProviderMethods } from '../web/provider-list.js';

const providers = [
  { id:'openai', name:'OpenAI', configured:false, authTypes:['api_key', 'oauth'], models:[] },
  { id:'anthropic', name:'Anthropic', configured:true, authTypes:['api_key', 'oauth'], models:[] },
  { id:'single', name:'单一方式', configured:false, authTypes:['oauth'], models:[] },
];

const appSource = await readFile(new URL('../web/model-settings.js', import.meta.url), 'utf8');
const indexSource = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');

test('列表仅显示连接或断开连接，认证方式由详情页选择', () => {
  const html = renderProviderList(providers);
  assert.equal((html.match(/data-provider-action="connect"/g) ?? []).length, 2);
  assert.equal((html.match(/data-provider-action="disconnect"/g) ?? []).length, 1);
  assert.equal((html.match(/连接\s*<svg/g) ?? []).length, 2);
  assert.ok(html.includes('断开连接'));
  assert.ok(!html.includes('重新登录') && !html.includes('更新密钥'));
  assert.ok(!html.includes('data-provider-auth=') && !html.includes('data-provider-confirm='));
  assert.ok(!html.includes('provider-flow'));
  assert.equal((html.match(/aria-haspopup="dialog"/g) ?? []).length, 1);
});

test('BUG-0070：连接与断开入口的可访问名称包含供应商身份并安全转义', () => {
  const special = { id:'special" onclick="alert(1)', name:'Deep & <Seek> "Pro"', configured:false, authTypes:['api_key'], models:[] };
  const html = renderProviderList([...providers, special], { locked:true });
  assert.match(html, /data-provider-action="connect" data-provider-id="openai"\s+aria-label="连接 OpenAI"[^>]*disabled/);
  assert.match(html, /data-provider-action="disconnect" data-provider-id="anthropic"\s+aria-label="断开连接 Anthropic"[^>]*disabled/);
  assert.ok(html.includes('aria-label="连接 Deep &amp; &lt;Seek&gt; &quot;Pro&quot;"'));
  assert.ok(!html.includes('aria-label="连接 Deep & <Seek>'));
});

test('供应商分组提供持续状态语义，行内不重复普通状态徽标', () => {
  const html = renderProviderList(providers);
  assert.ok(!html.includes('provider-connection'));
  assert.match(html, /<section class="provider-section" aria-labelledby="provider-group-configured-title" aria-describedby="provider-group-configured-description">/);
  assert.match(html, /<section class="provider-section" aria-labelledby="provider-group-unconfigured-title" aria-describedby="provider-group-unconfigured-description">/);
  assert.ok(html.includes('<h4 id="provider-group-configured-title">已配置 <span>1</span></h4>'));
  assert.ok(html.includes('<p class="provider-group-description" id="provider-group-configured-description">已保存认证配置，不代表模型请求已验证</p>'));
  assert.ok(html.includes('<p class="provider-group-description" id="provider-group-unconfigured-description">尚未保存认证配置</p>'));
});

test('供应商搜索无匹配时只显示一个结果提示', () => {
  const html = renderProviderList(providers, { query: '不存在' });
  assert.equal((html.match(/没有匹配的供应商/g) ?? []).length, 1);
  assert.ok(!html.includes('provider-section'));
});

test('BUG-0045：生产点击处理将断开按钮识别为断开动作，不进入连接详情页', async () => {
  const handlerSource = appSource.slice(
    appSource.indexOf("$('#provider-cards').addEventListener"),
    appSource.indexOf("$('#provider-action-dialog').addEventListener"),
  );
  const listeners = {};
  const content = { innerHTML: '' };
  const dialog = { shown: false, showModal() { this.shown = true; } };
  const cards = { addEventListener(type, listener) { listeners[type] = listener; } };
  const context = vm.createContext({
    listeners,
    renderCount: 0,
    renderProviderDisconnectDialog: provider => `断开 ${provider.name}`,
    renderProviders: () => { context.renderCount++; },
    $: selector => ({ '#provider-cards': cards, '#provider-action-content': content, '#provider-action-dialog': dialog }[selector]),
  });
  vm.runInContext(`var providerDetailId = null; var modelState = { locked:false, catalog:[{ id:'anthropic', name:'Anthropic', configured:true }] };\n${handlerSource}`, context);
  const button = {
    dataset: { providerAction: 'disconnect', providerId: 'anthropic' },
    disabled: false,
  };
  await listeners.click({ target: { closest: selector => selector === '[data-provider-action="disconnect"]' || selector === '[data-provider-id]' ? button : null } });
  assert.equal(dialog.shown, true);
  assert.equal(content.innerHTML, '断开 Anthropic');
  assert.equal(context.providerDetailId, null);
  assert.equal(context.renderCount, 0);
});

test('BUG-0048：OAuth URL 出现后自动打开一次，轮询不重复弹浏览器', async () => {
  const start = appSource.indexOf('function maybeAutoOpenProviderAuth');
  const end = appSource.indexOf('function renderProviderAuth');
  const source = appSource.slice(start, end);
  const calls = [];
  const errors = [];
  const context = vm.createContext({
    window: { goallead: { openProviderAuth: async provider => { calls.push(provider); } } },
    settingsError: message => { errors.push(message); },
  });
  vm.runInContext(`let providerAutoOpenedAuthUrl = '';\n${source}\nglobalThis.autoOpen = maybeAutoOpenProviderAuth; globalThis.resetAutoOpen = () => { providerAutoOpenedAuthUrl = ''; };`, context);
  const state = { authProvider: 'openai', auth: { state: 'running', url: 'https://auth.example/one' } };
  context.autoOpen(state);
  context.autoOpen(state);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['openai']);
  assert.deepEqual(errors, []);

  context.resetAutoOpen();
  context.autoOpen(state);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(calls, ['openai', 'openai']);
  assert.ok(appSource.includes('maybeAutoOpenProviderAuth(state);'));
});

test('详情页连接方式按供应商能力展示，列表本身不展开', () => {
  const html = renderProviderMethods(providers[0]);
  assert.equal((html.match(/data-provider-auth="openai"/g) ?? []).length, 2);
  assert.ok(html.includes('API Key') && html.includes('账号授权'));
  assert.ok(!html.includes('data-provider-confirm'));
  const single = renderProviderMethods(providers[2]);
  assert.equal((single.match(/data-provider-auth="single"/g) ?? []).length, 1);
  assert.ok(single.includes('data-auth-type="oauth"'));
  assert.ok(!single.includes('data-auth-type="api_key"'));
  assert.ok(!renderProviderList(providers, { action: { provider:'openai', mode:'connect' } }).includes('data-provider-auth'));
});

test('断联弹窗保留二次确认且不混入其他认证操作', () => {
  const html = renderProviderDisconnectDialog(providers[1]);
  assert.ok(html.includes('data-provider-confirm="anthropic"'));
  assert.ok(html.includes('>取消<'));
  assert.ok(html.includes('不会删除供应商账号或外部凭证'));
  assert.ok(!html.includes('供应商管理') && !html.includes('相关会话'));
  assert.ok(!html.includes('data-provider-auth='));
  assert.ok(!html.includes('更新密钥'));
});

test('ChatGPT 订阅目录故障在单个供应商展示，其他供应商连接操作保留', () => {
  const catalog = providers.map(p => p.id === 'openai'
    ? { ...p, configured: true, models: [], warning: 'OpenAI 账号订阅的模型列表暂不可用。可尝试刷新；其他供应商不受影响。' }
    : p);
  const html = renderProviderList(catalog);
  assert.ok(html.includes('provider-model-warning'));
  assert.ok(html.includes('OpenAI 账号订阅的模型列表暂不可用'));
  assert.ok(html.includes('data-provider-id="anthropic"'));
  assert.ok(html.includes('data-provider-id="single"'));
  assert.ok(!html.includes('无法读取 ChatGPT 订阅的可用模型'));
  const noWarning = renderProviderList(providers);
  assert.ok(!noWarning.includes('provider-model-warning'));
});

test('搜索、禁用态、空认证方式与 HTML 安全转义', () => {
  const filtered = renderProviderList(providers, { query:'open', locked:true });
  assert.ok(filtered.includes('OpenAI'));
  assert.ok(!filtered.includes('Anthropic'));
  assert.match(filtered, /data-provider-id="openai"[^>]*disabled/);
  const disabled = renderProviderMethods(providers[0], true);
  assert.match(disabled, /data-provider-auth="openai"[^>]*disabled/);
  const invalid = { id:'x" onfocus="alert(1)', name:'<script>bad</script>', configured:false, authTypes:['api_key'], models:[] };
  const escaped = renderProviderMethods(invalid);
  assert.ok(escaped.includes('x&quot; onfocus=&quot;alert(1)'));
  assert.ok(!escaped.includes('<script>') && !escaped.includes(' onfocus="alert(1)"'));
  assert.ok(renderProviderMethods({ ...invalid, authTypes: [] }).includes('暂未提供可用的连接方式'));
});

test('BUG-0048：认证正常态只保留必要操作和折叠兜底', () => {
  assert.ok(indexSource.includes('重新打开授权页面'));
  assert.ok(indexSource.includes('浏览器未自动返回？手动完成'));
  assert.ok(!indexSource.includes('打开验证页面'));
  assert.ok(!appSource.includes('浏览器成功仅表示回调完成'));
});

test('连接详情仅展示该供应商支持的方式，不包含模态框或其他供应商', () => {
  const html = renderProviderMethods(providers[0]);
  assert.equal((html.match(/data-provider-auth="openai"/g) ?? []).length, 2);
  assert.ok(!html.includes('dialog') && !html.includes('anthropic'));
  const single = renderProviderMethods(providers[2], true);
  assert.ok(single.includes('data-auth-type="oauth"'));
  assert.ok(!single.includes('data-auth-type="api_key"'));
  assert.match(single, /disabled/);
});
