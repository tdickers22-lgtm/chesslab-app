import { Chess } from 'chess.js';
import { SQUARE_DRILLS, visionLevels, type VisionDrill } from '../../shared/vision';
import { estimateItem, ITEM_RD } from './itemScale';
import { bankItem, type DefendItem, type QuietItem, type TwoItem } from './positionBank';
import type { Item } from './ratingCore';

export interface Named { name: string; item: Item }
const uci = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });

function after(fen: string, move: string): { fen: string; took?: string } {
  try { const g = new Chess(fen), m = g.move(uci(move)); return { fen: g.fen(), took: m.captured ? m.to : undefined }; } catch { return { fen }; }
}

export const ownName = (game: string, ply: number): string => `g:${game}:${ply}`;

export const ownPosition = (game: string, ply: number, fen: string, line: readonly string[]): Named => ({ name: ownName(game, ply), item: estimateItem({ fen, line }) });

export const quietItem = (x: QuietItem): Named => ({ name: `b:${x.id}`, item: estimateItem({ ...after(x.fen, x.last), line: [x.lines[0][0]] }) });
export const defendItem = (x: DefendItem): Named => ({ name: x.game && x.ply ? ownName(x.game, x.ply) : `b:${x.id}`, item: estimateItem({ ...after(x.fen, x.last), line: [x.lines[0][0]] }) });

export function twoItem(x: TwoItem): Named {
  const of = (x.like ? bankItem('two', x.like) : null) ?? x, a = after(of.fen, of.b[0]);
  return { name: `b:${x.id}`, item: estimateItem({ ...a, line: of.after.b.slice(0, 3) }) };
}

export const guessItem = (game: string, ply: number, before: string, move: string): Named => ({ name: `m:${game}:${ply}`, item: estimateItem({ fen: before, line: [move] }) });

export const convertItem = (game: string, ply: number): Named => ({ name: `c:${game}:${ply}`, item: { rating: 1_860, rd: ITEM_RD } });

export const VISION_RD = 60;
export const visionItem = (drill: VisionDrill, level: number): Named => ({ name: `v:${drill}:${level}`, item: { rating: visionLevels(drill)[level - 1], rd: VISION_RD } });

export function visionLevel(drill: VisionDrill, rating: number, of: (level: number) => number = (l) => visionLevels(drill)[l - 1]): number {
  const want = rating - 120, n = visionLevels(drill).length;
  let best = 1;
  for (let l = 2; l <= n; l++) if (Math.abs(of(l) - want) < Math.abs(of(best) - want)) best = l;
  return best;
}
export { SQUARE_DRILLS };

export const openingItem = (ref: string, games: { right: number; of: number }, rating: number): Named => {

  const p = Math.min(0.9, Math.max(0.3, (games.right + 1.5) / (games.of + 2)));
  return { name: `o:${ref}`, item: { rating: Math.round(rating - 400 * Math.log10(p / (1 - p))), rd: 200 } };
};
