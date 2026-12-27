export function controlledService() {
  const key = 'fixture-only+a/2=%!#$-*';
  const access = 'fixture-access';
  const calls = [];
  const service = {
    key, calls, fault: {}, expected: key, visible: ['gpt-5.4', 'gpt-4.1'],
    count: kind => calls.filter(c => c.kind === kind).length,
    async fetch(input, init = {}) {
      const url = new URL(input.url ?? input);
      const target = url.origin + url.pathname;
      const kind = target.startsWith('https://pi.dev/api/models/providers/') ? 'catalog'
        : target === 'https://api.openai.com/v1/models' ? 'visible'
        : target === 'https://auth.openai.com/api/accounts/oauth/token' ? 'token'
        : target === 'https://auth.x.ai/oauth2/device/code' ? 'device'
        : target === 'https://auth.x.ai/oauth2/token' ? 'poll'
        : target === 'https://api.openai.com/v1/responses' || target === 'https://api.deepseek.com/chat/completions' ? 'inference'
        : 'unexpected';
      const call = { kind, target: kind === 'unexpected' ? 'blocked' : target };
      calls.push(call);
      if (kind === 'unexpected') throw new Error('network blocked');
      const headers = new Headers(init.headers ?? input.headers);
      const auth = headers.get('authorization');
      call.authMatched = kind === 'catalog' ? !auth : kind === 'visible' || kind === 'inference'
        ? auth === 'Bearer ' + (url.host === 'api.deepseek.com' ? key : service.expected) : true;
      if (kind === 'inference') {
        const body = JSON.parse(init.body ?? await input.clone().text());
        const messages = body.input ?? body.messages;
        const content = messages[0]?.content;
        const text = typeof content === 'string' ? content : content?.[0]?.text;
        Object.assign(call, {
          model: body.model, effort: body.reasoning?.effort ?? body.reasoning_effort ?? null,
          maxOutput: body.max_output_tokens ?? body.max_completion_tokens ?? body.max_tokens,
          isolated: messages.length === 1 && messages[0].role === 'user' && text === 'Reply only with OK.' &&
            (typeof content === 'string' || content.length === 1) && !body.tools && !body.instructions && !body.store,
        });
      }
      if (kind === 'token') call.rotation = new URLSearchParams(init.body).get('grant_type') === 'refresh_token';
      const fault = service.fault[kind];
      const signal = init.signal ?? input.signal;
      if (service.hold === kind) await new Promise(resolve => { service.release = resolve; });
      if (fault === 'hang') await new Promise((_, reject) => {
        signal.throwIfAborted();
        signal.addEventListener('abort', () => reject(signal.reason), { once: true });
      });
      if (fault === 'offline') throw new Error('fetch failed: fixture-private-response');
      call.http = typeof fault === 'number' ? fault : 200;
      if (call.rotation && call.http !== 200) {
        return Response.json({ error: call.http === 400 ? 'invalid_request' : 'invalid_grant',
          error_description: 'fixture-private-response invalid_grant 401' }, { status: call.http });
      }
      if (call.http !== 200) return Response.json({ error: { message: 'fixture-private-response' } }, { status: call.http });
      if (kind === 'catalog') return Response.json([]);
      if (kind === 'visible') return Response.json({ models: [
        ...service.visible.map(slug => ({ slug, display_name: service.longName && slug === 'gpt-5.4'
          ? 'GPT-5.4 Long Context Vision & Reasoning · For enterprise teams with extended regional availability'
          : slug.toUpperCase(), visibility: 'list' })),
        { slug: 'gpt-5', display_name: 'hidden', visibility: 'hide' },
        { slug: 'not-in-pi', display_name: 'unsupported', visibility: 'list' },
      ] });
      if (kind === 'device') return Response.json({ device_code: 'fixture-private-device', user_code: 'ABCD-EFGH',
        verification_uri: 'https://auth.x.ai/activate', expires_in: 60, interval: 1 });
      if (kind === 'poll' || kind === 'token') {
        service.expected = access + calls.length;
        return Response.json({ id_token: 'fixture-id', access_token: service.expected, refresh_token: 'fixture-refresh',
          scope: 'chatgpt.tokens.use.direct', expires_in: 3600 });
      }
      const text = fault === 'empty' ? '' : fault === 'too-long' ? 'x'.repeat(500) : 'OK';
      const item = { id: 'msg', type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] };
      const events = [
        { type: 'response.created', response: { id: 'resp' } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
        { type: 'response.output_text.delta', output_index: 0, delta: text },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response: { id: 'resp', status: 'completed', output: [item] } },
      ];
      if (fault === 'incomplete') events.pop();
      const sse = url.host === 'api.deepseek.com'
        ? 'data: ' + JSON.stringify({ choices: [{ index: 0, delta: { role: 'assistant', content: text }, finish_reason: 'stop' }] }) + '\n\ndata: [DONE]\n\n'
        : events.map(event => 'event: ' + event.type + '\ndata: ' + JSON.stringify(event) + '\n\n').join('');
      return new Response(sse, { headers: { 'content-type': 'text/event-stream' } });
    },
  };
  return service;
}

export async function loopback(net, service) {
  const send = net.fetch.bind(net);
  const targets = new Map();
  const visible = '/' + crypto.randomUUID();
  service.wire = [];
  const server = process.getBuiltinModule('node:http').createServer(async (req, res) => {
    const target = targets.get(req.url);
    if (!target) { res.writeHead(404).end(); return; }
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const body = Buffer.concat(chunks).toString();
      const index = service.calls.length;
      const reply = await service.fetch(target, { method: req.method, headers: req.headers, body, signal: stop.signal });
      const { kind, authMatched, isolated } = service.calls[index];
      const sse = reply.headers.get('content-type') === 'text/event-stream';
      service.wire.push({ loopback: req.socket.localAddress === '127.0.0.1' && req.socket.remoteAddress === '127.0.0.1',
        kind, method: req.method, authMatched, isolated, sse, status: reply.status });
      res.writeHead(reply.status, { 'Content-Type': reply.headers.get('content-type'),
        'Cache-Control': kind === 'visible' ? 'private, max-age=600' : 'no-store' });
      const text = await reply.text();
      if (sse) {
        const first = text.indexOf('\n\n') + 2;
        res.write(text.slice(0, first));
        setImmediate(() => res.end(text.slice(first)));
      } else res.end(text);
    } catch { res.destroy(); }
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  return {
    async fetch(input, init) {
      const target = input.url ?? String(input);
      const path = target === 'https://api.openai.com/v1/models' ? visible : '/' + crypto.randomUUID();
      targets.set(path, target);
      try {
        return await send(base + path, init);
      } finally { targets.delete(path); }
    },
    close() { server.close(); server.closeAllConnections(); },
  };
}
