import { net } from 'electron';
import { createPiRuntime, piCatalog, probePiModel, refreshPiCatalog, piInstallationId, clearOpenAIAccountCache, completePiJson } from './pi-agent.ts';
import type { ProviderRefreshFailure } from './pi-agent.ts';
import { piWorkerInputSchema } from './pi-contract.ts';
import type { PiWorkerOutput, PiPrompt } from './pi-contract.ts';
import { UserError } from '../storage/domain.ts';
import { authenticationFailure } from './pi-auth.ts';
import { createStructuredLogger } from '../core/logging.ts';

// Pi SDK uses global fetch. In Electron, route it through Chromium so OAuth/model requests obey the app/system proxy instead of Node's direct network stack.
globalThis.fetch = ((input, init) => net.fetch(input instanceof URL ? input.toString() : input, init)) as typeof fetch;

// Control-plane only: provider auth, catalog inspection and model probes. Resident Run sessions live in pi-session-worker.
const port = process.parentPort;
const logger = createStructuredLogger({ service: 'pi-control-worker', destination: process.env.GOALLEAD_LOG_FILE });
const post = (message: PiWorkerOutput) => { if (port) port.postMessage(message); else if (process.connected) process.send?.(message); };
const controller = new AbortController();
let started = false;
let reply: ((value: string) => void) | null = null;
const finish = () => { setTimeout(() => process.exit(0), 20); };
async function receive(raw: unknown) {
  logger.debug('worker.receive', { kind: raw && typeof raw === 'object' && 'kind' in raw ? String(raw.kind) : 'unknown' });
  const parsed = piWorkerInputSchema.safeParse(raw);
  if (!parsed.success) { logger.warn('worker.invalid_input'); post({ kind: 'error', message: '模型请求格式无效。' }); finish(); return; }
  const message = parsed.data;
  logger.info('worker.start', { kind: message.kind });
  if (message.kind === 'stop') { controller.abort(); return; }
  if (message.kind === 'auth_reply') { const resolve = reply; reply = null; resolve?.(message.value); return; }
  if (started) { post({ kind: 'error', message: '模型服务已经在运行任务。' }); return; }
  started = true;
  let loginRuntime: Awaited<ReturnType<typeof createPiRuntime>> | null = null;
  let activeRuntime: Awaited<ReturnType<typeof createPiRuntime>> | null = null;
  try {
    const runtime = await createPiRuntime(message.directory);
    activeRuntime = runtime;
    if (message.kind === 'login') loginRuntime = runtime;
    if (message.kind === 'login') {
      const deviceId = message.authType === 'oauth' ? await piInstallationId(message.directory) : null;
      await runtime.login(message.provider, message.authType, {
        signal: controller.signal,
        notify: event => {
          if (event.type === 'auth_url') post({ kind: 'auth', message: '请在浏览器完成授权。', url: event.url, code: null });
          else if (event.type === 'device_code') post({ kind: 'auth', message: '请在浏览器完成授权并输入设备码。', url: event.verificationUri, code: event.userCode });
          else if (event.type === 'progress') post({ kind: 'auth', message: '正在完成授权…', url: null, code: null });
          // Raw provider diagnostics and credentials are not forwarded to the renderer or project log.
        },
        prompt: prompt => new Promise<string>((resolve, reject) => {
          const signal = prompt.signal ? AbortSignal.any([controller.signal, prompt.signal]) : controller.signal;
          if (signal.aborted) { reject(new Error('Authentication cancelled')); return; }
          const normalized: PiPrompt = { type: prompt.type, message: prompt.message.slice(0, 2000),
            options: prompt.type === 'select' ? prompt.options.map(option => ({ id: option.id, label: option.label })) : [] };
          const abort = () => { reply = null; post({ kind: 'prompt', prompt: null }); reject(new Error('Authentication cancelled')); };
          reply = value => { signal.removeEventListener('abort', abort); post({ kind: 'prompt', prompt: null }); resolve(value); };
          signal.addEventListener('abort', abort, { once: true });
          post({ kind: 'prompt', prompt: normalized });
        }),
      }, { agentName: 'WALLA', ...(deviceId ? { getDeviceId: () => deviceId } : {}) });
    }
    if (message.kind === 'logout') {
      await runtime.logout(message.provider);
      if (message.provider === 'openai') await clearOpenAIAccountCache(message.directory);
    }
    if (message.kind === 'complete_json') {
      const result = await completePiJson(runtime, {
        provider: message.provider,
        model: message.model,
        thinkingLevel: message.thinkingLevel,
        systemPrompt: message.systemPrompt,
        userPrompt: message.userPrompt,
        signal: controller.signal,
      });
      post({ kind: 'complete_result', rawText: result.rawText, ...(result.usage ? { usage: result.usage } : {}) });
      await runtime.settleCredentialWrites().catch(() => {});
      post({ kind: 'done' });
      return;
    }
    const onProviderError = (detail: ProviderRefreshFailure) => logger.warn('catalog.provider_failed', detail);
    const cachedCatalog = () => piCatalog(runtime, controller.signal, fetch, {
      allowNetwork: false, cacheDirectory: message.directory, onProviderError,
    });
    let catalog: Awaited<ReturnType<typeof cachedCatalog>>;
    if (message.kind === 'probe') {
      // A provider refresh failure must not skip a probe of an already selected model.
      catalog = await refreshPiCatalog(runtime, {
        providers: [message.provider], force: true, signal: controller.signal,
        cacheDirectory: message.directory, onProviderError,
      }).catch(cachedCatalog);
    } else if (message.kind === 'login') {
      catalog = await refreshPiCatalog(runtime, {
        providers: [message.provider], force: true, signal: controller.signal,
        cacheDirectory: message.directory, onProviderError,
      });
    } else if (message.kind === 'inspect' && message.mode && message.mode !== 'cache') {
      catalog = await refreshPiCatalog(runtime, {
        force: message.mode === 'force', signal: controller.signal,
        cacheDirectory: message.directory, onProviderError,
      });
    } else {
      catalog = await cachedCatalog();
    }
    let probeResult: { ok: boolean; message: string } | null = null;
    if (message.kind === 'probe') {
      const supplier = catalog.find(item => item.id === message.provider);
      if (!supplier) probeResult = { ok: false, message: '未找到所选供应商。' };
      else if (!supplier.configured) probeResult = { ok: false, message: '该供应商尚未完成账号或密钥认证。' };
      else if (!supplier.models.some(item => item.id === message.model)) {
        probeResult = { ok: false, message: '模型目录中暂未找到所选模型。' };
      } else {
        probeResult = await probePiModel(runtime, {
          provider: message.provider,
          model: message.model,
          signal: controller.signal,
        });
      }
    }
    await runtime.settleCredentialWrites().catch(() => {});
    if (controller.signal.aborted) {
      if (message.kind === 'login') {
        post({ kind: 'auth_state', provider: message.provider, configured: runtime.hasConfiguredAuth(message.provider) });
      }
      post({ kind: 'error', message: '模型操作已取消。' });
      return;
    }
    post({ kind: 'catalog', catalog });
    if (probeResult) post({ kind: 'probe_result', ...probeResult });
    post({ kind: 'done' });
    logger.info('worker.done', { kind: message.kind, providers: catalog.length });
  } catch (error) {
    await activeRuntime?.settleCredentialWrites().catch(() => {});
    logger.warn('worker.failed', { kind: message.kind, aborted: controller.signal.aborted, errorName: error instanceof Error ? error.name : typeof error });
    if (message.kind === 'login' && controller.signal.aborted && loginRuntime) {
      try { post({ kind: 'auth_state', provider: message.provider, configured: loginRuntime.hasConfiguredAuth(message.provider) }); }
      catch { /* If the state cannot be read, the host reports an unknown configuration instead of claiming it is unchanged. */ }
    }
    post({ kind: 'error', message: controller.signal.aborted ? '模型操作已取消。'
      : message.kind === 'login' ? authenticationFailure(error)
      : error instanceof UserError ? error.message : '模型请求失败，请检查配置、认证与模型可用性。' });
  } finally {
    await activeRuntime?.settleCredentialWrites().catch(() => {});
    finish();
  }
}
if (port) { port.on('message', event => { void receive(event.data); }); }
else { process.on('message', message => { void receive(message); }); process.on('disconnect', () => { controller.abort(); finish(); }); }
