import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { agentStoredEventSchema, peerResultSchema } from '../src/core/agent-contract.ts';
import { CapabilityHub } from '../src/core/capability-hub.ts';
import { createWebFetchTool } from '../src/pi/pi-web-fetch.ts';
import { UserError } from '../src/storage/domain.ts';
import { WebFetchCapability, extractReadableHtml, isBlockedIpAddress, pinnedFetch } from '../src/web/web-fetch-capability.ts';
import { webFetchActionSchema } from '../src/web/web-fetch-contract.ts';
import type { WebFetchTransport } from '../src/web/web-fetch-contract.ts';

function capabilityRun(signal = new AbortController().signal, active = true) {
  return {
    session: { sessionId: randomUUID(), directory: '/tmp/walla-web-fetch' },
    runId: randomUUID(),
    signal,
    active: () => active,
  };
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 as const }];

function transport(handler: (url: string, init?: RequestInit) => Response | Promise<Response>, lookup: WebFetchTransport['lookup'] = publicLookup): WebFetchTransport {
  return { lookup, fetch: async (input, init) => handler(String(input), init) };
}

function html(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/html; charset=utf-8' } });
}

test('web_fetch 动作只接受无凭据的 http/https 地址与有界正文长度', () => {
  const parse = (value: unknown) => webFetchActionSchema.safeParse(value);
  assert.equal(parse({ name: 'web_fetch', url: 'https://example.org/a' }).success, true);
  assert.equal(parse({ name: 'web_fetch', url: 'https://example.org/a', maxChars: 500 }).success, true);
  for (const action of [
    { name: 'web_fetch', url: 'https://example.org/', maxChars: 499 },
    { name: 'web_fetch', url: 'https://example.org/', maxChars: 24001 },
    { name: 'web_fetch', url: 'https://example.org/', extra: true },
    { name: 'web_fetch', url: '' },
    { name: 'open_tab', url: 'https://example.org/' },
  ]) assert.equal(parse(action).success, false, JSON.stringify(action));
});

test('通过 CapabilityHub 注册后可独立执行 web_fetch', async () => {
  const hub = new CapabilityHub().register(new WebFetchCapability({
    transport: transport(() => html('<title>Hub</title>')),
  }));
  const outcome = await hub.execute(capabilityRun(), 'web_fetch', { name: 'web_fetch', url: 'https://public.example/' });
  assert.equal(outcome.error, undefined);
  assert.equal((outcome.data as { title: string }).title, 'Hub');
});

test('非 http/https 与带凭据地址在执行边界返回结构化错误', async () => {
  const capability = new WebFetchCapability({
    transport: transport(() => html('<title>x</title>')),
  });
  for (const url of ['file:///etc/passwd', 'ftp://example.org/a', 'https://user:pass@example.org/', 'mailto:a@example.org', 'data:text/html,x', 'javascript:alert(1)']) {
    const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url });
    assert.equal(outcome.error?.code, 'INVALID_URL', url);
    assert.equal(outcome.event?.kind, 'error');
  }
});

test('SSRF guard 拦截本机、内网、链路本地、CGNAT 与 IPv4 映射地址', () => {
  for (const address of [
    '127.0.0.1', '127.255.255.254', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1',
    '169.254.169.254', '100.64.0.1', '100.127.255.255', '0.0.0.0', '255.255.255.255',
    '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1', '::ffff:127.0.0.1', '::ffff:192.168.1.1',
  ]) assert.equal(isBlockedIpAddress(address), true, address);
  for (const address of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700::1111', '::ffff:8.8.8.8']) {
    assert.equal(isBlockedIpAddress(address), false, address);
  }
});

