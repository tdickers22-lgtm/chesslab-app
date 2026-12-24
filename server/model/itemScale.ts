import { Chess, type Move } from 'chess.js';
import scale from './itemScale.json';

export interface Asked {

  fen: string;

  line: readonly string[];

  took?: string;
}
const WORTH: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const obj = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

export const FEATURES = [
  'moves', 'moves3', 'men', 'legal', 'forcing', 'capture', 'check', 'promotion', 'quiet', 'quietLater', 'given', 'takes',
  'free', 'retakes', 'mates', 'mate1', 'backwards', 'far', 'king', 'pawn', 'queen', 'rook', 'noQueens', 'few', 'replies',
] as const;
export type Feature = (typeof FEATURES)[number];

export function features(a: Asked): Record<Feature, number> | null {
  try {
    const g = new Chess(a.fen), me = g.turn(), men = a.fen.split(' ')[0].replace(/[^a-z]/gi, '').length;
    const all = g.moves(), noQueens = !/[qQ]/.test(a.fen.split(' ')[0]);
    const forcing = all.filter((m) => /[x+#]/.test(m)).length;
    let bal = 0, low = 0, quietLater = 0, mine = 0, replies = 0, first: Move | null = null, free = 0;
    for (let i = 0; i < a.line.length; i++) {
      const m = g.move(obj(a.line[i])), sign = m.color === me ? 1 : -1;
      bal += sign * ((m.captured ? WORTH[m.captured] : 0) + (m.promotion ? WORTH[m.promotion] - 1 : 0));
      if (i % 2) { low = Math.min(low, bal); continue; }
      mine++;
      const calm = !m.captured && !/[+#]/.test(m.san);
      if (!i) { first = m; const back = g.moves(); free = m.captured && !back.some((r) => r.includes(`x${m.to}`)) ? 1 : 0; replies = Math.min(40, back.length); } else if (calm) quietLater++;
    }
    if (!first) return null;
    const rank = (sq: string) => Number(sq[1]) * (me === 'w' ? 1 : -1), step = Math.max(Math.abs(first.from.charCodeAt(0) - first.to.charCodeAt(0)), Math.abs(Number(first.from[1]) - Number(first.to[1])));
    const mate = g.isCheckmate(), check = /[+#]/.test(first.san);
    return {
      moves: Math.min(6, mine), moves3: mine >= 3 ? 1 : 0, men: men / 10, legal: Math.min(60, all.length) / 10, forcing: Math.log1p(forcing), capture: first.captured ? 1 : 0, check: check ? 1 : 0, promotion: first.promotion ? 1 : 0,
      quiet: !first.captured && !check && !first.promotion ? 1 : 0, quietLater, given: Math.min(9, -low), takes: first.captured ? WORTH[first.captured] : 0,
      free, retakes: a.took === first.to ? 1 : 0, mates: mate ? 1 : 0, mate1: mate && mine === 1 ? 1 : 0, backwards: rank(first.to) < rank(first.from) ? 1 : 0, far: step >= 4 ? 1 : 0,
      king: first.piece === 'k' ? 1 : 0, pawn: first.piece === 'p' ? 1 : 0, queen: first.piece === 'q' ? 1 : 0, rook: first.piece === 'r' ? 1 : 0,
      noQueens: noQueens ? 1 : 0, few: men <= 10 ? 1 : 0, replies: Math.log1p(replies),
    };
  } catch { return null; }
}

export interface Scale { base: number; error: number; weights: Partial<Record<Feature, number>>; lo: number; hi: number }
const S = scale as Scale;

export const ITEM_RD = Math.round(S.error);

export function estimateItem(a: Asked): { rating: number; rd: number } {
  const f = features(a);
  if (!f) return { rating: Math.round(S.base), rd: 350 };
  const r = FEATURES.reduce((sum, k) => sum + (S.weights[k] ?? 0) * f[k], S.base);
  return { rating: Math.round(Math.max(S.lo, Math.min(S.hi, r))), rd: ITEM_RD };
}
