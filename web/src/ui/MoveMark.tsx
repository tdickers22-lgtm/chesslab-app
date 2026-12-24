import type { ReactNode } from 'react';
import type { MoveClass } from '../lib/reviewApi';
import './movemark.css';

export type MarkName = MoveClass | 'right' | 'wrong';

const BANG = <><path d="M-1.75-7.2h3.5l-.55 8.7h-2.4z" /><rect x="-1.55" y="3.5" width="3.1" height="3.1" rx=".5" /></>;
const ASK = <><path className="ln" d="M-3.1-3.9c.3-2 1.6-2.9 3.2-2.9 1.9 0 3.2 1.1 3.2 2.8 0 2.6-3.1 2.7-3.1 5.3" strokeWidth="2.7" /><rect x="-1.4" y="3.5" width="3.1" height="3.1" rx=".5" /></>;
const two = (a: ReactNode, b: ReactNode, gap: number, size = 1) => <><g transform={`translate(${-gap} 0) scale(${size})`}>{a}</g><g transform={`translate(${gap} 0) scale(${size})`}>{b}</g></>;
const CHECK = <path className="ln" d="M-5.3.4l3.5 3.7 7-7.6" strokeWidth="3" />;
const CROSS = <path className="ln" d="M-4.1-4.1l8.2 8.2m0-8.2l-8.2 8.2" strokeWidth="3" />;

const FIGURE: Record<MarkName, ReactNode> = {
  brilliant: two(BANG, BANG, 2.9),
  great: BANG,
  tricky: two(BANG, ASK, 3.6, 0.94),
  best: <path d="M0-7.6l2.2 4.8 5.2.6-3.9 3.5 1.1 5.2L0 3.9l-4.6 2.6 1.1-5.2-3.9-3.5 5.2-.6z" />,
  excellent: <path d="M-6.6-.9h2.7v6.8h-2.7zM-2.9-.8l2.7-5.6c1.6 0 2.4 1.1 2.1 2.6l-.4 2h3.6c1.1 0 1.8.9 1.5 2l-1.2 4.3c-.2.9-.9 1.4-1.8 1.4h-4.9c-.7 0-1.2-.2-1.6-.6z" />,
  good: CHECK,
  book: <path d="M-.6-4.4c-1.7-1.2-4-1.6-6.4-1.3v9.6c2.4-.3 4.7.1 6.4 1.3zM.6-4.4c1.7-1.2 4-1.6 6.4-1.3v9.6c-2.4-.3-4.7.1-6.4 1.3z" />,
  inaccuracy: two(ASK, BANG, 3.6, 0.94),
  mistake: ASK,
  miss: CROSS,
  blunder: two(ASK, ASK, 4.1, 0.86),
  right: CHECK,
  wrong: CROSS,
};

export function MoveMark({ name, open, title, className }: { name: MarkName; open?: boolean; title?: string; className?: string }) {
  const f = FIGURE[name];
  return (
    <svg className={`mm mm-${name}${open ? ' open' : ''}${className ? ` ${className}` : ''}`} viewBox="-12 -12 24 24" role={title ? 'img' : undefined} aria-label={title} aria-hidden={title ? undefined : true} data-mark={name}>
      {title && <title>{title}</title>}
      <circle className="mm-disc" r={open ? 10.9 : 12} />
      {!open && <g className="mm-under" transform="translate(0 .9)">{f}</g>}
      <g className="mm-fig">{f}</g>
    </svg>
  );
}

export default MoveMark;
