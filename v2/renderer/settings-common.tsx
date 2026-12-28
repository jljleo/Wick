import { useEffect } from 'react';
import { Box } from 'reicon-react';
import { Modal, type ModalProps } from './ui/dialog.tsx';
import { modelReasons } from './model-errors.tsx';
import type { AuthMethod, Failure, ModelCommand, ModelSnapshot, ProviderIssue } from '../core/model.ts';
import logos from './settings-logos.svg?no-inline';

export type Run = (command: ModelCommand) => Promise<ModelSnapshot | undefined>;
export const methodName = (method: AuthMethod) => method === 'api_key' ? 'API Key' : '账号登录';
export const common = ['openai', 'anthropic', 'google', 'github-copilot', 'openrouter', 'deepseek', 'kimi-coding', 'xai'];
export const messages: Record<Failure, string> = {
  ...modelReasons,
  offline: '服务暂不可用，请稍后重试或检查网络和代理。',
  reconnect: '凭据已失效，请重新连接服务商。',
  limited: '请求受限，请检查额度或稍后重试。',
  empty: '没有支持图片输入的模型，请刷新或改选服务商。',
  timeout: '等待超时，请重试。', storage: '无法读取或保存本机配置，请检查文件权限和磁盘空间。',
  invalid: '请求无效，请重新操作。', unsafe: '请直接粘贴密钥原文，不能使用环境变量或命令。',
  busy: '操作进行中，请稍后重试。', unsupported: '此连接方式暂不可用。', stale: '这一步已失效，请重新开始。',
  cancelled: '已取消。', unavailable: '模型已不可用，请刷新目录或重新选择。',
  auth: '授权未完成，请检查浏览器授权或回调后重试。',
  truncated: '测试输出已达上限，请降低推理强度或更换模型。',
  closing: '正在退出 Wick V2。',
};
export const catalogMessages = { ...messages, timeout: "模型目录刷新超时，请稍后重试。" };
export const canRetryCatalog = (issue?: ProviderIssue) => !!issue && issue !== 'reconnect';

const providerIcons = new Map<string, string>();
for (const group of [
  ['openai'], ['anthropic'], ['google'], ['github-copilot'], ['openrouter'], ['deepseek'], ['kimi-coding'], ['xai'],
  ['ant-ling'], ['baseten'], ['cerebras'], ['cloudflare-ai-gateway'], ['cloudflare-workers-ai'], ['fireworks'],
  ['google-vertex'], ['groq'], ['huggingface'], ['meta'], ['minimax', 'minimax-cn'], ['mistral'],
  ['moonshotai', 'moonshotai-cn'], ['nvidia'], ['opencode', 'opencode-go'], ['together'], ['vercel-ai-gateway'],
  ['qwen-token-plan', 'qwen-token-plan-cn', 'qwen-token-plan-individual', 'qwen-token-plan-individual-cn'],
  ['xiaomi', 'xiaomi-token-plan-ams', 'xiaomi-token-plan-cn', 'xiaomi-token-plan-sgp'], ['zai', 'zai-coding-cn'],
] as const) {
  for (const id of group) providerIcons.set(id, group[0]);
}

export function Logo({ id }: { id?: string }) {
  const symbol = id && providerIcons.get(id);
  return <span className="logo" aria-hidden="true">{symbol
    ? <svg viewBox="0 0 24 24"><use href={logos + '#' + symbol} /></svg>
    : id ? <strong>{id.charAt(0).toUpperCase()}</strong> : <Box />}</span>;
}

export function Dialog({ error, children, ...props }: ModalProps & { error?: Failure }) {
  // 断开服务商时，打开弹窗的那一行会同时消失。
  useEffect(() => () => queueMicrotask(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-default]')?.focus();
  }), []);
  return <Modal {...props}>
    {error && <p className="note danger" role="alert">{messages[error]}</p>}
    {children}
  </Modal>;
}
