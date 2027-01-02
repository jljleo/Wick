import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { controlledService } from './model-service.mjs';
import { newProfile } from './home-fixtures.mjs';
import { openHomeStore } from '../main/home-store.ts';
import { openModels } from '../main/models.ts';
import { createModelHost } from '../main/model-host.ts';
import { createHome } from '../main/home-host.ts';
import { toHome, fromHome } from '../core/home-protocol.ts';
import { homeDriver } from '../pi/home-driver.ts';
import { observeRenewals } from '../pi/renewal.ts';

export async function homeFixture(t, selected = { providerId: 'openai', modelId: 'gpt-5.4' }, windows) {
  const service = controlledService();
  let store, modelHost, host, driver, events;
  t.after(async () => {
    service.release?.();
    await host?.shutdown();
    await modelHost?.shutdown();
  });
  const root = await newProfile(t);
  const payloads = [];
  service.usage = { input_tokens: 123, output_tokens: 4, total_tokens: 127 };
  service.observe = body => payloads.push(body);
  t.mock.method(globalThis, 'fetch', observeRenewals(service.fetch));
  const models = await openModels(root);
  await models.directory.login('openai', 'api_key', { prompt: async () => service.key, notify() {} });
  if (selected.providerId !== 'openai') {
    await models.directory.login(selected.providerId, 'api_key', { prompt: async () => service.key, notify() {} });
  }
  await models.select(selected);
  const published = [], completedCalls = [];
  const trace = { root, service, payloads, published, completedCalls, failures: [],
    get app() { return host; }, get store() { return store; }, get models() { return modelHost; },
    get events() { return events; }, get driver() { return driver; },
    send(text, operationId = randomUUID()) { return host.submit({ text, operationId }); },
    rows() { return store.history().items; },
    async start() {
      modelHost = await createModelHost(root, { changed: () => host?.modelChanged(), openExternal: async () => {} });
      store = openHomeStore(root);
      host = createHome(store, {
        model: () => modelHost, windows,
        open: handlers => {
          events = handlers;
          driver = homeDriver(join(root, 'home'), async (request, signal) => {
            const ask = fromHome.parse({ type: 'ask', request });
            const result = await handlers.call(ask.request, signal);
            trace.onReply?.(result);
            toHome.parse({ type: 'reply', requestId: request.requestId, result });
            completedCalls.push({ kind: request.kind, ok: result.ok });
            return result;
          }, e => {
            if (trace.defer) trace.held = e;
            else handlers.event(e);
          }, async (request, signal) => {
            const tool = fromHome.parse({ type: 'tool', ...request });
            await trace.onTool?.(tool);
            const result = await handlers.tool(tool, signal);
            const command = toHome.parse({ type: 'tool_result', callId: tool.callId, reply: { ok: true, result } });
            return command.reply.result;
          });
          return driver;
        },
        changed() { trace.onChange?.(); },
        published(id, text) { published.push({ id, text, stored: store.answer(id) }); },
        failed(runId) {
          trace.failures.push({ runId, status: trace.rows().at(-1).status });
          trace.onFailure?.();
        },
        accepted() {},
      });
      await host.ready();
    },
    async quit() { await host.shutdown(); await modelHost.shutdown(); },
  };
  await trace.start();
  return trace;
}
