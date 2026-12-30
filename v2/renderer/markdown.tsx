import { Fragment, type ReactNode } from 'react';
import type { Token, Tokens } from 'marked';
import { literalOperators, markdownTokens } from '../core/markdown.ts';

const headings = ['h1', 'h2', 'h3', 'h4', 'h5', 'h6'] as const;

export function Markdown({ text }: { text: string }) {
  const tokens = markdownTokens(text);
  if (!tokens) return text;
  try {
    if (tokens.every(token => token.type === 'def' || token.type === 'space')) return text;
    return <div className="markdown">{render(tokens, 0)}</div>;
  } catch {
    return text;
  }
}

function render(tokens: Token[], depth: number): ReactNode {
  if (depth > 32) throw new RangeError('Markdown nesting limit');
  const literals = literalOperators(tokens);
  return tokens.map((token, index) => <Fragment key={index}>
    {literals.has(token) ? token.raw : node(token, depth + 1)}
  </Fragment>);
}

function node(token: Token, depth: number): ReactNode {
  const children = () => 'tokens' in token && token.tokens ? render(token.tokens, depth) : null;
  switch (token.type) {
    case 'def':
    case 'space': return null;
    case 'br': return <br />;
    case 'hr': return <hr />;
    case 'escape': return token.text;
    case 'text': return token.tokens ? children() : token.text;
    case 'paragraph': return <p>{children()}</p>;
    case 'strong': return <strong>{children()}</strong>;
    case 'em': return <em>{children()}</em>;
    case 'del': return <del>{children()}</del>;
    case 'blockquote': return <blockquote>{children()}</blockquote>;
    case 'codespan': return <code>{token.text}</code>;
    case 'code': return <pre><code>{token.text}</code></pre>;
    case 'heading': {
      const Heading = headings[token.depth - 1] ?? 'h6';
      return <Heading>{children()}</Heading>;
    }
    case 'list': return token.ordered
      ? <ol start={token.start === '' ? 1 : token.start}>{render(token.items, depth)}</ol>
      : <ul>{render(token.items, depth)}</ul>;
    case 'list_item': return <li>{children()}</li>;
    case 'checkbox': return token.checked ? '☑ ' : '☐ ';
    case 'table': {
      const row = (cells: Tokens.TableCell[], index: number) => <tr key={index}>{cells.map((cell, i) => {
        const Cell = cell.header ? 'th' : 'td';
        return <Cell key={i}>{render(cell.tokens, depth)}</Cell>;
      })}</tr>;
      return <div className="markdown-table"><table>
        <thead>{row(token.header, 0)}</thead>
        <tbody>{token.rows.map(row)}</tbody>
      </table></div>;
    }
    case 'image': return token.text || '图片';
    case 'link': {
      const url = URL.parse(token.href);
      if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password
        || token.text === token.href) return children();
      return <>{children()} <bdi>{token.href}</bdi></>;
    }
    default: return token.raw;
  }
}
