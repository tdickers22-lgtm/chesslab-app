import { Chess } from 'chess.js';
import { db } from '../db/index';
import { walkGame } from '../../shared/chess/pawnWalk';
import type { LessonShape } from '../../shared/lessonShape';
import { flipSan, match, SKELETONS, type Side, type StructureId } from '../../shared/structures';
import { breather, elo, firstSans, gamesStamp } from '../repertoire/games';

export const LAST_GAMES = 1_200;

const STANDS = 6, FIRST = 10, WINDOW = 40;

export interface MineGame { id: string; ts: number; color: Side; result: 'win' | 'loss' | 'draw'; opp: number | null;  ply: number;  fen: string | null }
export interface MineSide { n: number; score: number; expected: number }

export interface MineSlip { fen: string; best: string; played: string; game: string; ply: number; ts: number; opp: number | null }
export interface Mine {
  id: StructureId;

  n: number; of: number;

  own: MineSide | null; other: MineSide | null;
  win: MineGame | null; loss: MineGame | null;
  slips: MineSlip[];
}
interface Row { id: string; end_time: number; color: Side; result: string; user_rating: number | null; opp_rating: number | null; pgn: string }

export function standsIn(sans: readonly string[]): Map<StructureId, { h: Side; a: number; e: number }> {
  const ids = Object.keys(SKELETONS) as StructureId[], open = new Map<StructureId, { h: Side; from: number }>(), out = new Map<StructureId, { h: Side; a: number; e: number }>();
  const close = (id: StructureId, end: number) => {
    const w = open.get(id)!, a = Math.max(w.from, FIRST);
    open.delete(id);
    if (!out.has(id) && end - a >= STANDS) out.set(id, { h: w.h, a, e: end });
  };
  walkGame(sans, (p, ply, changed) => {
    if (!changed) return;
    for (const id of ids) {
      const m = match(id, p), was = open.get(id);
      if (was && was.h !== m) close(id, ply);
      if (m && !open.has(id)) open.set(id, { h: m, from: ply });
    }
  });
  for (const id of [...open.keys()]) close(id, sans.length);
  return out;
}

function fenAt(pgn: string | undefined, ply: number): string | null {
  try { const c = new Chess(); for (const san of firstSans(pgn ?? '', ply)) c.move(san); return c.fen(); } catch { return null; }
}
const side = (g: Array<{ points: number; expected: number }>): MineSide | null =>
  (g.length ? { n: g.length, score: g.reduce((a, x) => a + x.points, 0) / g.length, expected: g.reduce((a, x) => a + x.expected, 0) / g.length } : null);

interface Moves { own: boolean; sans: Set<string> }

