import { Chess } from 'chess.js';
import { db } from '../db/index';
import { firstSans, openingGames, type Past } from '../repertoire/games';
import { posKey } from '../repertoire/tree';
import type { LessonShape } from '../../shared/lessonShape';
import type { MineGame, MineSide, MineSlip } from './structures';

export type OpeningShape = Pick<LessonShape, 'opening' | 'side'>;
export interface MineOpening {

  n: number; of: number;
  won: number; drawn: number; lost: number;
  own: MineSide | null;
  win: MineGame | null; loss: MineGame | null;
  slips: Array<MineSlip & {  times: number }>;
}

const COST = 0.1, UNTIL = 30, SHOWN = 24, SLIPS = 3;

const known = new WeakMap<object, Set<string>>();
export function placesOf(shape: OpeningShape): Set<string> {
  let s = known.get(shape);
  if (!s) known.set(shape, (s = new Set((shape.opening ?? []).flatMap((line) => { try { const c = new Chess(); for (const san of line) c.move(san); return [posKey(c.fen())]; } catch { return []; } }))));
  return s;
}

export const cameUp = (g: Pick<Past, 'steps'>, places: ReadonlySet<string>): number => g.steps.findIndex((s) => places.has(s.key));

export async function openingCounts(shapes: ReadonlyArray<readonly [string, OpeningShape]>): Promise<{ of: number; lessons: Record<string, number> }> {
  const { games } = await openingGames(), sides = new Set(shapes.map(([, s]) => s.side)), his = games.filter((g) => sides.has(g.color));
  return { of: his.length, lessons: Object.fromEntries(shapes.flatMap(([id, s]) => { const n = his.filter((g) => g.color === s.side && cameUp(g, placesOf(s)) >= 0).length; return n ? [[id, n]] : []; })) };
}

function fenAt(pgn: string, ply: number): string | null {
  try { const c = new Chess(); for (const san of firstSans(pgn, ply)) c.move(san); return c.fen(); } catch { return null; }
}
export async function myOpening(shape: OpeningShape): Promise<MineOpening> {
  const { games } = await openingGames(), places = placesOf(shape), his = games.filter((g) => g.color === shape.side);
  const found = his.flatMap((g) => { const at = cameUp(g, places); return at < 0 ? [] : [{ g, at }]; });
  if (!found.length) return { n: 0, of: his.length, won: 0, drawn: 0, lost: 0, own: null, win: null, loss: null, slips: [] };
  const row = db.prepare('SELECT opp_rating opp, pgn, ply_count n FROM rated_games WHERE id = ?'), sum = (f: (g: Past) => number) => found.reduce((a, x) => a + f(x.g), 0);
  type Game = (typeof found)[number] & { opp: number | null; pgn: string; n: number };
  const all: Game[] = found.map((x) => ({ ...x, ...(row.get(x.g.id) as { opp: number | null; pgn: string; n: number }) }));
  const show = (x: Game | undefined): MineGame | null => {
    if (!x) return null;
    const ply = Math.min(Math.max(SHOWN, x.at), firstSans(x.pgn, 400).length);
    return { id: x.g.id, ts: x.g.ts, color: x.g.color, result: x.g.points === 1 ? 'win' : x.g.points ? 'draw' : 'loss', opp: x.opp, ply, fen: fenAt(x.pgn, ply) };
  };

  const wrong = db.prepare('SELECT ply, fen, move_played played, best_move best, es_loss(eval_before, eval_after) loss FROM rated_mistakes WHERE game_id = ? AND best_move IS NOT NULL AND ply <= ? ORDER BY ply');
  const slips = new Map<string, MineOpening['slips'][number]>();
  for (const x of all) for (const m of wrong.all(x.g.id, UNTIL) as Array<{ ply: number; fen: string; played: string; best: string; loss: number | null }>) {
    if (m.ply <= x.at || (m.loss ?? 0) < COST) continue;
    const key = `${posKey(m.fen)} ${m.played}`, had = slips.get(key);
    if (had) had.times++; else slips.set(key, { fen: m.fen, best: m.best, played: m.played, game: x.g.id, ply: m.ply, ts: x.g.ts, opp: x.opp, times: 1 });
  }
  return {
    n: all.length, of: his.length, won: all.filter((x) => x.g.points === 1).length, drawn: all.filter((x) => x.g.points === 0.5).length, lost: all.filter((x) => x.g.points === 0).length,
    own: { n: all.length, score: sum((g) => g.points) / all.length, expected: sum((g) => g.expected) / all.length },
    win: show(all.filter((x) => x.g.points === 1).sort((a, b) => (b.opp ?? 0) - (a.opp ?? 0))[0]), loss: show(all.find((x) => x.g.points === 0)),
    slips: [...slips.values()].sort((a, b) => b.times - a.times || b.ts - a.ts).slice(0, SLIPS),
  };
}
