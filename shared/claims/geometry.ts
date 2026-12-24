import type { Chess } from 'chess.js';

const FILES = 'abcdefgh';
export const fileIdx = (sq: string) => FILES.indexOf(sq[0].toLowerCase());
export const rankIdx = (sq: string) => parseInt(sq[1], 10) - 1;
export const sqOf = (f: number, r: number) => `${FILES[f]}${r + 1}`;
export const onBoard = (f: number, r: number) => f >= 0 && f < 8 && r >= 0 && r < 8;
export const isSquare = (s: string) => /^[a-h][1-8]$/.test(s);

const RAYS: Record<string, Array<[number, number]>> = {
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  q: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]],
};
const HOPS: Record<string, Array<[number, number]>> = {
  n: [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]],
  k: [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]],
};

export function attacksFrom(chess: Chess, from: string): Set<string> {
  const piece = chess.get(from as never) as { type: string; color: 'w' | 'b' } | undefined;
  const out = new Set<string>();
  if (!piece) return out;
  const f = fileIdx(from), r = rankIdx(from);
  const t = piece.type;
  if (t === 'p') {
    const dir = piece.color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) if (onBoard(f + df, r + dir)) out.add(sqOf(f + df, r + dir));
    return out;
  }
  if (HOPS[t]) {
    for (const [df, dr] of HOPS[t]) if (onBoard(f + df, r + dr)) out.add(sqOf(f + df, r + dr));
    return out;
  }
  for (const [df, dr] of RAYS[t] ?? []) {
    let cf = f + df, cr = r + dr;
    while (onBoard(cf, cr)) {
      const sq = sqOf(cf, cr);
      out.add(sq);
      if (chess.get(sq as never)) break;
      cf += df; cr += dr;
    }
  }
  return out;
}

export function staticAttacks(type: string, from: string, color: 'w' | 'b' = 'w'): Set<string> {
  const out = new Set<string>();
  const f = fileIdx(from), r = rankIdx(from);
  if (f < 0 || r < 0) return out;
  if (type === 'p') {
    const dir = color === 'w' ? 1 : -1;
    for (const df of [-1, 1]) if (onBoard(f + df, r + dir)) out.add(sqOf(f + df, r + dir));
    return out;
  }
  if (HOPS[type]) {
    for (const [df, dr] of HOPS[type]) if (onBoard(f + df, r + dr)) out.add(sqOf(f + df, r + dr));
    return out;
  }
  for (const [df, dr] of RAYS[type] ?? []) {
    let cf = f + df, cr = r + dr;
    while (onBoard(cf, cr)) { out.add(sqOf(cf, cr)); cf += df; cr += dr; }
  }
  return out;
}

export const PIECE_WORD: Record<string, string> = {
  bishop: 'b', knight: 'n', rook: 'r', queen: 'q', king: 'k', pawn: 'p',
};
