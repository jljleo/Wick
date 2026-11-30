import { useState, type JSX } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'reicon-react';

export interface SafeMarkdownProps { content: string; className?: string }

function CodeBlock({ text, children }: { text: string; children: React.ReactNode }) {
  const [copied, setCopied] = useState(false);
  return <div className="markdown-code"><button type="button" className="btn btn-icon" aria-label="复制代码" onClick={() => void navigator.clipboard.writeText(text).then(() => setCopied(true)).catch(() => setCopied(false))}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}</button><pre>{children}</pre></div>;
}

export function SafeMarkdown({ content, className }: SafeMarkdownProps): JSX.Element {
  const [linkNotice, setLinkNotice] = useState('');
  return <div className={className ? `safe-markdown ${className}` : 'safe-markdown'}><ReactMarkdown skipHtml remarkPlugins={[remarkGfm]}
    urlTransform={url => /^https?:\/\//i.test(url) ? url : ''}
    components={{
      a: ({ href, children }) => href && /^https?:\/\//i.test(href) ? <a href={href} onClick={event => { event.preventDefault(); void navigator.clipboard.writeText(href).then(() => setLinkNotice('已复制链接')).catch(() => setLinkNotice('复制失败')); }}>{children}</a> : <span>{children}</span>,
      img: () => null,
      pre: ({ node, children }) => {
        const code = node?.children[0];
        const text = code?.type === 'element' ? code.children.map(part => part.type === 'text' ? part.value : '').join('') : '';
        return <CodeBlock text={text}>{children}</CodeBlock>;
      },
    }}>{content}</ReactMarkdown><span aria-live="polite">{linkNotice}</span></div>;
}
