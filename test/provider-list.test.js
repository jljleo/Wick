import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderProviderList, renderProviderDisconnectDialog, renderProviderMethods } from '../web/provider-list.js';

const providers = [
  { id:'openai', name:'OpenAI', configured:false, authTypes:['api_key', 'oauth'], models:[] },
  { id:'anthropic', name:'Anthropic', configured:true, authTypes:['api_key', 'oauth'], models:[] },
  { id:'single', name:'单一方式', configured:false, authTypes:['oauth'], models:[] },
];

test('列表仅显示连接模型或断开连接，认证方式由详情页选择', () => {
  const html = renderProviderList(providers);
  assert.equal((html.match(/data-provider-action="connect"/g) ?? []).length, 2);
  assert.equal((html.match(/data-provider-action="disconnect"/g) ?? []).length, 1);
  assert.equal((html.match(/连接模型/g) ?? []).length, 2);
  assert.ok(html.includes('断开连接'));
  assert.ok(!html.includes('重新登录') && !html.includes('更新密钥'));
  assert.ok(!html.includes('data-provider-auth=') && !html.includes('data-provider-confirm='));
  assert.ok(!html.includes('provider-flow'));
  assert.equal((html.match(/aria-haspopup="dialog"/g) ?? []).length, 1);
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
  assert.ok(html.includes('保留连接'));
  assert.ok(html.includes('供应商账号和外部环境变量不受影响'));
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

test('连接详情仅展示该供应商支持的方式，不包含模态框或其他供应商', () => {
  const html = renderProviderMethods(providers[0]);
  assert.equal((html.match(/data-provider-auth="openai"/g) ?? []).length, 2);
  assert.ok(!html.includes('dialog') && !html.includes('anthropic'));
  const single = renderProviderMethods(providers[2], true);
  assert.ok(single.includes('data-auth-type="oauth"'));
  assert.ok(!single.includes('data-auth-type="api_key"'));
  assert.match(single, /disabled/);
});
