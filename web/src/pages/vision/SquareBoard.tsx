import { createElement } from 'react';
import '@lichess-org/chessground/assets/chessground.cburnett.css';
import { usePref } from '../../lib/settings';
import { knightPath } from '../../lib/knightArrow';
import { FILES, fileOf, rankOf, sqName } from './common';
import type { SBPiece } from './common';

export interface Arrow { from: string; to: string; brush?: 'green' | 'red' | 'blue' | 'yellow' }

export const BRUSH_COLOR: Record<string, string> = {
  green: 'var(--right)', red: 'var(--wrong)', blue: 'var(--focus)', yellow: 'var(--mc-inaccuracy)',
};

export function PieceGlyph({ role, color, ghost }: SBPiece & { ghost?: boolean }) {
  return createElement('piece', { className: `${role} ${color}${ghost ? ' vghost' : ''}` });
}

interface Props {
  orientation?: 'white' | 'black';
  pieces?: Record<string, SBPiece & { ghost?: boolean }>;

  marks?: Record<string, string>;
  arrows?: Arrow[];
  onSquare?: (sq: string) => void;
  coords?: boolean;
  className?: string;
}

export default function SquareBoard({
  orientation = 'white', pieces, marks, arrows, onSquare, coords = false, className = '',
}: Props) {

  const letters = usePref('board.coords') && coords;
  const cells = [];
  for (let vr = 0; vr < 8; vr++) {
    for (let vf = 0; vf < 8; vf++) {
      const f = orientation === 'white' ? vf : 7 - vf;
      const r = orientation === 'white' ? 7 - vr : vr;
      const s = sqName(f, r);
      const dark = (f + r) % 2 === 0;
      const pc = pieces?.[s];
      cells.push(
        <div
          key={s}
          data-sq={s}
          className={`vsq ${dark ? 'vdark' : 'vlight'} ${marks?.[s] || ''}${onSquare ? ' clickable' : ''}`}
          onPointerDown={onSquare ? () => onSquare(s) : undefined}
                  >
          {pc && <PieceGlyph {...pc} />}
          {letters && vf === 0 && <span className="vcoord vcoord-rank">{r + 1}</span>}
          {letters && vr === 7 && <span className="vcoord vcoord-file">{FILES[f]}</span>}
        </div>,
      );
    }
  }

  const toXY = (s: string): [number, number] => {
    const f = fileOf(s), r = rankOf(s);
    return orientation === 'white' ? [f + 0.5, 7.5 - r] : [7.5 - f, r + 0.5];
  };

  return (
    <div className={`vboard cg-wrap ${className}`}>
      <div className="vgrid">{cells}</div>
      {arrows && arrows.length > 0 && (
        <svg className="varrows" viewBox="0 0 8 8">
          <defs>
            {Object.entries(BRUSH_COLOR).map(([name, color]) => (
              <marker key={name} id={`vah-${name}`} orient="auto" markerWidth="4" markerHeight="4" refX="0.4" refY="1.25">
                <path d="M0,0 L0,2.5 L2.2,1.25 Z" style={{ fill: color }} />
              </marker>
            ))}
          </defs>
          {arrows.map((a, i) => {
            const [x1, y1] = toXY(a.from);
            const [x2, y2] = toXY(a.to);
            const dx = x2 - x1, dy = y2 - y1;
            const len = Math.hypot(dx, dy) || 1;
            const shorten = 0.38;
            const ex = x2 - (dx / len) * shorten;
            const ey = y2 - (dy / len) * shorten;
            const brush = a.brush || 'green';
            return (
              <path
                key={i}
                d={knightPath(x1, y1, ex, ey) ?? `M${x1},${y1} L${ex},${ey}`}
                style={{ stroke: BRUSH_COLOR[brush] }} strokeWidth={0.16} strokeLinecap="round" fill="none"
                opacity={0.85} markerEnd={`url(#vah-${brush})`}
              />
            );
          })}
        </svg>
      )}
    </div>
  );
}
