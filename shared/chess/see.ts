import {
  parseFen, attackersOn, idxOf, sqName, other, VALUE,
  type Cells, type Color, type PieceType, type Piece,
} from './attackgraph';

const V = (t: PieceType) => (t === 'k' ? 1000 : VALUE[t]);
const lastRank = (sq: number, color: Color) => (color === 'w' ? sq >> 3 === 7 : sq >> 3 === 0);

function lva(cells: Cells, sq: number, color: Color): { from: number; piece: Piece } | null {
  let best: { from: number; piece: Piece } | null = null;
  for (const a of attackersOn(cells, sq, color)) {
    const from = idxOf(a.from);
    const piece = cells[from]!;
    if (!best || V(piece.type) < V(best.piece.type)) best = { from, piece };
  }
  return best;
}

export function seeSwapMove(cells: Cells, from: number, to: number): number {
  const board = cells.slice();
  const mover = board[from];
  if (!mover) return 0;
  const gain: number[] = [];
  const target = board[to];
  const promo = mover.type === 'p' && lastRank(to, mover.color);
  gain.push((target ? V(target.type) : 0) + (promo ? 8 : 0));
  let onSq: Piece = promo ? { type: 'q', color: mover.color } : mover;
  board[from] = null;
  board[to] = onSq;
  let side: Color = other(mover.color);
  for (;;) {
    const a = lva(board, to, side);
    if (!a) break;
    if (a.piece.type === 'k') {

      const probe = board.slice();
      probe[a.from] = null;
      probe[to] = a.piece;
      if (attackersOn(probe, to, other(side)).length) break;
    }
    const p = a.piece.type === 'p' && lastRank(to, side);
    gain.push(V(onSq.type) + (p ? 8 : 0) - gain[gain.length - 1]);
    onSq = p ? { type: 'q', color: side } : a.piece;
    board[a.from] = null;
    board[to] = onSq;
    side = other(side);
  }
  for (let d = gain.length - 1; d > 0; d--) gain[d - 1] = -Math.max(-gain[d - 1], gain[d]);
  return gain[0];
}

export function seeMove(cells: Cells, from: number, to: number): number {
  const board = cells.slice();
  const mover = board[from];
  if (!mover) return 0;
  const target = board[to];
  const promo = mover.type === 'p' && lastRank(to, mover.color);
  const gain = (target ? V(target.type) : 0) + (promo ? 8 : 0);
  board[from] = null;
  board[to] = promo ? { type: 'q', color: mover.color } : mover;
  return gain - bestReply(board, to, other(mover.color));
}

function bestReply(board: Cells, to: number, side: Color): number {
  const atk = attackersOn(board, to, side)
    .map((a) => ({ from: idxOf(a.from), piece: board[idxOf(a.from)]! }))
    .sort((x, y) => V(x.piece.type) - V(y.piece.type));
  let best = 0;
  const victim = board[to]!;
  for (const a of atk) {
    const promo = a.piece.type === 'p' && lastRank(to, side);
    const gain = V(victim.type) + (promo ? 8 : 0);
    if (gain <= best) continue;
    board[a.from] = null;
    board[to] = promo ? { type: 'q', color: side } : a.piece;
    const kingBlocked = a.piece.type === 'k' && attackersOn(board, to, other(side)).length > 0;
    const v = kingBlocked ? -Infinity : gain - bestReply(board, to, other(side));
    board[to] = victim;
    board[a.from] = a.piece;
    if (v > best) best = v;
  }
  return best;
}

export function see(fen: string, from: string, to: string): number {
  return seeMove(parseFen(fen).cells, idxOf(from), idxOf(to));
}

export function seeSwap(fen: string, from: string, to: string): number {
  return seeSwapMove(parseFen(fen).cells, idxOf(from), idxOf(to));
}

export interface Hanging {
  square: string;
  piece: PieceType;
  color: Color;

  see: number;

  by: string;

  ownerToMove: boolean;
}

export function bestCaptureOn(cells: Cells, sq: number): { see: number; by: string } | null {
  const victim = cells[sq];
  if (!victim) return null;
  let best: { see: number; by: string } | null = null;
  for (const a of attackersOn(cells, sq, other(victim.color))) {
    const from = idxOf(a.from);
    if (cells[from]!.type === 'k' && attackersOn(withMove(cells, from, sq), sq, victim.color).length) continue;
    const g = seeMove(cells, from, sq);
    if (!best || g > best.see) best = { see: g, by: a.from };
  }
  return best;
}

function withMove(cells: Cells, from: number, to: number): Cells {
  const b = cells.slice();
  b[to] = b[from];
  b[from] = null;
  return b;
}

export function hanging(fen: string): Hanging[] {
  const { cells, turn } = parseFen(fen);
  const out: Hanging[] = [];
  for (let i = 0; i < 64; i++) {
    const p = cells[i];
    if (!p || p.type === 'k') continue;
    const b = bestCaptureOn(cells, i);
    if (b && b.see > 0) out.push({ square: sqName(i), piece: p.type, color: p.color, see: b.see, by: b.by, ownerToMove: p.color === turn });
  }
  return out;
}
