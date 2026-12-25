import { Chess, type Color as Side, type PieceSymbol, type Square } from 'chess.js';
import { masterPlan } from '../masters/client';
import { followUps, type Follow } from './follow';
import type { Past } from './games';

const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const WORTH: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const and = (xs: readonly string[]): string => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

const asIf = (fen: string, side: Side): Chess | null => { const f = fen.split(' '); f[1] = side; f[3] = '-'; try { return new Chess(f.join(' ')); } catch { return null; } };
const free = (fen: string, side: Side, from: string): number => asIf(fen, side)?.moves({ square: from as Square }).length ?? 0;

export function moveDoes(fen: string, san: string, before?: readonly [string, string] | null): string {
  const was = new Chess(fen);
  let m: ReturnType<Chess['move']>;
  const now = new Chess(fen);
  try { m = now.move(san); } catch { return ''; }
  if (now.isCheckmate()) return 'It is checkmate.';
  const me = m.color, other: Side = me === 'w' ? 'b' : 'w', to = m.to, out: string[] = [], home = me === 'w' ? '1' : '8';
  if (m.isKingsideCastle() || m.isQueensideCastle()) out.push('takes the king out of the centre and brings the rook into play');
  else if (m.captured) out.push(before?.[1] === to ? `takes back on ${to}` : `takes the ${NAME[m.captured]} on ${m.isEnPassant() ? `${to[0]}${m.from[1]}` : to}`);
  else if ((m.piece === 'n' || m.piece === 'b' || m.piece === 'q') && m.from[1] === home && to[1] !== home) out.push(`brings out the ${NAME[m.piece]}`);
  if (now.inCheck()) out.push('gives check');

  const hit: string[] = [], held: string[] = [];
  for (const row of now.board()) for (const p of row) {
    if (!p || p.square === to) continue;
    if (p.color === other) {
      if (p.type === 'k' || !now.attackers(p.square, me).includes(to) || was.attackers(p.square, me).includes(m.from)) continue;
      if (WORTH[p.type] > WORTH[m.piece] || !now.attackers(p.square, other).length) hit.push(`the ${NAME[p.type]} on ${p.square}`);
    } else if (now.attackers(p.square, me).includes(to) && was.attackers(p.square, other).length && !was.attackers(p.square, me).length) held.push(`the ${NAME[p.type]} on ${p.square}`);
  }
  if (hit.length) out.push(`attacks ${and(hit.slice(0, 2))}`);
  if (held.length) out.push(`protects ${and(held.slice(0, 2))}`);
  if (m.piece === 'p') {
    const f = to.charCodeAt(0), r = Number(to[1]) + (me === 'w' ? 1 : -1), centre = [f - 1, f + 1].map((c) => String.fromCharCode(c) + r).filter((q) => ['d4', 'e4', 'd5', 'e5'].includes(q) && now.get(q as Square)?.color !== other);
    if (centre.length && !m.captured) out.push(`controls ${and(centre)}`);
    const opened = (me === 'w' ? ['c1', 'f1', 'd1'] : ['c8', 'f8', 'd8']).filter((q) => { const p = now.get(q as Square); return p && p.color === me && (p.type === 'b' || p.type === 'q') && !free(fen, me, q) && free(now.fen(), me, q); }).map((q) => NAME[now.get(q as Square)!.type]);
    if (opened.length) out.push(`opens the way for the ${and(opened)}`);
  }
  return out.length ? `It ${and(out.slice(0, 3))}.` : '';
}

const FEW = 10;
const list = (f: readonly Follow[]): string => and(f.map((x) => `${x.san} (${Math.round(100 * x.share)}%)`));

export async function planAfter(path: readonly string[], fen: string, his: boolean, games: readonly Past[]): Promise<string | null> {
  if (!path.length) return null;
  const c = new Chess();
  let from = c.fen(), last: [string, string] | null = null, prev: [string, string] | null = null;
  for (const san of path) { from = c.fen(); prev = last; try { const m = c.move(san); last = m.captured ? [m.from, m.to] : null; } catch { return null; } }
  const does = moveDoes(from, path[path.length - 1], prev), side = path.length % 2 ? 'White' : 'Black';
  const m = await masterPlan([...path]).catch(() => null);
  if (m && m.n >= 100 && m.follow.length) return [does, `In master games ${side} then plays ${list(m.follow)} within four moves.`].filter(Boolean).join(' ');
  const key = fen.split(' ').slice(0, 4).join(' '), rest: string[][] = [];
  for (const g of games) { const i = g.steps.findIndex((s) => s.key === key); if (i >= 0 && g.steps.length >= i + 8) rest.push(g.steps.slice(i, i + 8).map((s) => s.san)); }
  const own = rest.length >= FEW ? followUps(rest) : [];
  return [does, own.length ? `${his ? 'You then play' : 'They then play'} ${list(own)} within four moves in your games.` : ''].filter(Boolean).join(' ') || null;
}
