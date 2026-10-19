import { createPiRuntime, piCatalog, runPi, piInstallationId } from './pi-agent.ts';
import { piWorkerInputSchema } from './pi-contract.ts';
import type { PiWorkerOutput, PiPrompt } from './pi-contract.ts';
import { UserError } from './domain.ts';
import { authenticationFailure } from './pi-auth.ts';
import { randomUUID } from 'node:crypto';

// Electron utilityProcess and the Node integration-test host use the same validated messages.
const port = process.parentPort;
const post = (message: PiWorkerOutput) => { if (port) port.postMessage(message); else if (process.connected) process.send?.(message); };
const controller = new AbortController();
let started = false;
let reply: ((value: string) => void) | null = null;
const permissions = new Map<string, (approved: boolean) => void>();
const finish = () => { setTimeout(() => process.exit(0), 20); };
async function receive(raw: unknown) {
  const parsed = piWorkerInputSchema.safeParse(raw);
  if (!parsed.success) { post({ kind: 'error', message: '模型请求格式无效。' }); finish(); return; }
  const message = parsed.data;
  if (message.kind === 'stop') { controller.abort(); return; }
  if (message.kind === 'auth_reply') { const resolve = reply; reply = null; resolve?.(message.value); return; }
  if (message.kind === 'permission_reply') { const resolve = permissions.get(message.requestId); permissions.delete(message.requestId); resolve?.(message.approved); return; }
  if (started) { post({ kind: 'error', message: '模型服务已经在运行任务。' }); return; }
  started = true;
  try {
    const runtime = await createPiRuntime(message.directory);
    if (message.kind === 'login') {
      const deviceId = message.authType === 'oauth' ? await piInstallationId(message.directory) : null;
      await runtime.login(message.provider, message.authType, {
        signal: controller.signal,
        notify: event => {
          if (event.type === 'auth_url') post({ kind: 'auth', message: '请在浏览器完成授权，然后等待应用保存凭证。', url: event.url, code: null });
          else if (event.type === 'device_code') post({ kind: 'auth', message: '请打开官方验证页面并输入设备码。', url: event.verificationUri, code: event.userCode });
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
      }, { agentName: 'CodeLead', ...(deviceId ? { getDeviceId: () => deviceId } : {}) });
    }
    if (message.kind === 'logout') {
      await runtime.logout(message.provider);
    }
    if (message.kind === 'run') {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(message.settings.timeoutMinutes * 60_000)]);
      const result = await runPi({ directory: message.directory, runtime, settings: message.settings, request: message.request,
        signal, onEvent: event => {
          post({ kind: 'event', event: { ...event, kind: event.kind } });
        },
        askPermission: (command, cwd, permissionSignal) => new Promise<boolean>((resolve, reject) => {
          const requestId = randomUUID();
          const abort = () => { permissions.delete(requestId); reject(new UserError('命令审批已取消。')); };
          if (permissionSignal.aborted) { abort(); return; }
          permissions.set(requestId, approved => { permissionSignal.removeEventListener('abort', abort); resolve(approved); });
          permissionSignal.addEventListener('abort', abort, { once: true });
          post({ kind: 'permission', requestId, command, cwd });
        }),
      });
      post({ kind: 'result', result });
    } else post({ kind: 'catalog', catalog: await piCatalog(runtime, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)])) });
    post({ kind: 'done' });
  } catch (error) {
    post({ kind: 'error', message: controller.signal.aborted ? '模型操作已取消。'
      : message.kind === 'login' ? authenticationFailure(error)
      : error instanceof UserError ? error.message : '模型请求失败，请检查配置、认证与模型可用性。' });
  } finally { finish(); }
}
if (port) { port.on('message', event => { void receive(event.data); }); }
else { process.on('message', message => { void receive(message); }); process.on('disconnect', () => { controller.abort(); finish(); }); }
