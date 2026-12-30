import { Lexer, Marked, type Token } from 'marked';
import markedCjkFriendly from 'marked-cjk-friendly';

const markdown = new Marked(markedCjkFriendly(), { tokenizer: { url: () => undefined } });

function oversizedTable(text: string) {
  if (!text.includes('|')) return false;
  let columns = 0, rows = 0;
  for (const line of text.split(/\r\n?|\n/)) {
    if (!line) {
      columns = rows = 0;
      continue;
    }
    columns = Math.max(columns, line.split('|').length);
    rows++;
    if (columns * rows > 16_384) return true;
  }
  return false;
}

export function markdownTokens(text: string): Token[] | undefined {
  if (text.length > 64_000 || oversizedTable(text)) return;
  try {
    return markdown.lexer(text);
  } catch {
    return;
  }
}

export function literalOperators(tokens: Token[]) {
  const literals = new Set<Token>();
  const hasParameters = tokens.some(token => token.type === 'text' && token.raw.endsWith('='));
  let inAddress = false;
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'em' || token.type === 'strong') {
      const before = tokens[index - 1]?.raw ?? '';
      const after = tokens[index + 1]?.raw ?? '';
      const parameter = inAddress && /[?;&#][\p{L}\p{N}._~%+\[\]-]+=$/u.test(before) && !/\s/.test(token.raw);
      const operator = /^[!-~]+$/.test(token.text) && /[\w)]$/.test(before) && /^[+-]?(?:[\w(]|\.\d)/.test(after);
      if (parameter || operator) literals.add(token);
    }
    if (!hasParameters) continue;
    for (const part of token.raw.matchAll(/(https?:\/\/|www\.)|[\s。，；、！？：）（【】《》「」“”()<>]/giu)) {
      inAddress = Boolean(part[1]);
    }
  }
  return literals;
}

export function inlineTokens(text: string) {
  return Lexer.lexInline(text, markdown.defaults);
}
