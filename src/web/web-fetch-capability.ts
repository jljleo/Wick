import { lookup as dnsLookup } from 'node:dns/promises';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import type { CapabilityAdapter, CapabilityOutcome, CapabilityRun, CapabilitySession } from '../core/capability-hub.ts';
import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';
import { ZodError } from 'zod';
import { UserError } from '../storage/domain.ts';
import {
  WEB_FETCH_CAPABILITY_ID,
  WEB_FETCH_MAX_BYTES,
  WEB_FETCH_MAX_REDIRECTS,
  WEB_FETCH_MAX_TEXT_CHARS,
  WEB_FETCH_TIMEOUT_MS,
  webFetchActionSchema,
  type WebFetchAction,
  type WebFetchAddress,
  type WebFetchRequestInit,
  type WebFetchResult,
  type WebFetchTransport,
} from './web-fetch-contract.ts';

class FetchFailure extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

const redirectStatuses = new Set([301, 302, 303, 307, 308]);
const textualTypes = new Set([
  'application/json',
  'application/ld+json',
  'application/problem+json',
  'application/manifest+json',
  'application/xml',
  'application/xhtml+xml',
  'application/rss+xml',
  'application/atom+xml',
]);
const antiBotMarkers = [
  'just a moment',
  'attention required',
  'verify you are human',
  'checking your browser',
  'cf-challenge',
  'captcha',
  'unusual traffic',
  '人机验证',
  '访问验证',
  '安全验证',
];

function isBlockedV4(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === undefined || b === undefined) return true;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 255 && octets.every(octet => octet === 255)) return true;
  return false;
}

function expandIpv6Groups(groups: string[]): string[] | null {
  const last = groups.at(-1);
  if (!last || !last.includes('.')) return groups;
  const octets = last.split('.').map(Number);
  if (octets.length !== 4 || octets.some(octet => !Number.isInteger(octet) || octet < 0 || octet > 255)) return null;
  const [a = 0, b = 0, c = 0, d = 0] = octets;
  return [...groups.slice(0, -1), ((a << 8) | b).toString(16), ((c << 8) | d).toString(16)];
}

function ipv6Bytes(address: string): Uint8Array | null {
  const zone = address.indexOf('%');
  const normalized = (zone >= 0 ? address.slice(0, zone) : address).toLowerCase();
  const halves = normalized.split('::');
  if (halves.length > 2) return null;
  const head = expandIpv6Groups(halves[0] ? halves[0].split(':') : []);
  const tail = halves.length === 2 && halves[1] ? expandIpv6Groups(halves[1].split(':')) : [];
  if (!head || !tail) return null;
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 0 : missing !== 0) return null;
  const groups = [...head, ...Array.from({ length: missing }, () => '0'), ...tail];
  const bytes = new Uint8Array(16);
  for (const [index, group] of groups.entries()) {
    const value = Number.parseInt(group, 16);
    if (!Number.isInteger(value) || value < 0 || value > 0xffff) return null;
    bytes[index * 2] = value >> 8;
    bytes[index * 2 + 1] = value & 0xff;
  }
  return bytes;
}

function isBlockedV6(bytes: Uint8Array): boolean {
  const firstTenZero = bytes.slice(0, 10).every(byte => byte === 0);
  if (firstTenZero && bytes[10] === 0xff && bytes[11] === 0xff) return isBlockedV4([...bytes.slice(12)]);
  if (bytes.slice(0, 12).every(byte => byte === 0)) return true;
  if ((bytes[0] ?? 0) === 0xfe && ((bytes[1] ?? 0) & 0xc0) === 0x80) return true;
  if (((bytes[0] ?? 0) & 0xfe) === 0xfc) return true;
  return false;
}

/** Blocks loopback, private, link-local, CGNAT and IPv4-mapped equivalents. Unparseable input is blocked. */
export function isBlockedIpAddress(address: string): boolean {
  const zone = address.indexOf('%');
  const normalized = zone >= 0 ? address.slice(0, zone) : address;
  const family = isIP(normalized);
  if (family === 4) return isBlockedV4(normalized.split('.').map(Number));
  if (family === 6) {
    const bytes = ipv6Bytes(normalized);
    return bytes ? isBlockedV6(bytes) : true;
  }
  return true;
}

/** Only credential-free http(s) URLs are accepted; anything else becomes a structured error later. */
export function parseFetchUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new FetchFailure('INVALID_URL', '网页地址格式无效。');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new FetchFailure('INVALID_URL', '仅支持 http 或 https 网页地址。');
  }
  if (url.username || url.password) throw new FetchFailure('INVALID_URL', '网页地址不能包含账号或密码。');
  if (!url.hostname) throw new FetchFailure('INVALID_URL', '网页地址缺少主机名。');
  return url;
}

