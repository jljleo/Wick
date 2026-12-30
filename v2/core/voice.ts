import type { Token, Tokens } from 'marked';
import { inlineTokens, literalOperators, markdownTokens } from './markdown.ts';
import { z } from 'zod';

export const synthesis = z.object({ id: z.uuid(), text: z.string().min(1).max(480) }).strict();
export const pcm = z.object({
  rate: z.literal(44100),
  samples: z.instanceof(Float32Array).refine(a => a.length > 0 && a.length <= 44100 * 120),
}).strict();
export const synthesized = z.object({ id: z.uuid(), audio: pcm.nullable() }).strict();
export type Pcm = z.infer<typeof pcm>;

export const surface = z.enum(['closed', 'hover', 'pinned', 'locked']);
export const ticket = z.object({ answerId: z.uuid(), id: z.uuid() }).strict();
export const playback = ticket.extend({
  phase: z.enum(['waiting', 'synthesizing', 'playing', 'captions']), caption: z.string().nullable(),
});
export const speechState = z.object({ playback: playback.nullable(), unavailable: z.boolean() }).strict();
export const segment = ticket.extend({ part: z.int().nonnegative() });
export const sound = z.discriminatedUnion('type', [
  segment.extend({ type: z.literal('play'), audio: pcm }),
  segment.extend({ type: z.literal('stop') }),
]);
export const feedback = segment.extend({ event: z.enum(['started', 'ended', 'failed']) });
export type Surface = z.infer<typeof surface>;
export type Playback = z.infer<typeof playback>;
export type Segment = z.infer<typeof segment>;
export type Sound = z.infer<typeof sound>;
export type Feedback = z.infer<typeof feedback>;