test('字面量内网地址在发起请求前被拒绝并返回结构化错误', async () => {
  let fetched = false;
  const capability = new WebFetchCapability({
    transport: transport(() => { fetched = true; return html('<title>x</title>'); }),
  });
  const run = capabilityRun();
  const outcome = await capability.execute(run, { name: 'web_fetch', url: 'http://127.0.0.1:8080/admin' });
  assert.equal(fetched, false);
  assert.equal(outcome.error?.code, 'BLOCKED_HOST');
  assert.equal(outcome.event?.kind, 'error');
  assert.equal(outcome.data, undefined);
});

test('域名解析到内网地址时拒绝，并逐跳校验重定向目标', async () => {
  const lookups: string[] = [];
  const capability = new WebFetchCapability({
    transport: transport(url => {
      if (url === 'https://public.example/start') {
        return new Response(null, { status: 302, headers: { location: 'http://127.0.0.1/secret' } });
      }
      return html('<title>should not reach</title>');
    }, async hostname => {
      lookups.push(hostname);
      return [{ address: '93.184.216.34', family: 4 as const }];
    }),
  });
  const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/start' });
  assert.equal(outcome.error?.code, 'BLOCKED_HOST');
  assert.deepEqual(lookups, ['public.example']);

  const privateDns = new WebFetchCapability({
    transport: transport(() => html('<title>should not reach</title>'), async () => [
      { address: '93.184.216.34', family: 4 as const },
      { address: '10.0.0.5', family: 4 as const },
    ]),
  });
  const dnsOutcome = await privateDns.execute(capabilityRun(), { name: 'web_fetch', url: 'https://intranet.example/' });
  assert.equal(dnsOutcome.error?.code, 'BLOCKED_HOST');
});

test('生产 transport 把 TCP 连接固定到已校验地址，同时保留原始 Host', async () => {
  let host = '';
  const server = createServer((request, response) => {
    host = request.headers.host ?? '';
    response.setHeader('content-type', 'text/plain');
    response.end('pinned');
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const response = await pinnedFetch(`http://example.test:${address.port}/`, {
      addresses: [{ address: '127.0.0.1', family: 4 }],
    });
    assert.equal(await response.text(), 'pinned');
    assert.equal(host, `example.test:${address.port}`);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('204/304 无响应体状态不构造非法 Response', async () => {
  let status = 204;
  const server = createServer((_request, response) => {
    response.statusCode = status;
    response.end();
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === 'object');
    const url = `http://example.test:${address.port}/`;
    for (status of [204, 304]) {
      const response = await pinnedFetch(url, { addresses: [{ address: '127.0.0.1', family: 4 }] });
      assert.equal(response.status, status);
      assert.equal(await response.text(), '');
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

test('SSRF 校验结果作为唯一连接地址交给 transport，避免二次解析', async () => {
  const seen: Array<{ url: string; addresses?: Array<{ address: string; family: 4 | 6 }> }> = [];
  const capability = new WebFetchCapability({
    transport: transport((url, init) => {
      seen.push({ url, addresses: (init as { addresses?: Array<{ address: string; family: 4 | 6 }> }).addresses });
      return html('<title>Pinned</title>');
    }, async () => [
      { address: '93.184.216.34', family: 4 as const },
      { address: '8.8.8.8', family: 4 as const },
    ]),
  });
  const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/' });
  assert.equal(outcome.error, undefined);
  assert.deepEqual(seen, [{
    url: 'https://public.example/',
    addresses: [{ address: '93.184.216.34', family: 4 }, { address: '8.8.8.8', family: 4 }],
  }]);
});

test('相对重定向在每一跳重新校验后跟随，最终返回 finalUrl', async () => {
  const capability = new WebFetchCapability({
    transport: transport(url => {
      if (url === 'https://public.example/start') return new Response(null, { status: 301, headers: { location: '/next' } });
      if (url === 'https://public.example/next') return html('<title>Next</title><p>ok</p>');
      throw new Error(`unexpected ${url}`);
    }),
  });
  const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/start' });
  assert.equal(outcome.error, undefined);
  const data = outcome.data as { finalUrl: string; title: string };
  assert.equal(data.finalUrl, 'https://public.example/next');
  assert.equal(data.title, 'Next');
});

test('重定向次数超过上限时返回 TOO_MANY_REDIRECTS', async () => {
  const capability = new WebFetchCapability({
    maxRedirects: 1,
    transport: transport(url => new Response(null, { status: 302, headers: { location: `${url}/x` } })),
  });
  const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/a' });
  assert.equal(outcome.error?.code, 'TOO_MANY_REDIRECTS');
});

test('请求超时与外部取消分别返回 TIMEOUT 和 ABORTED', async () => {
  const hanging = new WebFetchCapability({
    timeoutMs: 30,
    transport: transport((_url, init) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
    })),
  });
  const timed = await hanging.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/slow' });
  assert.equal(timed.error?.code, 'TIMEOUT');

  const controller = new AbortController();
  const cancelled = capabilityRun(controller.signal, false);
  controller.abort();
  const aborted = await hanging.execute(cancelled, { name: 'web_fetch', url: 'https://public.example/slow' });
  assert.equal(aborted.error?.code, 'ABORTED');
  assert.equal(aborted.event, null);
});

test('DNS 解析等待可被取消，停止操作不必等系统解析超时', async () => {
  const controller = new AbortController();
  const capability = new WebFetchCapability({
    transport: transport(() => html('<title>x</title>'), () => new Promise(() => {})),
  });
  const pending = capability.execute(capabilityRun(controller.signal), { name: 'web_fetch', url: 'https://slow.example/' });
  controller.abort();
  const outcome = await pending;
  assert.equal(outcome.error?.code, 'ABORTED');
});

test('响应超过 5 MiB 字节上限时中途终止并返回 RESPONSE_TOO_LARGE', async () => {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('0123456789'));
      controller.enqueue(new TextEncoder().encode('abcdefghij'));
      controller.close();
    },
  });
  const capability = new WebFetchCapability({
    maxBytes: 16,
    transport: transport(() => new Response(body, { headers: { 'content-type': 'text/plain' } })),
  });
  const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: 'https://public.example/big' });
  assert.equal(outcome.error?.code, 'RESPONSE_TOO_LARGE');
});

