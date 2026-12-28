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

function readable(text: string) {
  const lines: string[] = [];
  const rows = text.split(/\r?\n/);
  const separator = /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)+\|?\s*$/;
  let fence = '', table = false;
  for (const [index, line] of rows.entries()) {
    const marker = /^\s*(\x60{3,}|~{3,})/.exec(line)?.[1];
    if (marker) {
      if (!fence) { fence = marker; lines.push('代码请看文字。'); }
      else if (marker.startsWith(fence)) fence = '';
      continue;
    }
    if (fence) continue;
    if (line.includes('|') && (table || separator.test(rows[index + 1] ?? ''))) {
      if (!table) lines.push('表格请看文字。');
      table = true;
      continue;
    }
    table = false;
    const clean = line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/, '')
      .replace(/!?\[([^\]]{1,300})\]\([^)]*\)/g, '$1')
      .replace(/(?:https?:\/\/(?:www\.)?|www\.)(?:(?!https?:\/\/|www\.)[^\s。，；、！？：）（【】《》「」“”()<>])+/giu, spokenLink)
      .replace(/\x60([^\x60]*)\x60/g, (_, value: string) => value.length > 32 ? '代码请看文字' : value)
      .replace(/__([^_]+)__/g, '$1')
      .replace(/[*~]{2,}/g, '').trim();
    if (clean) lines.push(clean);
  }
  return lines;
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
