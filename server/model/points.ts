import type DatabaseT from 'better-sqlite3';
import { db } from '../db/index';
import { LEAKS, type Leak, type PointsLost } from '../../shared/leaks';
import { localDate } from './days';
import { mistakesStamp } from './mistakesStamp';
import type { SrsCardRow } from './srs';

const DAY = 86_400_000;

const WINDOW_DAYS = 180, RATING_BELOW = 150;

const ENOUGH_GAMES = 60, WIDE_GAMES = 400;

const CARD_DAYS = 547;

const RESAMPLES = 200;

const WON_CP = 300, WON_MIN_PLY = 25;
const TARGETS = 60;

const statements = new Map<string, DatabaseT.Statement>();
function sql(text: string): DatabaseT.Statement {
  let s = statements.get(text);
  if (!s) { s = db.prepare(text); statements.set(text, s); }
  return s;
}
const secondsAgo = (now: number, days: number): number => Math.floor((now - days * DAY) / 1000);

export function wp(cp: number): number {
  return 1 / (1 + Math.exp(-0.00368 * Math.max(-1500, Math.min(1500, cp))));
}

export function currentRapidRating(): number {
  const row = sql("SELECT user_rating r FROM rated_games WHERE time_class = 'rapid' AND user_rating IS NOT NULL ORDER BY end_time DESC LIMIT 1").get() as { r: number } | undefined;
  return row?.r ?? 1500;
}
const ratingFloor = (): number => currentRapidRating() - RATING_BELOW;

const MATERIAL = ['endgame', 'rookEndgame', 'queenRookEndgame', 'queenEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame'];

const LEAK_CASE = `CASE
  WHEN m.eval_before >= ${WON_CP} THEN 'CONVERT'
  WHEN m.motifs LIKE '%allowed:%' AND m.motifs LIKE '%rookEndgame%' THEN 'DEFENSE_EG'
  WHEN m.motifs LIKE '%allowed:%' THEN 'DEFENSE'
  WHEN m.motifs LIKE '%rookEndgame%' THEN 'ENDGAME_ROOK'
  WHEN EXISTS (SELECT 1 FROM json_each(m.motifs) j WHERE j.value NOT IN (${MATERIAL.map((t) => `'${t}'`).join(', ')})) THEN 'ATTACK'
  WHEN m.phase = 'opening' THEN 'OPENING'
  ELSE 'POSITIONAL' END`;
const AT = Object.fromEntries(LEAKS.map((l, i) => [l, i])) as Record<Leak, number>;

let kept: { key: string; value: PointsLost } | null = null;

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pointsLost(now = Date.now()): PointsLost {
  const floor = ratingFloor(), key = `${mistakesStamp()}|${localDate(new Date(now))}|${floor}`;
  if (kept?.key === key) return kept.value;
  const inWindow = sql("SELECT id, end_time et FROM rated_games WHERE analyzed = 1 AND time_class IN ('rapid','blitz') AND end_time >= ? AND user_rating >= ? ORDER BY end_time DESC")
    .all(secondsAgo(now, WINDOW_DAYS), floor) as Array<{ id: string; et: number }>;
  const games = inWindow.length >= ENOUGH_GAMES ? inWindow
    : sql("SELECT id, end_time et FROM rated_games WHERE analyzed = 1 AND time_class IN ('rapid','blitz') AND user_rating >= ? ORDER BY end_time DESC LIMIT ?").all(floor, WIDE_GAMES) as Array<{ id: string; et: number }>;
  const value = addUp(games, floor, now);
  kept = { key, value };
  return value;
}

function addUp(games: Array<{ id: string; et: number }>, floor: number, now: number): PointsLost {
  const n = games.length, K = LEAKS.length;
  if (!n) return { leaks: LEAKS.map((leak) => ({ leak, L: 0, se: 0 })), untaggedShare: 0, games: 0 };
  const rows = sql(`SELECT m.game_id gid, m.eval_before eb, m.eval_after ea, m.motifs mo, ${LEAK_CASE} leak
      FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
     WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz') AND g.end_time >= ? AND g.user_rating >= ?`)
    .all(games[n - 1].et, floor) as Array<{ gid: string; eb: number | null; ea: number | null; mo: string | null; leak: Leak }>;

  const index = new Map(games.map((g, i) => [g.id, i]));
  const weight = games.map((g) => 2 ** (-Math.max(0, now - g.et * 1000) / DAY / 75));
  const all = weight.reduce((a, b) => a + b, 0);
  const perGame = new Float64Array(n * K);
  let total = 0, untagged = 0, mistakes = 0;
  for (const r of rows) {
    const i = index.get(r.gid);
    if (i === undefined) continue;
    const lost = Math.max(0, wp(r.eb ?? 0) - wp(r.ea ?? 0));
    perGame[i * K + AT[r.leak]] += lost;
    total += weight[i] * lost;
    if (!r.mo || r.mo === '[]') untagged += weight[i] * lost;
    mistakes++;
  }

  const rnd = seededRandom((mistakes * 2654435761 + n) >>> 0), draws = LEAKS.map(() => new Float64Array(RESAMPLES)), acc = new Float64Array(K);
  for (let b = 0; b < RESAMPLES; b++) {
    acc.fill(0);
    let w = 0;
    for (let j = 0; j < n; j++) {
      const i = (rnd() * n) | 0;
      w += weight[i];
      for (let l = 0; l < K; l++) acc[l] += weight[i] * perGame[i * K + l];
    }
    for (let l = 0; l < K; l++) draws[l][b] = w > 0 ? acc[l] / w : 0;
  }
  const round = (x: number) => Math.round(x * 1e5) / 1e5;
  return {
    leaks: LEAKS.map((leak, l) => {
      let L = 0;
      for (let i = 0; i < n; i++) L += weight[i] * perGame[i * K + l];
      const d = draws[l], mean = d.reduce((a, b) => a + b, 0) / RESAMPLES;
      return { leak, L: round(L / all), se: round(Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / (RESAMPLES - 1))) };
    }),
    untaggedShare: total > 0 ? round(untagged / total) : 0,
    games: n,
  };
}

