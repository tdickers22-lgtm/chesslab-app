import { Chess } from 'chess.js';
import { db } from '../db/index';
import { AHEAD, aheadIn, type AheadId, type EventId } from '../../shared/ahead';
import { KING, PAWN, QUEEN, walkBoard, type Squares } from '../../shared/chess/boardWalk';
import type { LessonShape, MineKind } from '../../shared/lessonShape';
import { LAST_GAMES, type MineGame, type MineSlip, type MyPlans } from './structures';
import { breather, firstSans, gamesStamp } from '../repertoire/games';

type Side = 'white' | 'black';
export interface MineAhead {
  id: MineKind;

  n: number; of: number;
  won: number; drawn: number; lost: number;

  flagged: number;
  win: MineGame | null; loss: MineGame | null; slips: MineSlip[];
}

const WON = 300, KEPT = 270, FROM = 24, MINUTE = 60;

const BETTER = 150;

const COST = 0.15, SLIPS = 3;

interface Row { id: string; end_time: number; color: Side; result: string; result_detail: string | null; opp_rating: number | null; pgn: string }
interface Mistake { ply: number; fen: string; played: string; best: string; before: number; after: number; loss: number | null; answer: string | null }
const points = (r: Row) => (r.result === 'win' ? 1 : r.result === 'draw' ? 0.5 : 0);

export function clocksOf(pgn: string): number[] {
  return [...pgn.matchAll(/\[%clk (\d+):(\d+):([\d.]+)\]/g)].map((m) => +m[1] * 3600 + +m[2] * 60 + +m[3]);
}

function hits(fen: string, played: string, answer: string | null): boolean {
  if (!answer) return false;
  try {
    const c = new Chess(fen), go = (u: string) => c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
    go(played);
    const m = go(answer);
    return !!m.captured || c.isCheck();
  } catch { return false; }
}
const pawnsOnly = (fen: string) => !/[nbrq]/i.test(fen.split(' ')[0]);
const WORTH: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 99 };

function givesBack(fen: string, best: string): boolean {
  try {
    const c = new Chess(fen), m = c.move({ from: best.slice(0, 2), to: best.slice(2, 4), promotion: best[4] });
    return m.piece !== 'k' && !!m.captured && WORTH[m.piece] - WORTH[m.captured] >= 2 && c.moves({ verbose: true }).some((x) => x.to === m.to);
  } catch { return false; }
}

