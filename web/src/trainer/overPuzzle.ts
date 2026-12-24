import { Chess } from 'chess.js';
import type { Frame, TrainerState } from './trainer';

const uciOf = (from: string, f: Frame): string | null => {
  if (!f.last) return null;
  const [a, b] = f.last;
  try { const m = new Chess(from).moves({ verbose: true }).find((x) => x.from === a && x.to === b && (!f.san || x.san === f.san)); return m ? m.from + m.to + (m.promotion ?? '') : null; } catch { return null; }
};
function moves(start: string, frames: readonly Frame[]): string[] {
  const out: string[] = [];
  let fen = start;
  for (const f of frames) { const u = uciOf(fen, f); if (!u) break; out.push(u); fen = f.fen; }
  return out;
}

export function overPuzzle(s: TrainerState, orientation: 'white' | 'black') {
  const first = s.frames[0];
  if (!first) return null;
  const at = s.side ? Math.min(s.side.at, s.frames.length - 1) : 0;
  return {
    fen: first.fen, line: moves(first.fen, s.frames.slice(1)),
    side: s.side && s.side.frames.length ? { at, moves: moves(s.frames[at].fen, s.side.frames) } : null,
    at: s.view, orientation,
  };
}