function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    const lowered = entity.toLowerCase();
    if (lowered.startsWith('#x')) {
      const code = Number.parseInt(lowered.slice(2), 16);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    if (lowered.startsWith('#')) {
      const code = Number.parseInt(lowered.slice(1), 10);
      return Number.isInteger(code) && code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
    return named[lowered] ?? match;
  });
}

function normalizeText(value: string): string {
  return value
    .replace(/\r/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripTags(value: string): string {
  return normalizeText(decodeEntities(value.replace(/<[^>]*>/g, ' ')));
}

function truncate(value: string, maxChars: number): { text: string; truncated: boolean } {
  if (value.length <= maxChars) return { text: value, truncated: false };
  let end = maxChars;
  const last = value.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end -= 1;
  return { text: value.slice(0, end), truncated: true };
}

/** Extracts a bounded readable projection; no DOM execution and no layout inspection. */
export function extractReadableHtml(html: string, baseUrl: string, maxChars: number = WEB_FETCH_MAX_TEXT_CHARS): {
  title: string;
  text: string;
  links: Array<{ text: string; url: string }>;
  looksLikeEmptySpa: boolean;
  truncated: boolean;
} {
  const withoutComments = html.replace(/<!--[\s\S]*?-->/g, '');
  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(withoutComments);
  const title = truncate(stripTags(titleMatch?.[1] ?? ''), 300).text;

  const scripts = withoutComments.match(/<script\b[^>]*>[\s\S]*?<\/script>/gi) ?? [];
  const scriptBytes = scripts.reduce((total, script) => total + script.length, 0);

  const links: Array<{ text: string; url: string }> = [];
  const seen = new Set<string>();
  const linkPattern = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  for (const match of withoutComments.matchAll(linkPattern)) {
    if (links.length >= 40) break;
    const href = decodeEntities(match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (!href || href.startsWith('#') || href.toLowerCase().startsWith('javascript:')) continue;
    let resolved: URL;
    try {
      resolved = new URL(href, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.username || resolved.password) continue;
    const url = resolved.toString();
    if (seen.has(url)) continue;
    seen.add(url);
    links.push({ text: truncate(stripTags(match[4] ?? ''), 200).text, url: truncate(url, 2048).text });
  }

  const withoutHidden = withoutComments
    .replace(/<(script|style|noscript|svg|template)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ');
  const withBreaks = withoutHidden
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|header|footer|blockquote|pre|main|aside|nav)\s*>/gi, '\n');
  const readable = normalizeText(decodeEntities(withBreaks.replace(/<[^>]*>/g, ' ')));
  const bounded = truncate(readable, maxChars);
  const looksLikeEmptySpa = bounded.text.length < 200
    && scriptBytes >= 1500
    && /<div[^>]+id=["'](?:root|app|__next)["'][^>]*>\s*<\/div>/i.test(withoutComments);

  return { title, text: bounded.text, links, looksLikeEmptySpa, truncated: bounded.truncated };
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        throw new FetchFailure('RESPONSE_TOO_LARGE', `网页内容超过 ${Math.round(maxBytes / 1024 / 1024)} MiB 上限。`);
      }
      chunks.push(value);
    }
  } catch (error) {
    await reader.cancel().catch(() => {});
    throw error;
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function charsetOf(contentType: string): string {
  const match = /charset\s*=\s*"?([^";]+)/i.exec(contentType);
  return match?.[1]?.trim() || 'utf-8';
}

function decodeBody(bytes: Uint8Array, contentType: string): string {
  try {
    return new TextDecoder(charsetOf(contentType), { fatal: false }).decode(bytes);
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  }
}

function isTextual(mime: string): boolean {
  return mime === '' || mime.startsWith('text/') || textualTypes.has(mime);
}

export function pinnedFetch(input: string, init: WebFetchRequestInit = {}): Promise<Response> {
  const url = new URL(input);
  const addresses = init.addresses ?? [];
  if (!addresses.length) return Promise.reject(new Error('未提供已验证的连接地址。'));
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  const headers = Object.fromEntries(new Headers(init.headers).entries());
  headers.host = url.host;
  const noBody = new Set([101, 204, 205, 304]);
  return new Promise<Response>((resolve, reject) => {
    let index = 0;
    const attempt = () => {
      const target = addresses[index];
      if (!target) { reject(new Error('已验证的连接地址均不可用。')); return; }
      const options = {
        hostname: target.address,
        family: target.family,
        port: url.port ? Number(url.port) : undefined,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        headers,
        signal: init.signal ?? undefined,
      };
      // Bind the socket to the validated address; TLS still verifies the original hostname.
      const request = url.protocol === 'https:'
        ? httpsRequest({ ...options, ...(isIP(hostname) ? {} : { servername: hostname }) })
        : httpRequest(options);
      let responded = false;
      request.once('response', response => {
        responded = true;
        try {
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
            else if (value !== undefined) responseHeaders.set(name, value);
          }
          const status = response.statusCode ?? 502;
          if (status === 101) {
            response.resume();
            reject(new Error('服务器返回不支持的协议升级。'));
            return;
          }
          if (noBody.has(status)) {
            response.resume();
            resolve(new Response(null, { status, headers: responseHeaders }));
            return;
          }
          resolve(new Response(Readable.toWeb(response) as ReadableStream<Uint8Array>, {
            status, headers: responseHeaders,
          }));
        } catch (error) {
          response.resume();
          reject(error);
        }
      });
      request.once('error', error => {
        if (!responded && index + 1 < addresses.length) { index += 1; attempt(); return; }
        reject(error);
      });
      request.end();
    };
    attempt();
  });
}

