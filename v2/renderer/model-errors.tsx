import { ChevronDown } from 'reicon-react';
import type { HomeError } from '../core/home.ts';
import { Collapsible } from './ui/basic.tsx';

export const modelReasons = {
  'missing-session': '服务商未收到会话标识。请切换到其他服务商的模型。',
  'bad-request': '服务商未接受本次请求，请切换模型。',
  'model-not-found': '未找到模型或服务地址，请刷新模型目录或切换服务商。',
  'rate-limit': '请求过于频繁，请稍后重试。',
  'service-error': '服务暂不可用，请稍后重试。',
  quota: '额度不足，请查看服务商用量或切换服务商。',
  denied: '服务商拒绝了请求，请检查账号权限。',
  model: '未收到有效回复，请重试或切换模型。',
};

const details: Partial<Record<HomeError, string>> = {
  'missing-session': 'HTTP 400 · MissingSessionID',
  'bad-request': 'HTTP 400',
  'model-not-found': 'HTTP 404',
  'rate-limit': 'HTTP 429',
  quota: 'HTTP 429 · insufficient_quota',
  'service-error': 'HTTP 5xx',
};

function reveal(panel: HTMLElement | null) {
  panel?.scrollIntoView({ block: 'nearest' });
}

export function ErrorDetails({ error }: { error: HomeError }) {
  const detail = details[error];
  if (!detail) return null;
  return <Collapsible.Root key={error} render={<span />} className="error-details">
    <Collapsible.Trigger>详情<ChevronDown aria-hidden="true" /></Collapsible.Trigger>
    <Collapsible.Panel render={<span />} ref={reveal}>{detail}</Collapsible.Panel>
  </Collapsible.Root>;
}
