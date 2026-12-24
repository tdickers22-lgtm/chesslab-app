import { Fragment } from 'react';
import { splitBullets } from '../../lib/lessonSteps';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');

export function inlineHtml(s: string): string {
  return esc(s)
    .replace(/\*\*(?=\S)(.+?)(?<=\S)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, '$1<em>$2</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>');
}

const Html = ({ as: Tag, html }: { as: 'p' | 'h2' | 'h3' | 'li'; html: string }) => <Tag dangerouslySetInnerHTML={{ __html: html }} />;

export default function Markdown({ md, className = '' }: { md: string; className?: string }) {
  const paras = md.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  return (
    <div className={`lesson-md ${className}`.trim()}>
      {paras.map((p, j) => {
        if (p.startsWith('### ')) return <Html key={j} as="h3" html={inlineHtml(p.slice(4))} />;
        if (p.startsWith('## ')) return <Html key={j} as="h2" html={inlineHtml(p.slice(3))} />;
        if (p.startsWith('- ')) return <ul key={j}>{p.split('\n').map((li, k) => <Html key={k} as="li" html={inlineHtml(li.replace(/^- /, ''))} />)}</ul>;
        const { lead, items } = splitBullets(p);
        if (!items.length) return <Html key={j} as="p" html={inlineHtml(p)} />;
        return (
          <Fragment key={j}>
            {lead && <Html as="p" html={inlineHtml(lead)} />}
            <ul>{items.map((it, k) => <Html key={k} as="li" html={inlineHtml(it)} />)}</ul>
          </Fragment>
        );
      })}
    </div>
  );
}