function defaultTransport(): WebFetchTransport {
  return {
    lookup: async hostname => (await dnsLookup(hostname, { all: true, verbatim: true }))
      .map(entry => ({ address: entry.address, family: entry.family as 4 | 6 })),
    fetch: pinnedFetch,
  };
}

export type WebFetchCapabilityOptions = {
  transport?: WebFetchTransport;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

export class WebFetchCapability implements CapabilityAdapter {
  readonly id = WEB_FETCH_CAPABILITY_ID;
  #transport: WebFetchTransport;
  #timeoutMs: number;
  #maxBytes: number;
  #maxRedirects: number;

  constructor(options: WebFetchCapabilityOptions = {}) {
    this.#transport = options.transport ?? defaultTransport();
    this.#timeoutMs = options.timeoutMs ?? WEB_FETCH_TIMEOUT_MS;
    this.#maxBytes = options.maxBytes ?? WEB_FETCH_MAX_BYTES;
    this.#maxRedirects = options.maxRedirects ?? WEB_FETCH_MAX_REDIRECTS;
  }

  async execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome> {
    try {
      const action = webFetchActionSchema.parse(payload);
      const result = await this.#fetchPage(run, action);
      const suffix = result.escalationHint ? `（${result.escalationHint}）` : '';
      return {
        data: result,
        event: {
          kind: 'status',
          text: `已读取网页：${result.title || result.finalUrl}${suffix}`,
          exitCode: null,
        },
      };
    } catch (error) {
      const failure = this.#classify(run, error);
      return {
        event: run.active() ? { kind: 'error', text: `网页读取失败 [${failure.code}]：${failure.message}`, exitCode: null } : null,
        error: failure,
      };
    }
  }

  formatContextPrompt(_context: unknown): string | null {
    return null;
  }

  async resolveArtifactPath(_input: { session: CapabilitySession; event: AgentStoredEvent; path: string }): Promise<string | null> {
    return null;
  }

  async captureMilestone(_run: CapabilityRun, _reason: 'delivery' | 'user_input') {
    return null;
  }

  isOutcomeUncertain(_run: AgentTurn | null | undefined, _events: AgentStoredEvent[] | undefined): boolean {
    return false;
  }

  async cleanupSession(_sessionId: string): Promise<void> {}

  #classify(run: CapabilityRun, error: unknown): { code: string; message: string } {
    if (error instanceof FetchFailure) return { code: error.code, message: error.message };
    if (error instanceof ZodError) return { code: 'INVALID_REQUEST', message: error.issues[0]?.message ?? '网页读取参数无效。' };
    if (error instanceof UserError) return { code: 'INVALID_URL', message: error.message };
    if (run.signal.aborted) return { code: 'ABORTED', message: '网页读取已取消。' };
    if (error instanceof Error && error.name === 'TimeoutError') return { code: 'TIMEOUT', message: '网页读取超时。' };
    if (error instanceof Error && error.name === 'AbortError') return { code: 'TIMEOUT', message: '网页读取超时。' };
    return { code: 'FETCH_FAILED', message: error instanceof Error ? error.message.slice(0, 500) : '网页读取失败。' };
  }

  async #assertPublicHost(url: URL, signal: AbortSignal): Promise<WebFetchAddress[]> {
    const hostname = url.hostname.replace(/^\[|\]$/g, '');
    const literal = isIP(hostname);
    const addresses: WebFetchAddress[] = literal
      ? [{ address: hostname, family: literal as 4 | 6 }]
      : await new Promise<WebFetchAddress[]>((resolve, reject) => {
        const onAbort = () => reject(signal.reason ?? new DOMException('网页读取已取消。', 'AbortError'));
        if (signal.aborted) { onAbort(); return; }
        signal.addEventListener('abort', onAbort, { once: true });
        this.#transport.lookup(hostname).then(resolve, reject)
          .finally(() => signal.removeEventListener('abort', onAbort));
      });
    if (addresses.length === 0) throw new FetchFailure('BLOCKED_HOST', '网页域名无法解析。');
    if (addresses.some(entry => isBlockedIpAddress(entry.address))) {
      throw new FetchFailure('BLOCKED_HOST', '网页地址指向本机或内网，已拒绝访问。');
    }
    return addresses;
  }

  async #fetchPage(run: CapabilityRun, action: WebFetchAction): Promise<WebFetchResult> {
    let current = parseFetchUrl(action.url);
    run.signal.throwIfAborted();
    const controller = new AbortController();
    const onAbort = () => controller.abort(run.signal.reason);
    run.signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('网页读取超时。', 'TimeoutError')), this.#timeoutMs);
    try {
      for (let hop = 0; hop <= this.#maxRedirects; hop += 1) {
        const addresses = await this.#assertPublicHost(current, controller.signal);
        const response = await this.#transport.fetch(current.toString(), {
          method: 'GET',
          addresses,
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            'user-agent': 'WALLA/0.1 (read-only web fetch)',
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json;q=0.8,text/plain;q=0.7,*/*;q=0.1',
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
        });
        if (redirectStatuses.has(response.status)) {
          if (hop === this.#maxRedirects) throw new FetchFailure('TOO_MANY_REDIRECTS', `重定向次数超过 ${this.#maxRedirects} 次。`);
          const location = response.headers.get('location');
          if (!location) throw new FetchFailure('FETCH_FAILED', '重定向响应缺少目标地址。');
          await response.body?.cancel().catch(() => {});
          let next: URL;
          try {
            next = new URL(location, current);
          } catch {
            throw new FetchFailure('FETCH_FAILED', '重定向目标地址无效。');
          }
          current = parseFetchUrl(next.toString());
          continue;
        }
        return await this.#readResponse(response, current, action);
      }
      throw new FetchFailure('TOO_MANY_REDIRECTS', `重定向次数超过 ${this.#maxRedirects} 次。`);
    } catch (error) {
      if (run.signal.aborted) throw new FetchFailure('ABORTED', '网页读取已取消。');
      if (controller.signal.reason instanceof DOMException && controller.signal.reason.name === 'TimeoutError') {
        throw new FetchFailure('TIMEOUT', '网页读取超时。');
      }
      if (error instanceof Error && error.name === 'AbortError') throw new FetchFailure('TIMEOUT', '网页读取超时。');
      throw error;
    } finally {
      clearTimeout(timer);
      run.signal.removeEventListener('abort', onAbort);
    }
  }

  async #readResponse(response: Response, finalUrl: URL, action: WebFetchAction): Promise<WebFetchResult> {
    const contentType = response.headers.get('content-type') ?? '';
    const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
    const maxChars = action.maxChars ?? WEB_FETCH_MAX_TEXT_CHARS;
    const base = { url: action.url, finalUrl: finalUrl.toString(), status: response.status, contentType };
    if (!isTextual(mime)) {
      await response.body?.cancel().catch(() => {});
      return {
        ...base,
        title: '',
        text: '',
        truncated: false,
        links: [],
        escalationHint: response.status === 401 || response.status === 403 ? 'login_required' : 'unsupported_content',
      };
    }

    const bytes = await readCapped(response, this.#maxBytes);
    const raw = decodeBody(bytes, contentType);
    const html = mime.includes('html') || /^\s*<(?:!doctype|html)/i.test(raw);
    const extracted = html
      ? extractReadableHtml(raw, finalUrl.toString(), maxChars)
      : { title: '', ...truncate(normalizeText(raw), maxChars), links: [], looksLikeEmptySpa: false };
    const probe = `${extracted.title}\n${extracted.text.slice(0, 2000)}`.toLowerCase();
    const antiBot = antiBotMarkers.some(marker => probe.includes(marker));
    const escalationHint = antiBot
      ? 'anti_bot' as const
      : response.status === 401 || response.status === 403
        ? 'login_required' as const
        : extracted.looksLikeEmptySpa
          ? 'dynamic_spa_empty' as const
          : undefined;
    return {
      ...base,
      title: extracted.title,
      text: extracted.text,
      truncated: extracted.truncated,
      links: extracted.links,
      ...(escalationHint ? { escalationHint } : {}),
    };
  }
}
