import type { ReactNode } from 'react';
import './ui.css';

export type ChipTone = 'neutral' | 'accent' | 'good' | 'bad' | 'warn';

export function Chip({ tone = 'neutral', selected, onClick, title, children }: {
  tone?: ChipTone;
  selected?: boolean;
  onClick?: () => void;
  title?: string;
  children?: ReactNode;
}) {
  const cls = ['ui-chip', tone === 'neutral' ? '' : tone, selected ? 'selected' : ''].filter(Boolean).join(' ');
  if (onClick) {
    return <button type="button" className={cls} onClick={onClick} aria-pressed={!!selected} title={title}>{children}</button>;
  }
  return <span className={cls} title={title}>{children}</span>;
}

export default Chip;
