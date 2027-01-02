import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdir, stat } from 'node:fs/promises';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { resolve } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';

export async function resolveModel(dir, explicit) {
  const candidates = explicit ? [resolve(explicit)] : (await readdir(dir).catch(() => []))
    .filter(name => /\.gguf$/i.test(name)).map(name => resolve(dir, name));
  const [file] = candidates;
  if (candidates.length !== 1 || !/\.gguf$/i.test(file) || !(await stat(file).catch(() => null))?.isFile()) {
    throw new Error('需要一个本地 GGUF 文件。请设置 WICK_TEST_GGUF 或在 work/local-model/ 只放一个 .gguf 文件。');
  }
  return file;
}

// Use a direct socket even when Node is configured to use an environment proxy.
function isReady(port, key, alias) {
  return new Promise(done => {
    const req = get({ hostname: '127.0.0.1', port, path: '/v1/models', agent: false,
      headers: { authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(1000) }, response => {
      let json = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { json += chunk; });
      response.on('error', () => done(false));
      response.on('end', () => {
        try { done(response.statusCode === 200 && JSON.parse(json).data.some(item => item.id === alias)); }
        catch { done(false); }
      });
    });
    req.on('error', () => done(false));
  });
}

export async function withServer({ server, model, home, timeout = 90_000, signal }, run) {
  signal?.throwIfAborted();
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(done => socket.close(done));
  // Require this process's random alias even if another listener wins the port race.
  const alias = randomUUID();
  const key = randomUUID();
  const start = performance.now();
  const child = spawn(server, ['--offline', '--host', '127.0.0.1', '--port', String(port),
    '--no-webui', '--no-cache-prompt', '--parallel', '1', '-c', '4096', '-m', model, '--alias', alias], {
    env: { PATH: '/usr/bin:/bin', HOME: home, LLAMA_API_KEY: key }, stdio: 'ignore',
  });
  await once(child, 'spawn');
  const closed = once(child, 'exit');
  try {
    for (;;) {
      signal?.throwIfAborted();
      if (child.exitCode !== null || child.signalCode) throw new Error('llama-server exit ' + (child.exitCode ?? child.signalCode));
      if (performance.now() - start >= timeout) throw new Error('llama-server startup timeout');
      if (await isReady(port, key, alias)) {
        signal?.throwIfAborted();
        return await run({ port, alias, key, readyMs: Math.round(performance.now() - start) });
      }
      await wait(100);
    }
  } finally {
    if (child.exitCode === null && !child.signalCode) {
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 3000);
      try { await closed; } finally { clearTimeout(force); }
    }
  }
}

// Playwright serializes this function into the isolated Electron main process.
export function installTransport({ app, net, shell }, { profile, port, alias, key }) {
  if (!app.isPackaged || app.getPath('userData') !== profile) throw new Error('unexpected profile');
  const send = net.fetch.bind(net);
  const state = globalThis.fixture = { requests: 0, blocked: 0 };
  function block() {
    state.blocked++;
    throw new Error('blocked unexpected local test request');
  }
  shell.openExternal = async () => block();
  net.fetch = async (input, init) => {
    if (state.requests || String(input.url ?? input) !== 'https://api.deepseek.com/chat/completions' ||
        init.method !== 'POST' || init.redirect !== 'error' || init.credentials !== 'omit' || init.cache !== 'no-store') block();
    const body = JSON.parse(init.body);
    const message = body.messages?.[0];
    if (body.model !== 'deepseek-flash' || body.messages?.length !== 1 || message?.role !== 'user' ||
        message.content !== 'Reply only with OK.' || body.tools || body.stream !== true) block();
    state.requests++;
    const wire = state.wire = { budget: body.max_tokens ?? body.max_completion_tokens, effort: body.reasoning_effort };
    const start = performance.now();
    const response = await send('http://127.0.0.1:' + port + '/v1/chat/completions', {
      method: 'POST', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: init.signal,
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + key },
      body: JSON.stringify({ model: alias, messages: [{ role: 'user', content: message.content }], stream: true,
        max_tokens: wire.budget, reasoning_effort: wire.effort }),
    });
    wire.status = response.status;
    wire.sse = response.headers.get('content-type')?.startsWith('text/event-stream');
    state.inspect = (async () => {
      const reader = response.clone().body.pipeThrough(new TextDecoderStream()).getReader();
      let pending = '';
      let reply = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        const lines = (pending + value).split('\n');
        pending = lines.pop();
        for (const line of lines) {
          if (!line.startsWith('data:') || line.trimEnd() === 'data: [DONE]') continue;
          const choice = JSON.parse(line.slice(5)).choices?.[0];
          if (choice?.delta?.content) reply += choice.delta.content;
          if (choice?.delta?.content?.trim()) {
            wire.firstTextMs ??= Math.round(performance.now() - start);
            wire.text = true;
          }
          if (choice?.finish_reason) wire.stop = choice.finish_reason;
        }
      }
      wire.repliedOK = /^ok[.!。！]?$/i.test(reply.trim());
    })().catch(() => { wire.invalidStream = true; });
    return response;
  };
}