interface Count { of: number; kinds: Map<MineKind, MineAhead>; plans: Map<AheadId, { ahead: Array<(e: EventId) => boolean>; behind: Array<(e: EventId) => boolean> }> }
async function count(): Promise<Count> {
  const rest = breather();
  const rows = db.prepare(`SELECT id, end_time, color, result, result_detail, opp_rating, pgn FROM rated_games
    WHERE time_class IN ('rapid','blitz') AND pgn IS NOT NULL ORDER BY end_time DESC, id LIMIT ?`).all(LAST_GAMES) as Row[];
  const evals = db.prepare('SELECT ply, cp FROM evals WHERE game_id = ? ORDER BY ply');
  const wrong = db.prepare(`SELECT m.ply, m.fen, m.move_played played, m.best_move best, m.eval_before before, m.eval_after after, es_loss(m.eval_before, m.eval_after) loss, e.best_move answer
    FROM rated_mistakes m LEFT JOIN evals e ON e.game_id = m.game_id AND e.ply = m.ply + 1 WHERE m.game_id = ? AND m.best_move IS NOT NULL ORDER BY m.ply`);
  const kinds: Count['kinds'] = new Map(), plans: Count['plans'] = new Map();
  const wins = new Map<MineKind, { row: Row; ply: number }>(), losses = new Map<MineKind, { row: Row; ply: number }>();
  const add = (id: MineKind, r: Row, ply: number, slips: Mistake[], flagged = false) => {
    let k = kinds.get(id);
    if (!k) kinds.set(id, (k = { id, n: 0, of: rows.length, won: 0, drawn: 0, lost: 0, flagged: 0, win: null, loss: null, slips: [] }));
    const p = points(r);
    k.n++;
    if (p === 1) { k.won++; const w = wins.get(id); if (!w || (r.opp_rating ?? 0) > (w.row.opp_rating ?? 0)) wins.set(id, { row: r, ply }); }
    else if (p) k.drawn++;
    else { k.lost++; if (flagged) k.flagged++; if (!losses.has(id)) losses.set(id, { row: r, ply }); }

    const s = slips.find((x) => (x.loss ?? 0) >= COST);
    if (s && k.slips.length < SLIPS) k.slips.push({ fen: s.fen, best: s.best, played: s.played, game: r.id, ply: s.ply, ts: r.end_time, opp: r.opp_rating });
  };
  for (const r of rows) {
    const sans = firstSans(r.pgn, 400), white = r.color === 'white', sign = white ? 1 : -1;
    const mistakes = wrong.all(r.id) as Mistake[];

    for (const s of aheadIn(sans)) {
      let of = plans.get(s.id);
      if (!of) plans.set(s.id, (of = { ahead: [], behind: [] }));
      const mine = s.h === r.color;
      of[mine ? 'ahead' : 'behind'].push((e) => s.did(e, mine));
      if (mine) add(s.id, r, s.a, mistakes.filter((m) => m.ply > s.a && m.ply <= s.e && m.before >= 200));
    }

    const cp: number[] = [];
    for (const e of evals.all(r.id) as Array<{ ply: number; cp: number | null }>) if (e.cp !== null) cp[e.ply - 1] = sign * e.cp;
    const his = (k: number) => (k % 2 === 1) === white;
    const better = (k: number) => his(k) && (cp[k] ?? -1) >= WON && (cp[k + 1] ?? cp[k]) >= KEPT;
    let first = -1;
    for (let k = FROM; k <= sans.length && first < 0; k++) if (better(k)) first = k;
    if (first > 0) {
      const last = cp[Math.min(cp.length, sans.length + 1) - 1] ?? 0, flagged = r.result_detail === 'timeout' && last >= 200, later = mistakes.filter((m) => m.ply > first);
      add('won', r, first, later.filter((m) => m.before >= WON && hits(m.fen, m.played, m.answer)), flagged);
      const clock = clocksOf(r.pgn), short = clock.length >= sans.length ? clock.findIndex((s, i) => s < MINUTE && i + 1 >= first && better(i + 1)) + 1 : 0;
      if (short) add('clock', r, short, later.filter((m) => m.ply > short && m.before >= WON), flagged);
      const back = later.filter((m) => m.before >= WON && (m.loss ?? 0) >= COST && givesBack(m.fen, m.best));
      if (back.length) add('back', r, back[0].ply, back, flagged);
      const slip = later.find((m) => m.before >= WON && m.after <= 120 && m.after >= -60);
      if (slip) add('slip', r, slip.ply, later.filter((m) => m.ply > slip.ply && m.ply <= slip.ply + 20 && Math.abs(m.before) <= 150), flagged);
      const far = cp.findIndex((x, k) => k >= first && his(k) && x >= 800);
      if (far > 0) add('finish', r, far, points(r) === 0.5 ? later.filter((m) => m.before >= 600 && m.after <= 100) : [], flagged);
    }
    const c = pawnEnding(sans);
    if (c > 0 && [c, c + 1, c + 2].some((k) => better(k))) add('pawns', r, c, mistakes.filter((m) => m.ply > c && m.before >= 200 && pawnsOnly(m.fen)));
    let lone = -1;
    walkBoard(sans, (s) => { if (s.ply >= FROM && his(s.ply) && (cp[s.ply] ?? -1) >= BETTER && (cp[s.ply + 1] ?? cp[s.ply]) >= BETTER && outside(s.b, sign) && !outside(s.b, -sign)) { lone = s.ply; return true; } });
    if (lone > 0) add('outside', r, lone, mistakes.filter((m) => m.ply > lone && m.before >= BETTER));
    const pause = rest();
    if (pause) await pause;
  }
  const show = (x: { row: Row; ply: number } | undefined): MineGame | null => (x ? { id: x.row.id, ts: x.row.end_time, color: x.row.color, result: points(x.row) === 1 ? 'win' : 'loss', opp: x.row.opp_rating, ply: x.ply, fen: fenAt(x.row.pgn, x.ply) } : null);
  for (const [id, k] of kinds) { k.win = show(wins.get(id)); k.loss = show(losses.get(id)); }
  return { of: rows.length, kinds, plans };
}

function pawnEnding(sans: readonly string[]): number {
  let at = -1;
  walkBoard(sans, (s) => { if (s.took > PAWN && s.b.every((m) => Math.abs(m) <= PAWN || Math.abs(m) === KING)) { at = s.ply; return true; } });
  return at >= sans.length ? -1 : at;
}

function outside(b: Squares, he: number): boolean {
  const mine: number[] = [], theirs: number[] = [], pieces = [0, 0];
  for (let q = 0; q < 64; q++) {
    const m = b[q] * he, k = Math.abs(m);
    if (!m || k === KING) continue;
    if (k === QUEEN) return false;
    if (k === PAWN) (m > 0 ? mine : theirs).push(q % 8);
    else if (++pieces[m > 0 ? 0 : 1] > 2) return false;
  }
  return theirs.length > 0 && mine.some((f) => theirs.every((t) => Math.abs(t - f) >= 3) && mine.some((o) => Math.abs(o - f) >= 2));
}
function fenAt(pgn: string, ply: number): string | null {
  try { const c = new Chess(); for (const san of firstSans(pgn, ply)) c.move(san); return c.fen(); } catch { return null; }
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
export const isMineKind = (x: unknown): x is MineKind => typeof x === 'string' && (x in AHEAD || ['won', 'clock', 'slip', 'finish', 'pawns', 'back', 'outside'].includes(x));
export async function myAhead(id: MineKind): Promise<MineAhead> {
  const c = await counted();
  return c.kinds.get(id) ?? { id, n: 0, of: c.of, won: 0, drawn: 0, lost: 0, flagged: 0, win: null, loss: null, slips: [] };
}

export async function myWays(shape: LessonShape): Promise<{ white: MyPlans; black: MyPlans } | null> {
  const his = shape.ahead ? (await counted()).plans.get(shape.ahead) : undefined;
  if (!his) return null;
  const of = (side: Side): MyPlans => {
    const list = side === shape.plans.holder ? his.ahead : his.behind;
    return { n: list.length, times: shape.plans[side].map((p) => { const e = p.proof.find((x) => x.by === 'games')?.key.split('/')[2] as EventId | undefined; return e ? list.filter((did) => did(e)).length : 0; }) };
  };
  return { white: of('white'), black: of('black') };
}
