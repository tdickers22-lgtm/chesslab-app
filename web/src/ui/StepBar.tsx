import './ui.css';

const P = { first: 'M6 5v14M19 5l-9 7 9 7z', back: 'M16 5l-9 7 9 7z', next: 'M8 5l9 7-9 7z', last: 'M18 5v14M5 5l9 7-9 7z', flip: 'M7 4v15M7 4L3 8M7 4l4 4M17 20V5M17 20l-4-4M17 20l4-4' };
const Glyph = ({ d }: { d: string }) => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;

export type StepTo = 'first' | 'back' | 'next' | 'last';

export interface StepNav { canBack: boolean; canNext: boolean; go: (to: StepTo) => void }
export function StepBar({ at = 0, end = 0, onGo, nav, onFlip }: { at?: number; end?: number; onGo?: (i: number) => void; nav?: StepNav; onFlip?: () => void }) {
  const back = nav ? nav.canBack : !!onGo && at > 0;
  const next = nav ? nav.canNext : !!onGo && at < end;
  const b = (name: string, d: string, to: StepTo, i: number, on: boolean) => (
    <button type="button" className="icon-btn" aria-label={name} title={name} disabled={!on} onClick={() => (nav ? nav.go(to) : onGo?.(i))}><Glyph d={d} /></button>
  );
  return (
    <>
      {b('To the start', P.first, 'first', 0, back)}
      {b('One move back', P.back, 'back', at - 1, back)}
      {b('One move forward', P.next, 'next', at + 1, next)}
      {b('To the end', P.last, 'last', end, next)}
      {onFlip && <button type="button" className="icon-btn" aria-label="Turn the board" title="Turn the board" onClick={onFlip}><Glyph d={P.flip} /></button>}
    </>
  );
}

export function ToMove({ side, you }: { side: 'white' | 'black'; you?: boolean }) {
  return <span className="to-move"><span className={`side-dot ${side}`} aria-hidden="true" />{side === 'white' ? 'White' : 'Black'} to move{you ? ', that is you' : ''}</span>;
}
export default StepBar;
