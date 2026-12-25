import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import './ui.css';

export function Row({ to, onClick, name, note, count, external, sel }: { to?: string; onClick?: () => void; name: ReactNode; note?: ReactNode; count?: ReactNode; external?: boolean; sel?: boolean }) {
  const inner = (
    <>
      <span className="name">{name}</span>
      {count != null && count !== '' && <span className="count">{count}</span>}
      {note && <span className="note">{note}</span>}
    </>
  );
  if (to === undefined) return <button type="button" className={`ui-rowlink${sel ? ' sel' : ''}`} aria-pressed={sel} onClick={onClick}>{inner}</button>;
  return external
    ? <a className="ui-rowlink" href={to} target="_blank" rel="noreferrer">{inner}</a>
    : <Link className="ui-rowlink" to={to}>{inner}</Link>;
}
export const Rows = ({ children }: { children: ReactNode }) => <div className="ui-rows">{children}</div>;

export const na = (v: number | string | null | undefined, unit = ''): string =>
  (v == null || v === '' || (typeof v === 'number' && !Number.isFinite(v)) ? 'none yet' : `${typeof v === 'number' ? v.toLocaleString('en-US') : v}${unit}`);

export default Row;