function spokenLink(link: string, offset: number, line: string) {
  const hint = '链接请看文字';
  const address = link.replace(/^(?:https?:\/\/)?(?:www\.)?/i, '')
    .replace(/^(?:[^./?#,;!:@]+:[^/?#@]*|[^/?#@\p{Script=Han}]+)@/u, '');
  const close = address.match(/(\*{1,3}|_{1,3}|~~|\x60)(?=[\p{Script=Han}.,;:!]|$)/u);
  if (close) {
    const prefix = line.slice(0, offset);
    const opener = prefix.match(/(?:^|[^\w*_~\x60])(\*{1,3}|_{1,3}|~~|\x60)(?:[^\s*_~\x60][^*_~\x60]*)?$/u);
    const after = address.slice(close.index);
    if (opener?.[1] === close[0] && !/[/?=#&]/.test(pronunciation(after))) {
      const warning = address.slice(0, close.index).match(
        /(?:[.,;:!?](?:[A-Z]组)?(?:请(?:先)?(?:核对|核实|确认|检查)(?:再)?|不[要得能可]|切勿|勿|禁止|严禁|别)|[,;:!?](?:no|not|never|cannot|avoid|stop|do[-_]not|don['’]t))$/iu,
      );
      return hint + (warning?.[0] ?? '') + after;
    }
  }
  const domain = address.match(/^(?:[\w-]+\.)*\p{Script=Han}+\.\p{Script=Han}+|^[^./:?#]+\.[\p{L}\p{N}-]+/u)?.[0];
  let valueStart = 0;
  for (const key of address.matchAll(/[?;#&][\p{L}\p{N}._~%+\[\]-]+=/gu)) {
    const end = key.index + key[0].length;
    const equation = /\p{Script=Han}[a-z]=$/iu.test(key[0]) && /^[a-z]\p{Script=Han}/iu.test(address.slice(end));
    if (!equation) valueStart = end;
  }
  const tail = address.slice(valueStart || domain?.length || 0);
  const linkEnd = offset + link.length;
  const anotherWord = /^\s+\p{Script=Latin}/u.test(line.slice(linkEnd));
  for (const match of tail.matchAll(/[.,;:!?](?=[*_~\x60]{0,3}[\p{L}\p{N}])/gu)) {
    const rest = tail.slice(match.index + 1);
    if (match[0] === '.' && /^[\p{L}-]+[./]/u.test(rest)) continue;
    if (match[0] === ':' && /\d/.test(tail[match.index - 1] ?? '') && /^[\w-]+_[\w-]*\d/.test(rest)) continue;
    if (match[0] === ',' && /\/[\w/-]+$/.test(tail.slice(0, match.index)) && /^[a-z-]+\/[a-z-]+(?:[,;]|$)/.test(rest)) continue;
    if (valueStart || match[0] === '.' || match[0] === '?' || /^\p{N}/u.test(rest)) {
      const mixed = /^[\p{L}\p{N}*_~\x60-]*\p{Script=Han}/u.test(rest);
      const phrase = line.slice(linkEnd - rest.length);
      const marked = /^(\*{1,3}|_{1,3}|~~|\x60)[\p{L}’'-]+(?:\s+[^\s*_~\x60]+)*\1(?![\p{L}\p{N}_])/u.test(phrase);
      const contraction = /^[a-z]+['’]\p{L}/iu.test(rest);
      const instruction = /^(?:no|not|never|cannot|avoid|without|please)$/i.test(rest);
      const sentence = !valueStart && anotherWord && /^[A-Z][a-z]+$/.test(rest);
      if (!mixed && !marked && !contraction && !instruction && !sentence) continue;
    }
    return hint + tail.slice(match.index);
  }
  return hint;
}

const currencyRate = /(\d\s*元)\s*\/\s*(年|月|周|天|日|小时|次)/gu;

export function pronunciation(text: string) {
  return text.replace(currencyRate, '$1每$2');
}

function omitAddresses(text: string) {
  return text.replace(/(?:https?:\/\/(?:www\.)?|www\.)(?:(?!https?:\/\/|www\.)[^\s。，；、！？：）（【】《》「」“”()<>])+/giu, spokenLink);
}

function spokenInline(text: string, tokens: Token[] | undefined, depth: number): string {
  const masked = omitAddresses(text);
  return spoken(tokens && masked === text ? tokens : inlineTokens(masked), depth + 1);
}

function spoken(tokens: Token[], depth = 0): string {
  if (depth > 32) throw new RangeError('Markdown nesting limit');
  const literals = literalOperators(tokens);
  return tokens.map(token => {
    const children = () => 'tokens' in token && token.tokens ? spoken(token.tokens, depth + 1) : '';
    switch (token.type) {
      case 'code': return '\n代码请看文字。\n';
      case 'table': {
        const rows: Tokens.TableCell[][] = token.rows;
        const lines = token.raw.split('\n').slice(2);
        const rest = rows.map((row, i) => !row[0] || lines[i]?.includes('|') ? '' : spokenInline(row[0].text, row[0].tokens, depth));
        return '\n表格请看文字。\n' + rest.filter(Boolean).join('\n') + '\n';
      }
      case 'codespan': return token.text.length > 32 ? '代码请看文字' : token.text;
      case 'def': case 'checkbox': return '';
      case 'hr': case 'space': case 'br': return '\n';
      case 'list': return spoken(token.items, depth + 1);
      case 'heading': case 'paragraph': return spokenInline(token.text, token.tokens, depth) + '\n';
      case 'blockquote': case 'list_item': return children() + '\n';
      case 'image': return token.text;
      case 'em': case 'strong':
        return literals.has(token) ? token.raw : children();
      case 'del': case 'link': return children();
      case 'escape': return token.text;
      case 'text': return token.tokens ? spokenInline(token.text, token.tokens, depth) : token.text;
      default: return omitAddresses(token.raw);
    }
  }).join('');
}

function readable(text: string) {
  const tokens = markdownTokens(text);
  if (!tokens) return /[`~|]|^ {4}/m.test(text) ? ['请看文字。'] : text.split(/\r?\n/).map(omitAddresses);
  try {
    return spoken(tokens).split(/\r?\n/);
  } catch {
    return ['请看文字。'];
  }
}

export function speechParts(text: string) {
  const parts: string[] = [];
  for (const line of readable(text)) {
    const first = parts.length;
    const rates = line.matchAll(currencyRate);
    let rate = rates.next().value;
    let part = '';
    function flush() {
      const text = part.trim();
      part = '';
      if (!text) return;
      if (/[\p{L}\p{N}]/u.test(text)) {
        parts.push(text);
        return;
      }
      const previous = parts.at(-1);
      if (previous && parts.length > first && previous.length + text.length <= 160) {
        parts[parts.length - 1] = previous + text;
      }
    }
    for (let i = 0; i < line.length;) {
      const ch = String.fromCodePoint(line.codePointAt(i)!);
      i += ch.length;
      part += ch;
      const next = line[i] ?? '';
      const end = /[。！？!?；;]/.test(ch) || (ch === '.' && (!next || /\s/.test(next)));
      if (rate && i >= rate.index + rate[0].length) rate = rates.next().value;
      const withinNumber = (rate && i > rate.index) || /[\d,.:/+-]/.test(ch) && /\d/.test(next) ||
        /\d/.test(ch) && (/[%‰]/.test(next) || /[,.:/-]/.test(next) && /\d/.test(line[i + 1] ?? ''));
      if (end || (part.length >= 34 && /[，、,\s]/.test(ch) && !withinNumber) ||
          (part.length >= 64 && !withinNumber) || part.length >= 156) {
        flush();
      }
    }
    flush();
  }
  return parts;
}