const OWN = `FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
    JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
   WHERE s.retired <> 1 AND g.time_class IN ('rapid','blitz') AND g.end_time >= ? AND g.user_rating >= ?`;
export type OwnCard = Omit<SrsCardRow, 'streak' | 'kept'> & { leak: Leak };

export function ownCards(opts: { leak?: Leak | null; limit?: number; now?: number } = {}): OwnCard[] {
  const now = opts.now ?? Date.now(), leak = opts.leak ?? null, limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 30)));
  return (sql(`SELECT * FROM (
       SELECT s.id, s.kind, s.ref, s.fen, s.data, s.due, s.stability, s.difficulty, s.reps, s.lapses,
              s.state, s.last_review, s.retired, s.introduced_at, ${LEAK_CASE} leak, g.end_time endTime ${OWN}
          AND (s.reps = 0 OR s.due <= ?)
     ) WHERE (? IS NULL OR leak = ?)
     ORDER BY (reps > 0) DESC, CASE WHEN reps > 0 THEN due ELSE 0 END, endTime DESC LIMIT ?`)
    .all(secondsAgo(now, CARD_DAYS), ratingFloor(), now, leak, leak, limit) as Array<OwnCard & { endTime: number }>)
    .map(({ endTime: _, ...card }) => card as OwnCard);
}

export const ownCardCount = (leak: Leak | null = null, now = Date.now()): number =>
  (sql(`SELECT COUNT(*) n FROM (SELECT ${LEAK_CASE} leak ${OWN}) WHERE (? IS NULL OR leak = ?)`).get(secondsAgo(now, CARD_DAYS), ratingFloor(), leak, leak) as { n: number }).n;

const MISSED = `FROM srs_cards s JOIN move_labels l
     ON l.game_id = substr(s.ref, 1, instr(s.ref, ':') - 1) AND l.ply = CAST(substr(s.ref, instr(s.ref, ':') + 1) AS INTEGER) AND l.label = 'miss'
   JOIN rated_games g ON g.id = l.game_id
  WHERE s.kind = 'mistake' AND s.retired <> 1 AND (s.reps = 0 OR s.due <= ?)`;
export function missedChanceCards(limit = 30, now = Date.now()): SrsCardRow[] {
  return sql(`SELECT s.* ${MISSED} ORDER BY (s.reps > 0) DESC, CASE WHEN s.reps > 0 THEN s.due ELSE 0 END, g.end_time DESC LIMIT ?`)
    .all(now, Math.min(100, Math.max(1, limit))) as SrsCardRow[];
}
export const missedChanceCount = (now = Date.now()): number => (sql(`SELECT COUNT(*) n ${MISSED}`).get(now) as { n: number }).n;

export interface OwnPosition { gameId: string; ply: number }

export function convertTargets(now = Date.now()): OwnPosition[] {
  const won = `e.ply >= ${WON_MIN_PLY} AND ((g.color = 'white' AND e.cp >= ${WON_CP}) OR (g.color = 'black' AND e.cp <= ${-WON_CP}))`;

  return sql(`SELECT g.id gameId, (SELECT MIN(e.ply) FROM evals e WHERE e.game_id = g.id AND ${won}) ply
       FROM rated_games g
      WHERE g.analyzed = 1 AND g.time_class = 'rapid' AND g.end_time >= ? AND g.user_rating >= ?
        AND EXISTS (SELECT 1 FROM evals e WHERE e.game_id = g.id AND ${won})
      ORDER BY g.end_time DESC LIMIT ${TARGETS}`)
    .all(secondsAgo(now, WINDOW_DAYS), ratingFloor()) as OwnPosition[];
}
