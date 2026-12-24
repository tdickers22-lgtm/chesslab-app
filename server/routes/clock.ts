import { Router } from 'express';
import { Chess } from 'chess.js';
import { db } from '../db/index';
import { summarizeGameClocks, classifyThink, SNAP_MAX_S, LONG_MIN_S, type ThinkClass, type UserMoveClock } from '../analysis/clock';
import { expectedPoints } from '../../shared/parity/expected';

const router = Router();

db.exec(`CREATE TABLE IF NOT EXISTS clock_stats (
  game_id TEXT PRIMARY KEY,
  has_clocks INTEGER NOT NULL DEFAULT 0,
  tc_base INTEGER,
  tc_inc INTEGER,
  tt_threshold REAL,
  moves_json TEXT,
  remain20 REAL,
  remain30 REAL,
  ts INTEGER
)`);

const WINDOW = 500;

interface CandidateRow {
  id: string; time_class: string; time_control: string; color: 'white' | 'black';
  result: string; result_detail: string | null; end_time: number; url: string | null;
  opp_name: string | null; user_rating: number | null; analyzed: number;
}

const candidates = () => db.prepare(`
  SELECT id, time_class, time_control, color, result, result_detail, end_time, url, opp_name, user_rating, analyzed
  FROM rated_games
  WHERE time_class IN ('rapid', 'blitz') AND pgn LIKE '%[%clk%'
  ORDER BY end_time DESC
  LIMIT ${WINDOW}
`);
const getCache = db.prepare('SELECT has_clocks, moves_json, remain20, remain30 FROM clock_stats WHERE game_id = ?');
const getPgn = db.prepare('SELECT pgn FROM games WHERE id = ?');
const putCache = db.prepare(`INSERT OR REPLACE INTO clock_stats
  (game_id, has_clocks, tc_base, tc_inc, tt_threshold, moves_json, remain20, remain30, ts)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);

interface GameClocks { hasClocks: boolean; moves: UserMoveClock[]; remain20: number | null; remain30: number | null }

function readCache(gameId: string): GameClocks | null {
  const c = getCache.get(gameId) as { has_clocks: number; moves_json: string | null; remain20: number | null; remain30: number | null } | undefined;
  if (!c) return null;
  let moves: UserMoveClock[] = [];
  try { moves = JSON.parse(c.moves_json || '[]'); } catch {  }
  return { hasClocks: !!c.has_clocks && moves.length > 0, moves, remain20: c.remain20, remain30: c.remain30 };
}

function computeAndCache(g: CandidateRow): GameClocks {
  const row = getPgn.get(g.id) as { pgn: string | null } | undefined;
  const s = row?.pgn ? summarizeGameClocks(row.pgn, g.color, g.time_control) : null;
  if (!s) {

    putCache.run(g.id, 0, null, null, null, '[]', null, null, Date.now());
    return { hasClocks: false, moves: [], remain20: null, remain30: null };
  }
  putCache.run(g.id, s.hasClocks ? 1 : 0, s.tcBase, s.tcInc, s.ttThreshold, JSON.stringify(s.moves), s.remainAt20, s.remainAt30, Date.now());
  return { hasClocks: s.hasClocks, moves: s.moves, remain20: s.remainAt20, remain30: s.remainAt30 };
}

interface BlunderRow {
  game_id: string; ply: number; fen: string; move_played: string; best_move: string | null;
  eval_before: number | null; eval_after: number | null;
}

const MATE_CP = 9000;

const GALLERY_MIN_CLOCK_S = 60;

function blunderMap(ids: string[]): Map<string, Map<number, BlunderRow>> {
  const map = new Map<string, Map<number, BlunderRow>>();
  for (let i = 0; i < ids.length; i += 400) {
    const chunk = ids.slice(i, i + 400);
    const rows = db.prepare(`
      SELECT game_id, ply, fen, move_played, best_move, eval_before, eval_after
      FROM mistakes WHERE severity = 'blunder' AND game_id IN (${chunk.map(() => '?').join(',')}) -- rated games: ids of rated_games
    `).all(...chunk) as BlunderRow[];
    for (const r of rows) {
      let g = map.get(r.game_id);
      if (!g) { g = new Map(); map.set(r.game_id, g); }
      g.set(r.ply, r);
    }
  }
  return map;
}

function uciToSan(fen: string, uci: string): string | null {
  try {
    const c = new Chess(fen);
    return c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined }).san;
  } catch { return null; }
}

const pct = (num: number, den: number): number | null => (den > 0 ? Math.round((num / den) * 1000) / 10 : null);

interface RateStat { moves: number; blunders: number; rate: number | null }
interface ClassStat extends RateStat { cls: ThinkClass; share: number | null }
interface BucketStat extends RateStat { label: string }
interface TcStat {
  timeClass: string; games: number; flagged: number; flagRate: number | null;
  avgRemain20: number | null; avgRemain30: number | null; n20: number; n30: number;
}
interface SnapBlunder {
  gameId: string; url: string | null; ply: number; moveNo: number;
  fen: string; movePlayed: string; moveSan: string | null; bestMove: string | null; bestSan: string | null;
  winBefore: number; winAfter: number;
  mate: 'allowed' | 'missed' | null;
  think: number; clockBefore: number;
  color: 'white' | 'black'; timeClass: string; opponent: string | null; playedOn: string | null;
}

const BUCKETS: { label: string; max: number }[] = [
  { label: '<2s', max: 2 }, { label: '2-4s', max: 4 }, { label: '4-8s', max: 8 },
  { label: '8-15s', max: 15 }, { label: '15-30s', max: 30 }, { label: '30-60s', max: 60 },
  { label: '60s+', max: Infinity },
];

router.get('/summary', (_req, res) => {
  const games = candidates().all() as CandidateRow[];

  const clocksById = new Map<string, GameClocks>();
  const misses: CandidateRow[] = [];
  for (const g of games) {
    const cached = readCache(g.id);
    if (cached) clocksById.set(g.id, cached);
    else misses.push(g);
  }
  if (misses.length > 0) {
    db.transaction(() => {
      for (const g of misses) clocksById.set(g.id, computeAndCache(g));
    })();
  }

  const analyzed = games.filter((g) => g.analyzed === 1 && clocksById.get(g.id)!.hasClocks);
  const blunders = blunderMap(analyzed.map((g) => g.id));

  const classAgg: Record<ThinkClass, { moves: number; blunders: number }> = {
    snap: { moves: 0, blunders: 0 }, normal: { moves: 0, blunders: 0 }, long: { moves: 0, blunders: 0 },
  };
  const buckets = BUCKETS.map((b) => ({ label: b.label, moves: 0, blunders: 0 }));
  const tt = { in: { moves: 0, blunders: 0 }, out: { moves: 0, blunders: 0 } };
  const snapCandidates: SnapBlunder[] = [];

  for (const g of analyzed) {
    const gameBlunders = blunders.get(g.id);
    for (const m of clocksById.get(g.id)!.moves) {
      if (m.think === null) continue;

      const cls = classifyThink(m.think);
      const isBlunder = gameBlunders?.has(m.ply) ?? false;
      classAgg[cls].moves++;
      const bucket = buckets[BUCKETS.findIndex((b) => m.think! < b.max)];
      bucket.moves++;
      const side = m.tt ? tt.in : tt.out;
      side.moves++;
      if (!isBlunder) continue;
      classAgg[cls].blunders++;
      bucket.blunders++;
      side.blunders++;
      const b = gameBlunders!.get(m.ply)!;
      if (cls === 'snap' && !m.tt && m.before !== null && m.before >= GALLERY_MIN_CLOCK_S
        && b.eval_before !== null && b.eval_after !== null) {
        const mate = b.eval_after <= -MATE_CP ? 'allowed'
          : b.eval_before >= MATE_CP && b.eval_after < MATE_CP ? 'missed' : null;
        snapCandidates.push({
          gameId: g.id, url: g.url, ply: m.ply, moveNo: Math.ceil(m.ply / 2),
          fen: b.fen, movePlayed: b.move_played, moveSan: null, bestMove: b.best_move, bestSan: null,
          winBefore: Math.round(100 * expectedPoints(b.eval_before, g.user_rating)), winAfter: Math.round(100 * expectedPoints(b.eval_after, g.user_rating)), mate,
          think: m.think, clockBefore: m.before,
          color: g.color, timeClass: g.time_class, opponent: g.opp_name,
          playedOn: g.end_time ? new Date(g.end_time * 1000).toISOString().slice(0, 10) : null,
        });
      }
    }
  }

  snapCandidates.sort((a, b) => (b.winBefore - b.winAfter) - (a.winBefore - a.winAfter));
  const snapBlunders = snapCandidates.slice(0, 10).map((s) => ({
    ...s,
    moveSan: uciToSan(s.fen, s.movePlayed),
    bestSan: s.bestMove ? uciToSan(s.fen, s.bestMove) : null,
  }));

  const totalMoves = classAgg.snap.moves + classAgg.normal.moves + classAgg.long.moves;
  const totalBlunders = classAgg.snap.blunders + classAgg.normal.blunders + classAgg.long.blunders;
  const byClass: ClassStat[] = (['snap', 'normal', 'long'] as ThinkClass[]).map((cls) => ({
    cls,
    moves: classAgg[cls].moves,
    blunders: classAgg[cls].blunders,
    rate: pct(classAgg[cls].blunders, classAgg[cls].moves),
    share: pct(classAgg[cls].moves, totalMoves),
  }));
  const histogram: BucketStat[] = buckets.map((b) => ({ ...b, rate: pct(b.blunders, b.moves) }));

  const byTimeClass: TcStat[] = ['rapid', 'blitz'].map((timeClass) => {
    const tcGames = games.filter((g) => g.time_class === timeClass);
    const flagged = tcGames.filter((g) => g.result === 'loss' && g.result_detail === 'timeout').length;
    const r20: number[] = [], r30: number[] = [];
    for (const g of tcGames) {
      const c = clocksById.get(g.id)!;
      if (!c.hasClocks) continue;
      if (c.remain20 !== null) r20.push(c.remain20);
      if (c.remain30 !== null) r30.push(c.remain30);
    }
    const avg = (a: number[]) => (a.length ? Math.round((a.reduce((s, v) => s + v, 0) / a.length) * 10) / 10 : null);
    return {
      timeClass, games: tcGames.length, flagged, flagRate: pct(flagged, tcGames.length),
      avgRemain20: avg(r20), avgRemain30: avg(r30), n20: r20.length, n30: r30.length,
    };
  }).filter((t) => t.games > 0);

  res.json({
    scanned: games.length,
    withClocks: games.filter((g) => clocksById.get(g.id)!.hasClocks).length,
    analyzed: analyzed.length,
    snapMaxS: SNAP_MAX_S,
    longMinS: LONG_MIN_S,
    galleryMinClockS: GALLERY_MIN_CLOCK_S,
    byClass,
    histogram,
    totalBlunders,
    timeTrouble: {
      in: { ...tt.in, rate: pct(tt.in.blunders, tt.in.moves) },
      out: { ...tt.out, rate: pct(tt.out.blunders, tt.out.moves) },
    },
    byTimeClass,
    snapBlunders,
  });
});

export default router;
