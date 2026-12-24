import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './ui.css';

export interface TabItem { key: string; label: ReactNode; to: string; active: boolean }

export function Tabs({ items, label, trailing }: { items: TabItem[]; label: string; trailing?: ReactNode }) {
  return (
    <nav className="ui-tabs" aria-label={label}>
      {items.map((t) => (
        <Link key={t.key} to={t.to} className={`ui-tab${t.active ? ' active' : ''}`} aria-current={t.active ? 'page' : undefined}>
          {t.label}
        </Link>
      ))}
      {trailing}
    </nav>
  );
}

export function Segmented<T extends string>({ value, options, onChange, label, disabled }: {
  value: T;
  options: ReadonlyArray<{ value: T; label: ReactNode }>;
  onChange: (v: T) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <div className="ui-seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value} type="button" role="radio" aria-checked={o.value === value} disabled={disabled}
          className={o.value === value ? 'on' : ''} onClick={() => { if (o.value !== value) onChange(o.value); }}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default Tabs;
