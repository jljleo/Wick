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

export function literalOperator(tokens: Token[], index: number) {
  const token = tokens[index];
  return (token?.type === 'em' || token?.type === 'strong') && /^[!-~]+$/.test(token.text)
    && /\w$/.test(tokens[index - 1]?.raw ?? '') && /^\w/.test(tokens[index + 1]?.raw ?? '');
}

export function inlineTokens(text: string) {
  return Lexer.lexInline(text, markdown.defaults);
}
