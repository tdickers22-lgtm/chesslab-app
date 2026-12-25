import { useEffect } from 'react';
import { moveName } from '../lib/settings';
import './ui.css';

export function lineText(sans: string[], upto = sans.length): string {
  return sans.slice(0, upto).map((s, i) => (i % 2 === 0 ? `${i / 2 + 1}.${moveName(s)}` : moveName(s))).join(' ');
}

export function Moves({ sans, at, onGo, marked, first = 0 }: { sans: string[]; at: number; onGo: (at: number) => void; marked?: (i: number) => boolean; first?: number }) {
  return (
    <div className="ui-moves">
      {sans.map((s, i) => (
        <span key={i} className="mv">
          {(i === 0 || (first + i) % 2 === 0) && <span className="no">{Math.floor((first + i) / 2) + 1}{(first + i) % 2 ? '...' : '.'}</span>}
          <button type="button" className={`${i === at - 1 ? 'cur' : ''}${marked?.(i) ? ' marked' : ''}`} aria-current={i === at - 1 || undefined} onClick={() => onGo(i + 1)}>{moveName(s)}</button>
        </span>
      ))}
    </div>
  );
}

export function useStepKeys(at: number, end: number, onGo: (at: number) => void, on = true): void {
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || (e.target as HTMLElement | null)?.closest?.('input, select, textarea, [role="dialog"], [role="radiogroup"]')) return;
      const to = e.key === 'ArrowLeft' ? at - 1 : e.key === 'ArrowRight' ? at + 1 : e.key === 'Home' ? 0 : e.key === 'End' ? end : null;
      if (to == null) return;
      e.preventDefault();
      if (to >= 0 && to <= end && to !== at) onGo(to);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });
}
export default Moves;
