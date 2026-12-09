import { z } from 'zod';

export const modelFailureSchema = z.object({
  code: z.enum(['authentication', 'quota', 'network', 'aborted', 'unknown']),
  detail: z.string().max(1000).nullable(),
}).strict();
export type ModelFailure = z.infer<typeof modelFailureSchema>;
type ModelFailureDiagnostic = {
  type?: string;
  timestamp?: number;
  error?: { code?: string | number };
  details?: Record<string, unknown>;
};
type ModelFailureSignal = {
  rawStopReason?: string | null;
  diagnostics?: ModelFailureDiagnostic[] | null;
};

const messages: Record<ModelFailure['code'], string> = {
  authentication: '模型认证失败或已失效。请重新连接供应商账号，再继续任务。',
  quota: '模型额度或请求频率已达上限。请检查账号额度后再继续任务。',
  network: '无法连接模型服务，或供应商暂时不可用。请检查网络后重试。',
  aborted: '模型请求已中止。已保留原要求，可核对后继续。',
  unknown: '模型请求失败。请查看技术详情并重试；如持续失败，请检查模型配置。',
};

export function redact(detail: string) {
  return detail
    .replace(/\bBearer\s+[^\s,;]+/gi, 'Bearer [已隐藏]')
    .replace(/\b(authorization)\s*[:=]\s*(?:bearer|basic|digest|token)?\s*[^\s,;]+/gi, '$1=[已隐藏]')
    .replace(/\b(api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|secret[_-]?key|aws[_-]?access[_-]?key[_-]?id|aws[_-]?secret[_-]?access[_-]?key|aws[_-]?session[_-]?token|password|passwd)\s*[:=]\s*['"]?[^\s,;'"&]+/gi,
      '$1=[已隐藏]')
    .replace(/([?&](?:key|api[_-]?key|access[_-]?token|refresh[_-]?token|session[_-]?token|client[_-]?secret|token|secret|signature|sig)=)[^&#\s]+/gi,
      '$1[已隐藏]')
    .replace(/\bsk-[A-Za-z0-9_-]+/g, '[已隐藏]');
}

function codeFromText(text: string): ModelFailure['code'] | null {
  if (/\b(429|402|quota|insufficient_quota|quota_exceeded|rate.?limit(?:ed|_exceeded)?|too many requests|billing|credit|usage limit)\b|额度|频率/.test(text)) {
    return 'quota';
  }
  if (/\b(401|403|unauthori[sz]ed|unauthenticated|invalid_grant|authentication|token expired|invalid token|invalid_api_key|api key|permission denied|forbidden)\b|认证|failed to extract accountid from token|no account id in token/.test(text)) {
    return 'authentication';
  }
  if (/\b(408|425|5\d{2}|fetch failed|econnreset|enotfound|etimedout|econnrefused|eai_again|network|network_error|socket hang up|overloaded|bad gateway|service unavailable|gateway timeout|und_err_[a-z_]+)\b/.test(text)) {
    return 'network';
  }
  if (/\b(abort(?:ed)?|cancel(?:ed|led)?)\b|中止|取消/.test(text)) return 'aborted';
  return null;
}

function codeFromSignal(signal: ModelFailureSignal): ModelFailure['code'] | null {
  const values: Array<string | number> = [];
  if (signal.rawStopReason) values.push(signal.rawStopReason);
  for (const diagnostic of signal.diagnostics ?? []) {
    if (diagnostic.error?.code !== undefined) values.push(diagnostic.error.code);
    const details = diagnostic.details;
    if (!details) continue;
    for (const key of ['status', 'statusCode', 'errorCode', 'code']) {
      const value = details[key];
      if (typeof value === 'string' || typeof value === 'number') values.push(value);
    }
  }
  return values.length ? codeFromText(values.join(' ').toLowerCase()) : null;
}

export function classifyModelFailure(
  stopReason: 'error' | 'aborted',
  detail?: string | null,
  signal: ModelFailureSignal = {},
): ModelFailure {
  const clean = detail?.trim() ? redact(detail.trim()).slice(0, 1000) : null;
  const signalCode = codeFromSignal(signal);
  if (stopReason === 'aborted' || signalCode === 'aborted') {
    return { code: 'aborted', detail: clean };
  }
  const code = signalCode ?? codeFromText(clean?.toLowerCase() ?? '') ?? 'unknown';
  return { code, detail: clean };
}

export function modelFailureMessage(failure: ModelFailure) {
  return messages[failure.code];
}
