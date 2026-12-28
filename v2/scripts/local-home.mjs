// Playwright runs this guard in the packaged Electron main process, once per test launch.
export function installLocalHome({ app, net, shell, ipcMain }, { profile, port, key, alias, messages }) {
  if (!app.isPackaged || app.getPath('userData') !== profile ||
      !/[/\\]wick-v2-smoke-[a-z0-9]+$/.test(profile) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('unexpected profile');
  }
  const send = net.fetch.bind(net);
  const f = globalThis.fixture = { blocked: 0, sent: 0, events: [] };
  function block() { f.blocked++; throw new Error('blocked local request'); }
  shell.openExternal = async () => block();
  ipcMain.on('voice:receipt', (_, cmd) => f.events.push({ name: cmd.event, at: Date.now(), answerId: cmd.answerId }));
  net.fetch = async (input, init) => {
    if (f.sent || String(input.url ?? input) !== 'https://api.deepseek.com/chat/completions' ||
        init.method !== 'POST' || init.redirect !== 'error' || init.cache !== 'no-store' || init.credentials !== 'omit' ||
        new Headers(init.headers).get('authorization') !== 'Bearer fixture-local-only') block();
    const body = JSON.parse(init.body);
    const budget = body.max_tokens ?? body.max_completion_tokens;
    if (!Array.isArray(body.messages) || body.model !== 'deepseek-flash' || body.tools || body.stream !== true ||
        body.messages.length !== messages.length || !Number.isInteger(budget) || budget < 1 || budget > 4096) block();
    if (body.messages.some((message, index) => {
      const text = typeof message.content === 'string' ? message.content :
        message.content?.length === 1 && message.content[0].type === 'text' ? message.content[0].text : undefined;
      return message.role !== messages[index].role || text !== messages[index].content;
    })) block();
    f.sent++;
    f.wire = { messages: messages.length, budget, sent: Date.now() };
    const res = await send('http://127.0.0.1:' + port + '/v1/chat/completions', {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: init.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: alias, messages, stream: true, stream_options: { include_usage: true },
        max_tokens: budget, temperature: 0 }),
    });
    f.wire.status = res.status;
    f.wire.sse = res.headers.get('content-type')?.startsWith('text/event-stream');
    f.inspect = (async () => {
      const reader = res.clone().body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (pending + value).split('\n');
        pending = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:') || line.includes('[DONE]')) continue;
          const payload = JSON.parse(line.slice(5));
          const choice = payload.choices?.[0];
          if (choice?.delta?.content?.trim()) f.wire.firstText ??= Date.now();
          if (choice?.finish_reason) f.wire.finish = choice.finish_reason;
          if (payload.usage?.total_tokens) f.wire.tokens = payload.usage.total_tokens;
        }
      }
    })().catch(() => { f.wire.invalid = true; });
    return res;
  };
}
