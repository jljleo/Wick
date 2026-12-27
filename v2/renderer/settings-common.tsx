import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { Box, ChevronLeft, CloseCircle, Search } from 'reicon-react';
import type { AuthMethod, Failure, ModelCommand, ModelSnapshot } from '../core/model.ts';
import logos from './settings-logos.svg?no-inline';

export type Run = (command: ModelCommand) => Promise<ModelSnapshot | undefined>;
export const methodName = (method: AuthMethod) => method === 'api_key' ? 'API Key' : '账号登录';
export const common = ['openai', 'anthropic', 'google', 'github-copilot', 'openrouter', 'deepseek', 'kimi-coding', 'xai'];
export const messages: Record<Failure, string> = {
  offline: '服务暂不可用，请稍后重试或检查网络和代理。',
  reconnect: '凭据已失效，请重新连接服务商。',
  denied: '服务商拒绝了请求，请检查账号权限。',
  limited: '请求受限，请检查额度或稍后重试。',
  empty: '没有支持图片输入的模型，请刷新或改选服务商。',
  timeout: '等待超时，请重试。', storage: '无法读取或保存本机配置，请检查文件权限和磁盘空间。',
  invalid: '请求无效，请重新操作。', unsafe: '请直接粘贴密钥原文，不能使用环境变量或命令。',
  busy: '操作进行中，请稍后重试。', unsupported: '此连接方式暂不可用。', stale: '这一步已失效，请重新开始。',
  cancelled: '已取消。', unavailable: '模型已不可用，请刷新目录或重新选择。',
  auth: '授权未完成，请检查浏览器授权或回调后重试。',
  model: '未收到有效的文字回复，请重试或切换模型。',
  closing: '正在退出 Wick V2。',
};
export const catalogMessages = { ...messages, timeout: "模型目录刷新超时，请稍后重试。" };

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

type DialogProps = {
  title: string; icon?: ReactNode; children: ReactNode; close(): void; back?: () => void; error?: Failure; step?: string;
};

export function Dialog({ title, icon, children, close, back, error, step }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => {
      dialog.close();
      queueMicrotask(() => {
        if (document.activeElement === document.body) document.querySelector<HTMLElement>('[data-default]')?.focus();
      });
    };
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const target = dialog.querySelector<HTMLElement>('[data-focus]:not(:disabled)')
      ?? dialog.querySelector<HTMLElement>('[aria-label="关闭"]');
    target?.focus();
  }, [step, title]);
  return <dialog ref={ref} aria-labelledby="dialog-title" onCancel={e => { e.preventDefault(); close(); }}
    onKeyDown={event => {
      if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
        event.preventDefault();
        close();
      }
    }}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) close();
    }}>
    <div className="head">
      {back && <button aria-label="返回" className="icon" onClick={back}><ChevronLeft /></button>}
      {icon}
      <h2 id="dialog-title" className="grow">{title}</h2>
      <button aria-label="关闭" className="icon" onClick={close}><CloseCircle /></button>
    </div>
    {error && <p className="note danger" role="alert">{messages[error]}</p>}
    {children}
  </dialog>;
}

export function SearchField({ label, value, update }: { label: string; value: string; update(value: string): void }) {
  return <label className="search">
    <Search aria-hidden="true" />
    <input data-focus type="search" aria-label={label} placeholder={label} value={value} onChange={e => update(e.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
          event.preventDefault();
          event.currentTarget.closest('dialog')?.querySelector<HTMLButtonElement>('.results button.row:not(:disabled)')?.click();
        }
      }} />
  </label>;
}