export type MineGames = Pick<Mine, 'win' | 'loss' | 'slips'>;
interface Count { mine: Map<StructureId, Mine>; sides: Map<StructureId, { own: MineGames; other: MineGames }>; moves: Map<StructureId, Moves[]> }
const bare = (san: string) => san.replace(/[+#!?]/g, '');
export function movesOf(sans: readonly string[], w: { h: Side; a: number; e: number }, color: Side): Moves {
  const out = new Set<string>();
  for (let i = w.a; i < Math.min(w.e, w.a + WINDOW, sans.length); i++) if ((i % 2 === 0) === (color === 'white')) out.add(bare(w.h === 'white' ? sans[i] : flipSan(sans[i])));
  return { own: w.h === color, sans: out };
}

export interface MyPlans { n: number; times: number[] }
export function plansIn(moves: readonly Moves[], shape: Pick<LessonShape, 'plans'>, side: Side): MyPlans {
  const { holder } = shape.plans, his = moves.filter((g) => g.own === (side === holder));
  return { n: his.length, times: shape.plans[side].map((p) => {

    const key = p.proof.find((x) => x.by === 'games')?.key ?? '', want = (key.split('/')[2] ?? '').split(',').filter(Boolean).map((x) => bare(holder === 'white' ? x : flipSan(x)));
    return his.filter((g) => want.some((x) => g.sans.has(x))).length;
  }) };
}

async function count(): Promise<Count> {
  const rest = breather();
  const rows = db.prepare(`SELECT id, end_time, color, result, user_rating, opp_rating, pgn FROM rated_games
    WHERE time_class IN ('rapid','blitz') AND pgn IS NOT NULL ORDER BY end_time DESC, id LIMIT ?`).all(LAST_GAMES) as Row[];
  const wrong = db.prepare(`SELECT ply, fen, move_played played, best_move best, es_loss(eval_before, eval_after) loss FROM rated_mistakes WHERE game_id = ? AND best_move IS NOT NULL`);
  type G = Omit<MineGame, 'fen'> & { own: boolean; points: number; expected: number; end: number };
  const found = new Map<StructureId, G[]>(), moves = new Map<StructureId, Moves[]>();
  for (const r of rows) {
    const points = r.result === 'win' ? 1 : r.result === 'draw' ? 0.5 : 0;
    const sans = firstSans(r.pgn, 400);
    for (const [id, w] of standsIn(sans)) {
      const g: G = { id: r.id, ts: r.end_time, color: r.color, result: points === 1 ? 'win' : points ? 'draw' : 'loss', opp: r.opp_rating, ply: w.a, own: w.h === r.color, points, expected: elo(r.user_rating, r.opp_rating), end: w.e };
      const list = found.get(id);
      if (list) list.push(g); else found.set(id, [g]);
      (moves.get(id) ?? moves.set(id, []).get(id)!).push(movesOf(sans, w, r.color));
    }
    const pause = rest();
    if (pause) await pause;
  }
  const out = new Map<StructureId, Mine>(), sides: Count['sides'] = new Map();
  const show = (g: G | undefined): MineGame | null => (g ? { id: g.id, ts: g.ts, color: g.color, result: g.result, opp: g.opp, ply: g.ply, fen: fenAt(rows.find((r) => r.id === g.id)?.pgn, g.ply) } : null);
  for (const [id, games] of found) {
    const own = games.filter((g) => g.own), other = games.filter((g) => !g.own);
    const slips: Array<MineSlip & { own: boolean }> = [];
    for (const g of games) {
      for (const m of wrong.all(g.id) as Array<{ ply: number; fen: string; played: string; best: string; loss: number | null }>) {

        if (m.ply >= g.ply && m.ply <= g.end && (m.loss ?? 0) >= 0.15 && !slips.some((s) => s.game === g.id)) slips.push({ fen: m.fen, best: m.best, played: m.played, game: g.id, ply: m.ply, ts: g.ts, opp: g.opp, own: g.own });
      }
    }
    const games3 = (of: G[], list: typeof slips): MineGames => ({
      win: show(of.filter((g) => g.result === 'win').sort((a, b) => (b.opp ?? 0) - (a.opp ?? 0))[0]), loss: show(of.find((g) => g.result === 'loss')),
      slips: list.slice(0, 3).map(({ own: _, ...s }) => s),
    });
    out.set(id, { id, n: games.length, of: rows.length, own: side(own), other: side(other), ...games3(own.length >= other.length ? own : other, slips) });
    sides.set(id, { own: games3(own, slips.filter((s) => s.own)), other: games3(other, slips.filter((s) => !s.own)) });
  }
  return { mine: out, sides, moves };
}

let kept: Promise<Count> | null = null, stamp = '';

function counted(): Promise<Count> {
  const now = gamesStamp();
  if (!kept || stamp !== now) {
    stamp = now;
    const mine = (kept = count());
    mine.catch(() => { if (kept === mine) kept = null; });
  }
  return kept;
}
export const myStructures = async (): Promise<Map<StructureId, Mine>> => (await counted()).mine;

export const myGamesOn = async (id: StructureId, own: boolean): Promise<MineGames | null> => (await counted()).sides.get(id)?.[own ? 'own' : 'other'] ?? null;

export async function myPlans(shape: LessonShape): Promise<{ white: MyPlans; black: MyPlans } | null> {
  const moves = shape.structure ? (await counted()).moves.get(shape.structure) : undefined;
  return moves ? { white: plansIn(moves, shape, 'white'), black: plansIn(moves, shape, 'black') } : null;
}
