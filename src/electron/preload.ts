import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type { WickApi, BridgeResult, CompanionEvent, AppTheme, ProactivityActiveState, VoiceStateSnapshot, VoiceTranscriptDraftEvent } from './contract.ts';
import { IPC_EVENTS, IPC_MANIFEST } from './ipc-manifest.ts';
import type { IpcChannel, IpcMethod, IpcPackArgs } from './ipc-manifest.ts';

function readArg(prefix: string): string | undefined {
  const match = process.argv.find(value => value.startsWith(prefix));
  return match !== undefined ? match.slice(prefix.length) : undefined;
}

const cspNonce = readArg('--wick-csp-nonce=') ?? '';
const themeArg = readArg('--wick-initial-theme=');
const initialTheme: AppTheme = themeArg === 'light' ? 'light' : 'dark';

async function call<T>(channel: IpcChannel, input?: unknown): Promise<T> {
  const result = await ipcRenderer.invoke(channel, input) as BridgeResult<T>;
  if (!result || typeof result !== 'object' || !('ok' in result)) throw new Error('桌面应用返回了无效结果。');
  if (!result.ok) {
    const error = Object.assign(new Error(result.error.message), { code: result.error.code });
    error.name = result.error.code;
    throw error;
  }
  return result.value;
}

// Wire arguments are packed from the manifest, so preload keeps one mechanical binding per method.
function packArguments(packArgs: IpcPackArgs, args: unknown[]): unknown {
  switch (packArgs) {
    case 'none': return undefined;
    case 'optionalEmptyObject': return args[0] ?? {};
    case 'provider': return { provider: args[0] };
    case 'providerAuthType': return { provider: args[0], authType: args[1] };
    case 'authReply': return { value: args[0] };
    default: return args[0];
  }
}

type ApiMethod = Exclude<keyof WickApi, 'onCompanionEvent' | 'onVoiceState' | 'onVoiceTranscriptDraft' | 'onProactivityChanged' | 'getPathForFile'>;
const invoke = <T>(method: IpcMethod) => (...args: unknown[]): Promise<T> =>
  call(IPC_MANIFEST[method].channel as IpcChannel, packArguments(IPC_MANIFEST[method].packArgs, args));

const api = Object.freeze({
  cspNonce, initialTheme,
  ...Object.fromEntries((Object.keys(IPC_MANIFEST) as ApiMethod[]).map(method => [method, invoke(method)])),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  onCompanionEvent: (listener: (event: CompanionEvent) => void) => {
    const wrapped = (_event: IpcRendererEvent, payload: CompanionEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_EVENTS.companionEvent, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_EVENTS.companionEvent, wrapped);
    };
  },
  onVoiceState: (listener: (state: VoiceStateSnapshot) => void) => {
    const wrapped = (_event: IpcRendererEvent, payload: VoiceStateSnapshot) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_EVENTS.voiceState, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_EVENTS.voiceState, wrapped);
    };
  },
  onVoiceTranscriptDraft: (listener: (draft: VoiceTranscriptDraftEvent) => void) => {
    const wrapped = (_event: IpcRendererEvent, payload: VoiceTranscriptDraftEvent) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_EVENTS.voiceTranscriptDraft, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_EVENTS.voiceTranscriptDraft, wrapped);
    };
  },
  onProactivityChanged: (listener: (state: ProactivityActiveState) => void) => {
    const wrapped = (_event: IpcRendererEvent, payload: ProactivityActiveState) => {
      listener(payload);
    };
    ipcRenderer.on(IPC_EVENTS.proactivityChanged, wrapped);
    return () => {
      ipcRenderer.removeListener(IPC_EVENTS.proactivityChanged, wrapped);
    };
  },
}) as WickApi & { cspNonce: string; initialTheme: AppTheme };

const panel = process.argv.includes('--wick-material-panel');
contextBridge.exposeInMainWorld('wick', panel ? Object.freeze({
  cspNonce, initialTheme, materialPanel: api.materialPanel, onCompanionEvent: api.onCompanionEvent,
}) : api);
