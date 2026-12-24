import type { ReactNode } from 'react';
import { CLASS_META } from '../pages/review/classMeta';
import { MoveMark } from './MoveMark';
import '../pages/review/review.css';
import './ui.css';

export function LabelMark({ label }: { label: keyof typeof CLASS_META }) {
  const m = CLASS_META[label];
  return m ? <span className={`ui-mark mc-${label}`}><MoveMark name={label} />{m.label}</span> : null;
}

export function Verdict({ tone, title, children }: { tone?: 'right' | 'wrong'; title: ReactNode; children?: ReactNode }) {
  return (
    <div className={`ui-verdict${tone ? ` ${tone}` : ''}`} role="status">
      <div className="what">{title}</div>
      {children}
    </div>
  );
}

export default Verdict;
