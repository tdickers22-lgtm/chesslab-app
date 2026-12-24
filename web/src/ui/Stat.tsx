import type { ReactNode } from 'react';
import './ui.css';

export function Stat({ label, value, sub, tone }: {
  label: ReactNode;
  value: ReactNode;
  sub?: ReactNode;
  tone?: 'accent' | 'good' | 'bad';
}) {
  return (
    <div className={`ui-stat${tone ? ` ${tone}` : ''}`}>
      <div className="ui-stat-value">{value}</div>
      <div className="ui-stat-label">{label}</div>
      {sub && <div className="ui-stat-sub">{sub}</div>}
    </div>
  );
}

export default Stat;