test('HTML 提取标题、正文与绝对链接，移除脚本样式并遵守 maxChars', () => {
  const page = `<!doctype html><html><head><title> Hello &amp; World </title>
    <script>var secret = 'do-not-leak';</script><style>.a { color: red }</style></head>
    <body><h1>Title</h1><p>First&nbsp;para.</p>
    <a href="/docs">Docs &amp; More</a>
    <a href="javascript:alert(1)">bad</a>
    <a href="https://other.example/x">Other</a></body></html>`;
  const parsed = extractReadableHtml(page, 'https://example.org/page', 1000);
  assert.equal(parsed.title, 'Hello & World');
  assert.match(parsed.text, /First para\./);
  assert.doesNotMatch(parsed.text, /secret|do-not-leak|color: red/);
  assert.equal(parsed.links[0]?.url, 'https://example.org/docs');
  assert.equal(parsed.links[0]?.text, 'Docs & More');
  assert.equal(parsed.links.some(link => link.url.startsWith('javascript:')), false);
  assert.equal(parsed.links.some(link => link.url === 'https://other.example/x'), true);
  assert.equal(parsed.looksLikeEmptySpa, false);

  const bounded = extractReadableHtml(page, 'https://example.org/page', 10);
  assert.equal(bounded.truncated, true);
  assert.ok(bounded.text.length <= 10);
});

