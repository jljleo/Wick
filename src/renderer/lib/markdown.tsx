import { Fragment, type ReactNode } from 'react';

const INLINE_PATTERN = /`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+?)\*\*|(?<![A-Za-z0-9_])__([^_\n]+?)__(?![A-Za-z0-9_])|(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g;

/**
 * Strips common inline and line-prefix Markdown markers for single-line capsules and tooltips.
 */
export function stripMarkdownInline(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map(line => line
      .trim()
      .replace(/^#{1,3}\s+/, '')
      .replace(/^>\s+/, '')
      .replace(/^[-*•]\s+/, ''))
    .filter(Boolean)
    .join(' ')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1')
    .replace(/`([^`\n]+)`/g, '$1')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/(?<![A-Za-z0-9_])__([^_\n]+?)__(?![A-Za-z0-9_])/g, '$1')
    .replace(/(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderInlineMarkdown(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;
  INLINE_PATTERN.lastIndex = 0;

  for (let match = INLINE_PATTERN.exec(text); match !== null; match = INLINE_PATTERN.exec(text)) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const key = `${keyPrefix}-${tokenIndex++}`;
    if (match[1] !== undefined) {
      nodes.push(<code key={key} className="md-code">{match[1]}</code>);
    } else if (match[2] !== undefined && match[3] !== undefined) {
      nodes.push(<span key={key} className="md-link" title={match[3]}>{match[2]}</span>);
    } else if (match[4] !== undefined) {
      nodes.push(<strong key={key}>{match[4]}</strong>);
    } else if (match[5] !== undefined) {
      nodes.push(<strong key={key}>{match[5]}</strong>);
    } else if (match[6] !== undefined) {
      nodes.push(<em key={key}>{match[6]}</em>);
    }
    lastIndex = INLINE_PATTERN.lastIndex;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

/**
 * Safely renders lightweight Markdown blocks without raw HTML injection or navigable anchor links.
 */
export function MarkdownText({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let paragraphLines: string[] = [];
  let listState: { ordered: boolean; items: string[] } | null = null;
  let blockIndex = 0;

  const flushParagraph = () => {
    if (!paragraphLines.length) return;
    const key = `p-${blockIndex++}`;
    const children = paragraphLines.map((line, index) => (
      <Fragment key={`${key}-${index}`}>
        {index > 0 ? '\n' : null}
        {renderInlineMarkdown(line, `${key}-${index}`)}
      </Fragment>
    ));
    blocks.push(<p key={key} className="md-paragraph">{children}</p>);
    paragraphLines = [];
  };

  const flushList = () => {
    if (!listState) return;
    const key = `l-${blockIndex++}`;
    const items = listState.items.map((item, index) => (
      <li key={`${key}-${index}`}>{renderInlineMarkdown(item, `${key}-${index}`)}</li>
    ));
    blocks.push(
      listState.ordered
        ? <ol key={key} className="md-list md-list--ordered">{items}</ol>
        : <ul key={key} className="md-list">{items}</ul>,
    );
    listState = null;
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }

    const headingMatch = trimmed.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      flushParagraph();
      flushList();
      const key = `h-${blockIndex++}`;
      blocks.push(<p key={key} className="md-heading">{renderInlineMarkdown(headingMatch[1]!, key)}</p>);
      continue;
    }

    const ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushParagraph();
      if (listState && listState.ordered) flushList();
      if (!listState) listState = { ordered: false, items: [] };
      listState.items.push(ulMatch[1]!);
      continue;
    }

    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushParagraph();
      if (listState && !listState.ordered) flushList();
      if (!listState) listState = { ordered: true, items: [] };
      listState.items.push(olMatch[1]!);
      continue;
    }

    flushList();
    paragraphLines.push(rawLine);
  }

  flushParagraph();
  flushList();

  return <div className={className}>{blocks}</div>;
}