test('登录墙、反爬页、纯前端空壳与二进制内容返回对应 escalationHint', async () => {
  const capability = new WebFetchCapability({
    transport: transport(url => {
      if (url.endsWith('/login')) return html('<title>Sign in</title><p>Please log in.</p>', 401);
      if (url.endsWith('/bot')) return html('<title>Just a moment...</title><p>Checking your browser.</p>', 403);
      if (url.endsWith('/spa')) {
        return html(`<div id="root"></div><script>${'window.app=1;'.repeat(200)}</script>`);
      }
      return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { 'content-type': 'image/png' } });
    }),
  });
  const hint = async (path: string) => {
    const outcome = await capability.execute(capabilityRun(), { name: 'web_fetch', url: `https://public.example/${path}` });
    assert.equal(outcome.error, undefined);
    return (outcome.data as { escalationHint?: string; text: string }).escalationHint;
  };
  assert.equal(await hint('login'), 'login_required');
  assert.equal(await hint('bot'), 'anti_bot');
  assert.equal(await hint('spa'), 'dynamic_spa_empty');
  assert.equal(await hint('image.png'), 'unsupported_content');
});

test('成功读取产生可持久化的 status 事件与完整结果', async () => {
  const capability = new WebFetchCapability({
    transport: transport(() => html('<title>示例页面</title><p>正文</p>')),
  });
  const run = capabilityRun();
  const outcome = await capability.execute(run, { name: 'web_fetch', url: 'https://public.example/doc' });
  assert.equal(outcome.error, undefined);
  assert.ok(outcome.event);
  assert.equal(outcome.event?.kind, 'status');
  assert.match(outcome.event?.text ?? '', /示例页面/);
  agentStoredEventSchema.parse({
    ...outcome.event,
    id: 1,
    agentId: run.session.sessionId,
    runId: run.runId,
    at: new Date().toISOString(),
  });
  const data = outcome.data as { title: string; text: string; finalUrl: string };
  assert.equal(data.title, '示例页面');
  assert.match(data.text, /正文/);
  assert.equal(data.finalUrl, 'https://public.example/doc');
});

test('Pi 工具把 web_fetch 动作映射为 capability peer 调用，失败时标记 isError', async () => {
  const seen: Array<{ capability: string; action: unknown }> = [];
  const tool = createWebFetchTool(async action => {
    assert.equal(action.kind, 'capability');
    if (action.kind !== 'capability') throw new Error('unexpected action');
    seen.push({ capability: action.capability, action: action.action });
    if ((action.action as { url: string }).url.endsWith('/fail')) {
      return peerResultSchema.parse({ kind: 'capability', ok: false, error: { code: 'BLOCKED_HOST', message: '已拒绝。' } });
    }
    return peerResultSchema.parse({ kind: 'capability', ok: true, data: { title: 'ok' } });
  });
  const ok = await tool.execute('call', { url: 'https://example.org/', maxChars: 800 }, undefined, undefined, undefined as never);
  assert.equal(ok.isError, undefined);
  assert.deepEqual(seen[0]?.capability, 'web_fetch');
  assert.deepEqual((seen[0]?.action as { url: string; maxChars: number }).url, 'https://example.org/');
  assert.equal((seen[0]?.action as { maxChars: number }).maxChars, 800);
  const payload = JSON.parse(ok.content[0]?.type === 'text' ? ok.content[0].text : '{}');
  assert.equal(payload.ok, true);
  assert.equal(payload.data.title, 'ok');

  const failed = await tool.execute('call', { url: 'https://example.org/fail' }, undefined, undefined, undefined as never);
  assert.equal(failed.isError, true);
  assert.equal(JSON.parse(failed.content[0]?.type === 'text' ? failed.content[0].text : '{}').error.code, 'BLOCKED_HOST');
});

test('Pi 工具拒绝未授权参数且不直接依赖 Pi SDK', async () => {
  const tool = createWebFetchTool(async () => {
    throw new UserError('should not be called');
  });
  await assert.rejects(
    tool.execute('call', { url: 'https://example.org/', script: 'alert(1)' }, undefined, undefined, undefined as never),
  );
  const source = await readFile(new URL('../src/pi/pi-web-fetch.ts', import.meta.url), 'utf8');
  assert.equal(/@earendil-works\/pi-/.test(source), false);
});
