import { bank } from '../positionBank';
import { existsSync, readFileSync, readdirSync, statSync } from 'fs';
import path from 'path';
import type DatabaseT from 'better-sqlite3';
import { DATA_DIR, db, getMeta } from '../../db/index';
import { themeWeaknesses } from '../bayes';
import type { SrsCardRow } from '../srs';
import { localDate } from '../plandebt';
import { mistakesStamp } from '../mistakesStamp';
import { effortForSession } from './learn';
import type {
  ActivityCalib, ActivityCandidate, ActivityId, ActivityPrior, Arm, BlockTarget, ClockStats,
  CourseInput, CourseSegment, Ctx, DataTier, DrillTarget, FreshLoss, Leak, LeakShares, LeakStat,
  LessonInput, Params, PlayCalib, PriorSession, Provenance, Specificity, SrsPool, SurvivalPoint,
  TargetInventory, TransferPosterior,
} from './types';
import { LEAKS } from './types';
import {
  ACTIVITY_PRIORS, DEFAULT_PARAMS, SRS_TIME_CRITICAL_THRESHOLD, SURVIVAL_SNAPSHOT,
  freshnessMultiplier, leakFact, leakSharesForLesson, lessonSegments, normaliseLeakShares, rhoFor,
  srsDeferCost, srsRetrievability, tauFor, themeList, wp,
} from './value';

const DIAGNOSIS_WINDOW_DAYS = 180;

const RATING_FLOOR_OFFSET = 150;

const SRS_POOL_DAYS = 547;

const BOOTSTRAP_RESAMPLES = 200;

const SURVIVAL_WINDOW_DAYS = 365;

const SURVIVAL_K_GRID: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20];

const CLOCK_FLAG_SECONDS = 120;

const FRESH_LOSS_DAYS = 14;

const COURSE_LESSON_LOOKAHEAD = 3;

const CONVERT_EVAL_CP = 300;
const CONVERT_MIN_PLY = 25;

const DRILL_TARGET_LIMIT = 60;

const DRILL_REFS_PER_BLOCK = 12;

const stmtCache = new Map<string, DatabaseT.Statement>();

function sql(text: string): DatabaseT.Statement {
  let s = stmtCache.get(text);
  if (!s) { s = db.prepare(text); stmtCache.set(text, s); }
  return s;
}

function optional<T>(fallback: T, read: () => T): T {
  try { return read(); } catch { return fallback; }
}

function secondsCutoff(nowTs: number, days: number): number {
  return Math.floor((nowTs - days * 86_400_000) / 1000);
}
function ageDaysFromSeconds(nowTs: number, endTimeSeconds: number): number {
  return Math.max(0, (nowTs - endTimeSeconds * 1000) / 86_400_000);
}

export function currentRapidRating(): number {
  const row = sql(
    `SELECT user_rating r FROM rated_games WHERE time_class = 'rapid' AND user_rating IS NOT NULL
      ORDER BY end_time DESC LIMIT 1`,
  ).get() as { r: number } | undefined;
  return row?.r ?? 1500;
}

function ratingFloor(ratingNow: number): number {
  return ratingNow - RATING_FLOOR_OFFSET;
}

const ENDGAME_TYPE_TAGS = ['endgame', 'rookEndgame', 'queenRookEndgame', 'queenEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame'];
const LEAK_CASE = `CASE
  WHEN m.eval_before >= ${CONVERT_EVAL_CP} THEN 'CONVERT'
  WHEN m.motifs LIKE '%allowed:%' AND m.motifs LIKE '%rookEndgame%' THEN 'DEFENSE_EG'
  WHEN m.motifs LIKE '%allowed:%' THEN 'DEFENSE'
  WHEN m.motifs LIKE '%rookEndgame%' THEN 'ENDGAME_ROOK'
  WHEN EXISTS (SELECT 1 FROM json_each(m.motifs) j
               WHERE j.value NOT IN (${ENDGAME_TYPE_TAGS.map((t) => `'${t}'`).join(', ')})) THEN 'ATTACK'
  WHEN m.phase = 'opening' THEN 'OPENING'
  ELSE 'POSITIONAL' END`;

const LEAK_INDEX: Readonly<Record<Leak, number>> =
  Object.fromEntries(LEAKS.map((l, i) => [l, i])) as Record<Leak, number>;

export interface LeakMeasurement {
  leak: Leak;

  L: number;

  se: number;

  measuredGames: number;
}

export interface LeakInventory {
  leaks: LeakMeasurement[];
  windowGames: number;
  windowMistakes: number;

  untaggedShare: number;
  tier: DataTier;

  widened: boolean;

  measuredAt: number;
}

interface InventoryCacheEntry { key: string; value: LeakInventory }
let inventoryCache: InventoryCacheEntry | null = null;

let srsPoolCache: { key: string; value: SrsPool } | null = null;

export function invalidateLeakInventory(): void {
  inventoryCache = null;
  srsPoolCache = null;
}

function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function computeLeakInventory(
  nowTs: number = Date.now(),
  params: Params = DEFAULT_PARAMS,
): LeakInventory {
  const ratingNow = currentRapidRating();
  const key = `${mistakesStamp()}|${localDate(new Date(nowTs))}|${ratingNow}|${params.thinWindowGames}`;
  if (inventoryCache && inventoryCache.key === key) return inventoryCache.value;

  const floor = ratingFloor(ratingNow);
  const cutoff = secondsCutoff(nowTs, DIAGNOSIS_WINDOW_DAYS);

  const windowed = sql(
    `SELECT id, end_time et FROM rated_games
      WHERE analyzed = 1 AND time_class IN ('rapid','blitz')
        AND end_time >= ? AND user_rating >= ?
      ORDER BY end_time DESC`,
  ).all(cutoff, floor) as Array<{ id: string; et: number }>;

  const tier: DataTier = windowed.length >= params.sufficiencyMeasured ? 'measured'
    : windowed.length >= params.sufficiencyThin ? 'thin' : 'assumed';
  const widened = windowed.length < params.sufficiencyMeasured;
  const games = widened
    ? sql(
      `SELECT id, end_time et FROM rated_games
        WHERE analyzed = 1 AND time_class IN ('rapid','blitz') AND user_rating >= ?
        ORDER BY end_time DESC LIMIT ?`,
    ).all(floor, params.thinWindowGames) as Array<{ id: string; et: number }>
    : windowed;

  const value = measureLeaks(games, floor, nowTs, tier, widened, params);
  inventoryCache = { key, value };
  return value;
}

function measureLeaks(
  games: Array<{ id: string; et: number }>,
  floor: number,
  nowTs: number,
  tier: DataTier,
  widened: boolean,
  params: Params,
): LeakInventory {
  const n = games.length;
  if (!n) {
    return {
      leaks: LEAKS.map((leak) => ({ leak, L: 0, se: 0, measuredGames: 0 })),
      windowGames: 0, windowMistakes: 0, untaggedShare: 0, tier, widened, measuredAt: nowTs,
    };
  }

  const oldest = games[n - 1].et;
  const rows = sql(
    `SELECT m.game_id gid, m.eval_before eb, m.eval_after ea, m.motifs mo, ${LEAK_CASE} leak
       FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
      WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz')
        AND g.end_time >= ? AND g.user_rating >= ?`,
  ).all(oldest, floor) as Array<{
    gid: string; eb: number | null; ea: number | null; mo: string | null; leak: Leak;
  }>;

  const index = new Map(games.map((g, i) => [g.id, i]));
  const weight = new Float64Array(n);

  const perGame = new Float64Array(n * LEAKS.length);
  const touched = LEAKS.map(() => new Set<number>());
  let weightSum = 0;
  for (let i = 0; i < n; i++) {
    weight[i] = Math.pow(2, -ageDaysFromSeconds(nowTs, games[i].et) / 75);
    weightSum += weight[i];
  }

  let totalWp = 0;
  let untaggedWp = 0;
  let mistakes = 0;
  for (const r of rows) {
    const i = index.get(r.gid);
    if (i === undefined) continue;
    const d = Math.max(0, wp(r.eb ?? 0, params) - wp(r.ea ?? 0, params));
    const l = LEAK_INDEX[r.leak] ?? LEAK_INDEX.POSITIONAL;
    perGame[i * LEAKS.length + l] += d;
    if (d > 0) touched[l].add(i);
    totalWp += weight[i] * d;
    if (!r.mo || r.mo === '[]') untaggedWp += weight[i] * d;
    mistakes++;
  }

  const L = new Float64Array(LEAKS.length);
  for (let i = 0; i < n; i++) {
    for (let l = 0; l < LEAKS.length; l++) L[l] += weight[i] * perGame[i * LEAKS.length + l];
  }
  for (let l = 0; l < LEAKS.length; l++) L[l] /= weightSum;

  const rnd = seededRandom((mistakes * 2654435761 + n) >>> 0);
  const draws = LEAKS.map(() => new Float64Array(BOOTSTRAP_RESAMPLES));
  const acc = new Float64Array(LEAKS.length);
  for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) {
    acc.fill(0);
    let ws = 0;
    for (let j = 0; j < n; j++) {
      const i = (rnd() * n) | 0;
      ws += weight[i];
      for (let l = 0; l < LEAKS.length; l++) acc[l] += weight[i] * perGame[i * LEAKS.length + l];
    }
    for (let l = 0; l < LEAKS.length; l++) draws[l][b] = ws > 0 ? acc[l] / ws : 0;
  }

  const leaks: LeakMeasurement[] = LEAKS.map((leak, l) => {
    const d = draws[l];
    let mean = 0;
    for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) mean += d[b];
    mean /= BOOTSTRAP_RESAMPLES;
    let variance = 0;
    for (let b = 0; b < BOOTSTRAP_RESAMPLES; b++) variance += (d[b] - mean) ** 2;
    variance /= Math.max(1, BOOTSTRAP_RESAMPLES - 1);
    return { leak, L: L[l], se: Math.sqrt(variance), measuredGames: touched[l].size };
  });

  return {
    leaks,
    windowGames: n,
    windowMistakes: mistakes,
    untaggedShare: totalWp > 0 ? untaggedWp / totalWp : 0,
    tier,
    widened,
    measuredAt: games[0].et * 1000,
  };
}

interface LeakStateRow {
  leak: string; x_stock: number; cum_effective_min: number; state: string;
  graduated_at: number | null; relapsed_at: number | null; measured_at: number;
}

function leakStateRows(): Map<Leak, LeakStateRow> {
  return optional(new Map<Leak, LeakStateRow>(), () => {
    const rows = sql(
      `SELECT leak, x_stock, cum_effective_min, state, graduated_at, relapsed_at, measured_at
         FROM leak_state`,
    ).all() as LeakStateRow[];
    return new Map(rows.map((r) => [r.leak as Leak, r]));
  });
}

function toLeakStats(inv: LeakInventory, nowTs: number, params: Params): LeakStat[] {
  const state = leakStateRows();
  const ranked = [...inv.leaks].sort((a, b) => b.L - a.L
    || LEAK_INDEX[a.leak] - LEAK_INDEX[b.leak]);
  const rank = new Map(ranked.map((m, i) => [m.leak, i]));

  const floor = ratingFloor(currentRapidRating());
  const sinceCache = new Map<number, number>();
  const gamesSince = (measuredAt: number): number => {
    let hit = sinceCache.get(measuredAt);
    if (hit === undefined) {
      hit = optional(0, () => (sql(
        `SELECT COUNT(*) c FROM rated_games
          WHERE analyzed = 1 AND time_class IN ('rapid','blitz')
            AND end_time >= ? AND user_rating >= ?`,
      ).get(Math.floor(measuredAt / 1000), floor) as { c: number }).c);
      sinceCache.set(measuredAt, hit);
    }
    return hit;
  };

  return inv.leaks.map((m) => {
    const row = state.get(m.leak);
    const i = rank.get(m.leak) ?? 0;
    const next = ranked[i + 1];
    const since = row ? gamesSince(row.measured_at) : 0;
    return {
      leak: m.leak,
      L: m.L,
      se: m.se,
      x: Math.min(params.X_MAX, Math.max(0, row?.x_stock ?? 0)),
      cumEffectiveMin: row?.cum_effective_min ?? 0,
      phase: row?.state === 'maintenance' ? 'maintenance' : 'binding',
      measuredGames: m.measuredGames,
      windowGames: inv.windowGames,
      sigmaLead: next && m.se > 0 ? (m.L - next.L) / m.se : null,
      gamesUntilVerdict: Math.max(0, params.graduationGames - since),
      measuredAt: nowTs,
      graduatedAt: row?.graduated_at ?? null,
      relapsedAt: row?.relapsed_at ?? null,
    };
  });
}

export function gamesPerDaySurvival(nowTs: number = Date.now()): SurvivalPoint[] {
  const rows = sql(
    `SELECT date(end_time,'unixepoch','localtime') d, COUNT(*) n FROM rated_games
      WHERE time_class IN ('rapid','blitz') AND end_time >= ?
      GROUP BY d`,
  ).all(secondsCutoff(nowTs, SURVIVAL_WINDOW_DAYS)) as Array<{ d: string; n: number }>;
  if (!rows.length) return [...SURVIVAL_SNAPSHOT];
  const counts = rows.map((r) => r.n);
  const days = counts.length;
  return SURVIVAL_K_GRID.map((k) => ({
    k, c: counts.filter((n) => n >= k).length / days,
  }));
}

function playCalib(
  survival: SurvivalPoint[],
  calib: Partial<Record<ActivityId, ActivityCalib>>,
  params: Params,
): PlayCalib {
  return {
    bPlay: params.bPlay,
    sigmaLog: params.sigmaLogPlay,
    muGame: calib.play?.mu ?? params.muGame,
    maxGames: params.maxGames,
    survival,
  };
}

export function clockFlagStats(nowTs: number = Date.now(), params: Params = DEFAULT_PARAMS): ClockStats {
  const rows = sql(
    `SELECT c.remain30 remain, g.result result
       FROM clock_stats c JOIN rated_games g ON g.id = c.game_id
      WHERE c.remain30 IS NOT NULL AND g.time_class = 'rapid' AND g.end_time >= ?`,
  ).all(secondsCutoff(nowTs, DIAGNOSIS_WINDOW_DAYS)) as Array<{ remain: number; result: string }>;
  if (!rows.length) return { flagRate: 0, scoreGap: 0, n: 0, retired: true };

  const score = (r: string): number => (r === 'win' ? 1 : r === 'draw' ? 0.5 : 0);
  const flagged = rows.filter((r) => r.remain < CLOCK_FLAG_SECONDS);
  const rest = rows.filter((r) => r.remain >= CLOCK_FLAG_SECONDS);
  const mean = (xs: Array<{ result: string }>): number =>
    (xs.length ? xs.reduce((s, r) => s + score(r.result), 0) / xs.length : 0);
  const flagRate = flagged.length / rows.length;
  return {
    flagRate,

    scoreGap: Math.max(0, mean(rest) - mean(flagged)),
    n: flagged.length,
    retired: flagRate < params.clockRetireFlagRate,
  };
}

export function layoffDays(nowTs: number = Date.now()): number {
  const row = sql(
    `SELECT MAX(end_time) et FROM rated_games
      WHERE time_class IN ('rapid','blitz')`,
  ).get() as { et: number | null };
  if (!row.et) return 0;
  return ageDaysFromSeconds(nowTs, row.et);
}

export function filteredSrsPool(nowTs: number = Date.now(), params: Params = DEFAULT_PARAMS): SrsPool {
  const floor = ratingFloor(currentRapidRating());

  const key = [
    (sql('SELECT MAX(id) id FROM srs_cards').get() as { id: number | null }).id ?? 0,
    mistakesStamp(),
    localDate(new Date(nowTs)),
    floor,
  ].join('|');
  if (srsPoolCache && srsPoolCache.key === key) return srsPoolCache.value;

  const rows = sql(
    `SELECT leak, COUNT(*) n FROM (
       SELECT ${LEAK_CASE} leak
         FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
        WHERE g.time_class IN ('rapid','blitz') AND g.end_time >= ? AND g.user_rating >= ?
          AND EXISTS (SELECT 1 FROM srs_cards s
                       WHERE s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
                         AND s.retired <> 1)
     ) GROUP BY leak`,
  ).all(secondsCutoff(nowTs, SRS_POOL_DAYS), floor) as Array<{ leak: Leak; n: number }>;

  const byLeak: Partial<Record<Leak, number>> = {};
  let total = 0;
  for (const r of rows) { byLeak[r.leak] = r.n; total += r.n; }

  const value: SrsPool = {
    byLeak,
    total,

    untaggedCards: byLeak.POSITIONAL ?? 0,
    timeCriticality: srsTimeCriticality(nowTs, params),
  };
  srsPoolCache = { key, value };
  return value;
}

export interface FilteredSrsCard {
  id: number; kind: string; ref: string; fen: string; data: string;
  due: number; stability: number; difficulty: number; reps: number; lapses: number; state: number;
  last_review: number | null; retired: number; introduced_at: number | null;
  leak: Leak;
}

export function filteredSrsCards(
  opts: { leak?: Leak | null; limit?: number; nowTs?: number } = {},
): FilteredSrsCard[] {
  const nowTs = opts.nowTs ?? Date.now();
  const leak = opts.leak ?? null;
  const limit = Math.min(100, Math.max(1, Math.round(opts.limit ?? 30)));
  const floor = ratingFloor(currentRapidRating());
  return sql(
    `SELECT * FROM (
       SELECT s.id, s.kind, s.ref, s.fen, s.data, s.due, s.stability, s.difficulty, s.reps, s.lapses,
              s.state, s.last_review, s.retired, s.introduced_at, ${LEAK_CASE} leak, g.end_time endTime
         FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
         JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
        WHERE s.retired <> 1 AND g.time_class IN ('rapid','blitz') AND g.end_time >= ? AND g.user_rating >= ?
          AND (s.reps = 0 OR s.due <= ?)
     ) WHERE (? IS NULL OR leak = ?)
     ORDER BY (reps > 0) DESC, CASE WHEN reps > 0 THEN due ELSE 0 END ASC, endTime DESC
     LIMIT ?`,
  ).all(secondsCutoff(nowTs, SRS_POOL_DAYS), floor, nowTs, leak, leak, limit)
    .map((row) => { const { endTime: _t, ...card } = row as FilteredSrsCard & { endTime: number }; return card; });
}

const MISSED = `FROM srs_cards s JOIN move_labels l
     ON l.game_id = substr(s.ref, 1, instr(s.ref, ':') - 1) AND l.ply = CAST(substr(s.ref, instr(s.ref, ':') + 1) AS INTEGER) AND l.label = 'miss'
   JOIN rated_games g ON g.id = l.game_id
  WHERE s.kind = 'mistake' AND s.retired <> 1 AND (s.reps = 0 OR s.due <= ?)`;
export function missedChanceCards(limit = 30, nowTs = Date.now()): SrsCardRow[] {
  return sql(`SELECT s.* ${MISSED} ORDER BY (s.reps > 0) DESC, CASE WHEN s.reps > 0 THEN s.due ELSE 0 END, g.end_time DESC LIMIT ?`)
    .all(nowTs, Math.min(100, Math.max(1, limit))) as SrsCardRow[];
}
export const missedChanceCount = (nowTs = Date.now()): number => (sql(`SELECT COUNT(*) n ${MISSED}`).get(nowTs) as { n: number }).n;

function srsTimeCriticality(nowTs: number, params: Params): number {
  const rows = sql(
    `SELECT stability, last_review FROM srs_cards
      WHERE kind = 'mistake' AND retired = 0 AND last_review IS NOT NULL AND stability > 0`,
  ).all() as Array<{ stability: number; last_review: number }>;
  let worst = 0;
  for (const r of rows) {
    const elapsed = Math.max(0, (nowTs - r.last_review) / 86_400_000);
    const R = srsRetrievability(r.stability, elapsed);
    worst = Math.max(worst, srsDeferCost(R, 1, r.stability, params));
  }
  return worst;
}

export function unreviewedRecentLosses(
  days = 2,
  nowTs: number = Date.now(),
): Array<{ id: string; opp: string; day: string; url: string | null; endTime: number; mistakes: number }> {
  const today = new Date(nowTs);
  const cutoff = Math.floor(
    new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1)).getTime() / 1000,
  );
  const rows = sql(
    `SELECT g.id, g.opp_name opp, g.url, g.end_time endTime,
            date(g.end_time,'unixepoch','localtime') day,
            (SELECT COUNT(*) FROM counted_mistakes mm WHERE mm.game_id = g.id) mistakes
       FROM rated_games g
      WHERE g.result = 'loss' AND g.analyzed = 1 AND g.time_class IN ('rapid','blitz')
        AND g.end_time >= ?
        AND NOT EXISTS (
          SELECT 1 FROM counted_mistakes m
            JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
           WHERE m.game_id = g.id AND s.last_review IS NOT NULL)
      ORDER BY g.end_time DESC`,
  ).all(cutoff) as Array<{
    id: string; opp: string; url: string | null; endTime: number; day: string; mistakes: number;
  }>;
  let reviewed: string[] = [];
  try {
    const v = JSON.parse(getMeta('reviewed_games') || '[]');
    if (Array.isArray(v)) reviewed = v.map(String);
  } catch {  }
  return rows.filter((r) => !reviewed.includes(String(r.id)));
}

export function freshLosses(nowTs: number = Date.now()): FreshLoss[] {
  return unreviewedRecentLosses(FRESH_LOSS_DAYS, nowTs).map((r) => ({
    gameId: r.id,
    ageDays: ageDaysFromSeconds(nowTs, r.endTime),
    mistakes: r.mistakes,
    url: r.url ?? undefined,
    opponent: r.opp ?? undefined,
  }));
}

export interface CourseFile extends CourseInput {
  pathOrder?: number;
  library?: boolean;
  prereqs?: string[];
  lessons: LessonInput[];
}

const courseCache = new Map<string, { mtime: number; course: CourseFile }>();

export function loadCourses(): CourseFile[] {
  const dir = path.join(DATA_DIR, 'courses');
  if (!existsSync(dir)) return [];
  const out: CourseFile[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.json')) continue;
    const full = path.join(dir, f);
    try {
      const mtime = statSync(full).mtimeMs;
      const hit = courseCache.get(f);
      if (hit && hit.mtime === mtime) { out.push(hit.course); continue; }
      const course = JSON.parse(readFileSync(full, 'utf8')) as CourseFile;
      if (!course?.id || !Array.isArray(course.lessons)) continue;
      courseCache.set(f, { mtime, course });
      out.push(course);
    } catch {  }
  }
  return out;
}

export function courseCandidates(): CourseSegment[] {
  const courses = loadCourses();
  if (!courses.length) return [];

  let progress: Record<string, string[]> = {};
  try { progress = JSON.parse(getMeta('course_progress') ?? '{}'); } catch { progress = {}; }
  const done = (c: CourseFile): Set<string> => new Set((progress[c.id] ?? []).filter(id=>c.lessons.some(l=>l.id===id)));
  const complete = (c: CourseFile): boolean => done(c).size >= c.lessons.length;
  const byId = new Map(courses.map((c) => [c.id, c]));

  const unlocked = courses.filter((c) => !c.library && (c.prereqs ?? []).every((p) => {
    const pc = byId.get(p);
    return !pc || complete(pc);
  }));

  const byTier = (a: CourseFile, b: CourseFile): number =>
    ((a.pathOrder ?? a.tier ?? 9) - (b.pathOrder ?? b.tier ?? 9)) || a.id.localeCompare(b.id);
  const started = unlocked.filter((c) => done(c).size > 0 && !complete(c)).sort(byTier);
  const fresh = unlocked.filter((c) => done(c).size === 0).sort(byTier);
  const course = started[0] ?? fresh[0];
  if (!course) return [];

  const finished = done(course);
  const remaining = course.lessons
    .filter((l) => !finished.has(l.id))
    .slice(0, COURSE_LESSON_LOOKAHEAD);

  const out: CourseSegment[] = [];
  for (const lesson of remaining) {

    const shares = leakSharesForLesson(course, lesson);
    const leakShares: LeakShares = {};
    for (const leak of LEAKS) if (shares[leak] > 0) leakShares[leak] = shares[leak];
    for (const seg of lessonSegments(lesson)) {
      out.push({
        courseId: course.id,
        courseTitle: course.title ?? course.id,
        track: course.track ?? course.category ?? '',
        lessonId: lesson.id,
        lessonTitle: lesson.title ?? lesson.id,
        index: seg.index,
        kind: seg.kind,
        minutes: seg.minutes,
        rawMinutes: seg.rawMinutes,
        exercises: seg.exercises,
        ownShare: seg.ownShare,

        specificity: seg.specificity,
        leakShares,
      });
    }
  }
  return out;
}

export function safecheckQueueSize(): number {
  const ids = [...bank('two', true), ...bank('two', false)].map((x) => x.id);
  const had = new Set((sql("SELECT DISTINCT item FROM mode_answers WHERE mode = 'two'").all() as Array<{ item: string }>).map((r) => r.item));
  return ids.filter((id) => !had.has(id)).length || ids.length;
}

export function convertTargets(nowTs: number = Date.now()): DrillTarget[] {
  const floor = ratingFloor(currentRapidRating());
  const winning = `e.ply >= ${CONVERT_MIN_PLY}
        AND ((g.color = 'white' AND e.cp >= ${CONVERT_EVAL_CP})
          OR (g.color = 'black' AND e.cp <= ${-CONVERT_EVAL_CP}))`;
  return sql(
    `SELECT g.id gameId,
            (SELECT MIN(e.ply) FROM evals e WHERE e.game_id = g.id AND ${winning}) ply
       FROM rated_games g
      WHERE g.analyzed = 1 AND g.time_class = 'rapid'
        AND g.end_time >= ? AND g.user_rating >= ?
        AND EXISTS (SELECT 1 FROM evals e WHERE e.game_id = g.id AND ${winning})
      ORDER BY g.end_time DESC
      LIMIT ${DRILL_TARGET_LIMIT}`,
  ).all(secondsCutoff(nowTs, DIAGNOSIS_WINDOW_DAYS), floor) as DrillTarget[];
}

export function rookEndgameTargets(nowTs: number = Date.now()): DrillTarget[] {
  const floor = ratingFloor(currentRapidRating());
  return sql(
    `SELECT m.game_id gameId, m.ply ply
       FROM rated_games g CROSS JOIN counted_mistakes m ON m.game_id = g.id
      WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz')
        AND g.end_time >= ? AND g.user_rating >= ?
        AND m.phase = 'endgame' AND m.motifs LIKE '%rookEndgame%'
        AND m.eval_before > -120 AND m.fen IS NOT NULL
      ORDER BY g.end_time DESC
      LIMIT ${DRILL_TARGET_LIMIT}`,
  ).all(secondsCutoff(nowTs, DIAGNOSIS_WINDOW_DAYS), floor) as DrillTarget[];
}

let deepcalcPoolCache: { band: number; n: number } | null = null;
export function deepcalcPoolSize(ratingNow: number): number {
  const band = Math.round(ratingNow / 50) * 50;
  if (deepcalcPoolCache && deepcalcPoolCache.band === band) return deepcalcPoolCache.n;
  const n = (sql(
    `SELECT COUNT(*) n FROM (
       SELECT 1 FROM puzzles INDEXED BY idx_puzzles_rating
        WHERE rating BETWEEN ? AND ? AND solve_plies BETWEEN 3 AND 5
        LIMIT 400)`,
  ).get(band - 250, band + 50) as { n: number }).n;
  deepcalcPoolCache = { band, n };
  return n;
}

function weakThemePool(limit: number): string[] {

  return themeWeaknesses()
    .filter((w) => w.score > 0 && w.mistakes >= 3 && !/Endgame$/.test(w.theme))
    .slice(0, limit)
    .map((w) => w.theme);
}

function repertoireLineCount(): number {
  return (sql('SELECT COUNT(*) n FROM repertoire_moves').get() as { n: number }).n;
}

export function activityCalibration(): Partial<Record<ActivityId, ActivityCalib>> {
  const out: Partial<Record<ActivityId, ActivityCalib>> = {};
  optional(undefined, () => {
    const rows = sql(
      `SELECT activity, mu_minutes, mu_prior, mu_n, complete_alpha, complete_beta,
              alpha_prior_w, p70_block_minutes, n_blocks
         FROM activity_calib`,
    ).all() as Array<{
      activity: string; mu_minutes: number; mu_prior: number; mu_n: number;
      complete_alpha: number; complete_beta: number; alpha_prior_w: number;
      p70_block_minutes: number | null; n_blocks: number;
    }>;
    for (const r of rows) {
      const prior = ACTIVITY_PRIORS[r.activity as ActivityId];
      if (!prior) continue;
      const denom = r.complete_alpha + r.complete_beta;
      out[r.activity as ActivityId] = {
        activity: r.activity as ActivityId,
        mu: r.mu_minutes > 0 ? r.mu_minutes : prior.muMinutes,
        muPrior: r.mu_prior > 0 ? r.mu_prior : prior.muMinutes,
        muN: r.mu_n,

        muBasis: r.mu_n > 5 ? 'measured' : 'assumed',
        alpha: denom > 0 ? r.complete_alpha / denom : prior.alphaSeed,
        alphaN: Math.max(0, denom - r.alpha_prior_w),
        p70BlockMinutes: r.p70_block_minutes,
        nBlocks: r.n_blocks,
      };
    }
  });
  return out;
}

export function transferPosteriors(params: Params = DEFAULT_PARAMS): TransferPosterior[] {
  return optional([] as TransferPosterior[], () => (sql(
    `SELECT activity, leak, rho_mean, rho_sigma_log, n_checkpoints, basis FROM transfer_posterior`,
  ).all() as Array<{
    activity: string; leak: string; rho_mean: number; rho_sigma_log: number;
    n_checkpoints: number; basis: string;
  }>).map((r) => ({
    activity: r.activity as ActivityId,
    leak: r.leak as Leak,
    rhoMean: r.rho_mean,
    rhoSigmaLog: r.rho_sigma_log || params.sigmaLogPrior,
    nCheckpoints: r.n_checkpoints,
    basis: (r.basis as Provenance) ?? 'assumed',
  })));
}

export function sessionsToday(todayLocal: string): PriorSession[] {
  return optional([] as PriorSession[], () => {
    const rows = sql(
      `SELECT id, started_ts, finished_ts, asked_minutes, realized_minutes
         FROM sessions WHERE date = ? ORDER BY started_ts`,
    ).all(todayLocal) as Array<{
      id: string; started_ts: number; finished_ts: number | null;
      asked_minutes: number; realized_minutes: number | null;
    }>;
    if (!rows.length) return [];

    const blocks = sql(
      `SELECT session_id, kind
         FROM session_blocks WHERE session_id IN (${rows.map(() => '?').join(',')})`,
    ).all(...rows.map((r) => r.id)) as Array<{ session_id: string; kind: ActivityId }>;
    return rows.map((r) => {
      const mine = blocks.filter((b) => b.session_id === r.id);
      const effectiveByLeak: Partial<Record<Leak, number>> = {};
      for (const effort of effortForSession(r.id)) {
        for (const leak of LEAKS) {
          const e = effort.byLeak[leak] ?? 0;
          if (e > 0) effectiveByLeak[leak] = (effectiveByLeak[leak] ?? 0) + e;
        }
      }
      return {
        id: r.id,
        startedTs: r.started_ts,
        finishedTs: r.finished_ts,
        askedMinutes: r.asked_minutes,
        realizedMinutes: r.realized_minutes ?? 0,
        effectiveByLeak,
        kinds: [...new Set(mine.map((b) => b.kind))],
      };
    });
  });
}

function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));

  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const jan1 = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - jan1.getTime()) / 86_400_000 + 1) / 7);
}

export function currentArm(nowTs: number = Date.now()): Arm {
  return isoWeek(new Date(nowTs)) % 2 === 0 ? 'TRAINING_HEAVY' : 'PLAY_HEAVY';
}

export interface ContextOptions {

  nowTs?: number;

  sessionId?: string;
  params?: Params;
}

export function buildContext(opts: ContextOptions = {}): Ctx {
  const params = opts.params ?? DEFAULT_PARAMS;
  const nowTs = opts.nowTs ?? Date.now();
  const todayLocal = localDate(new Date(nowTs));
  const ratingNow = currentRapidRating();

  const inventory = computeLeakInventory(nowTs, params);
  const leaks = toLeakStats(inventory, nowTs, params);
  const calib = activityCalibration();
  const survival = gamesPerDaySurvival(nowTs);

  const themes = weakThemePool(3);

  const convert = convertTargets(nowTs);
  const rookeg = rookEndgameTargets(nowTs);
  const targets: TargetInventory = {
    freshLosses: freshLosses(nowTs),
    safecheckQueue: safecheckQueueSize(),
    convertPositions: convert.length,
    convertTargets: convert,
    rookegDrills: rookeg.length,
    rookegTargets: rookeg,
    deepcalcPuzzles: deepcalcPoolSize(ratingNow),
    tacticsThemes: themes,
    repertoireLines: repertoireLineCount(),
    coachThemes: themes,
    courseSegments: courseCandidates(),
  };

  return {
    sessionId: opts.sessionId ?? `${todayLocal}:${nowTs}`,
    nowTs,
    todayLocal,
    ratingNow,
    arm: currentArm(nowTs),
    dataTier: inventory.tier,
    windowGames: inventory.windowGames,
    leaks,
    untaggedShare: inventory.untaggedShare,
    layoffDays: layoffDays(nowTs),
    play: playCalib(survival, calib, params),
    clock: clockFlagStats(nowTs, params),
    srs: filteredSrsPool(nowTs, params),
    targets,
    calib,
    transfer: transferPosteriors(params),
    sessionsToday: sessionsToday(todayLocal),

  };
}

export const BLOCK_ID_TOKEN = ':blockId';

export function withBlockId(deepLink: string, blockId: string): string {
  return deepLink.split(BLOCK_ID_TOKEN).join(encodeURIComponent(blockId));
}

function sharesOverLeaks(leakIds: readonly Leak[], leaks: LeakStat[]): LeakShares {
  const byLeak = new Map(leaks.map((l) => [l.leak, l]));
  const raw: LeakShares = {};
  for (const leak of leakIds) {
    const stat = byLeak.get(leak);
    if (stat && stat.L > 0) raw[leak] = stat.L;
  }
  return normaliseLeakShares(raw);
}

function primaryOf(shares: LeakShares): Leak | null {
  let best: Leak | null = null;
  for (const leak of LEAKS) {
    const v = shares[leak] ?? 0;
    if (v > 0 && (best === null || v > (shares[best] ?? 0))) best = leak;
  }
  return best;
}

function drillRefs(targets: DrillTarget[] | undefined): string[] {
  return (targets ?? []).slice(0, DRILL_REFS_PER_BLOCK).map((d) => `${d.gameId}:${d.ply}`);
}

function refTarget(refs: string[]): { drillIds?: string[] } {
  return refs.length ? { drillIds: refs } : {};
}

function refQuery(refs: string[]): string {
  return refs.length ? `&targets=${refs.join(',')}` : '';
}

function capFor(tau: number, calib: ActivityCalib | undefined):
{ M: number; mCapSource: 'tau' | 'learned' } {
  const prior = 2 * tau;
  if (calib && calib.nBlocks >= 8 && calib.p70BlockMinutes && calib.p70BlockMinutes > 0) {
    return { M: Math.min(prior, calib.p70BlockMinutes), mCapSource: 'learned' };
  }
  return { M: prior, mCapSource: 'tau' };
}

interface CandidateSeed {
  prior: ActivityPrior;
  leakShares: LeakShares;
  target: BlockTarget;
  deepLink: string;
  reason: string;
  idSuffix?: string;
  title?: string;
  specificity?: Specificity;
  valueMultiplier?: number;
  conditional?: 'play';
  valueCapElo?: number;
  provenance?: Provenance;

  maxMinutes?: number;

  minBlock?: number;
}

export function buildCandidates(ctx: Ctx, params: Params = DEFAULT_PARAMS): ActivityCandidate[] {
  const seeds: CandidateSeed[] = [];
  const t = ctx.targets;
  const P = ACTIVITY_PRIORS;
  const windowGames = ctx.windowGames;

  const muOf = (id: ActivityId): number => {
    const c = ctx.calib[id];
    return c?.mu && c.mu > 0 ? c.mu : P[id].muMinutes;
  };

  const loss = t.freshLosses[0];
  if (loss) {
    const shares = sharesOverLeaks(LEAKS, ctx.leaks);
    const top = primaryOf(shares);

    const untagged = top === 'POSITIONAL' || top === 'OPENING';
    seeds.push({
      prior: P.review,
      leakShares: shares,
      target: { gameId: loss.gameId, leak: top, ...(untagged ? { focus: 'untagged' } : {}) },
      deepLink: `/games/${loss.gameId}${untagged ? '?focus=untagged' : ''}`,
      title: loss.opponent ? `Review your loss vs ${loss.opponent}` : P.review.title,
      valueMultiplier: freshnessMultiplier(loss.ageDays, params),
      reason: `${loss.ageDays < 1.5 ? 'Your latest loss' : `Your loss from ${Math.round(loss.ageDays)} days ago`} has not been reviewed yet`
        + `${loss.mistakes ? ` and has ${loss.mistakes} marked mistake${loss.mistakes === 1 ? '' : 's'}` : ''}. `
        + `Reviewing your own game is the one block that covers every kind of error, including the `
        + `${Math.round(ctx.untaggedShare * 100)}% of lost win probability that has no tactical motif.`,
    });
  }

  if (t.safecheckQueue > 0) {
    const shares = sharesOverLeaks(P.safecheck.leaks, ctx.leaks);
    seeds.push({
      prior: P.safecheck,
      leakShares: shares,
      target: { leak: primaryOf(shares), targetP: P.safecheck.targetP },
      deepLink: `/safecheck?block=${BLOCK_ID_TOKEN}`,
      maxMinutes: t.safecheckQueue * muOf('safecheck'),
      reason: `${leakFact('DEFENSE', ctx.leaks, windowGames)} Positions from your own games: decide whether the move is safe before you see the answer.`,
    });
  }

  const srsShares = normaliseLeakShares(Object.fromEntries(
    P.srs.leaks.map((l) => [l, ctx.srs.byLeak[l] ?? 0]),
  ) as LeakShares);
  if (Object.keys(srsShares).length > 0) {
    const top = primaryOf(srsShares);
    seeds.push({
      prior: P.srs,
      leakShares: srsShares,
      target: { leak: top, poolFilter: 'filtered', targetP: P.srs.targetP },
      deepLink: `/puzzles/drill?block=${BLOCK_ID_TOKEN}&pool=filtered&leak=${top ?? 'DEFENSE'}`,
      maxMinutes: ctx.srs.total * muOf('srs'),

      reason: `Positions where you went wrong in your own games, drawn from ${ctx.srs.total.toLocaleString('en-US')} `
        + `such positions in games played near your current rating. Find the move you missed; spaced repetition brings back the ones you miss again.`
        + `${ctx.srs.timeCriticality < SRS_TIME_CRITICAL_THRESHOLD ? '' : ' Some are due for review today.'}`,
    });
  }

  const convertRefs = drillRefs(t.convertTargets);
  if (t.convertPositions > 0) {
    seeds.push({
      prior: P.convert,
      leakShares: sharesOverLeaks(P.convert.leaks, ctx.leaks),
      target: { leak: 'CONVERT', focus: 'playout', poolFilter: 'own', ...refTarget(convertRefs) },
      deepLink: `/endgames?mode=convert&block=${BLOCK_ID_TOKEN}${refQuery(convertRefs)}`,
      maxMinutes: t.convertPositions * muOf('convert'),
      reason: `${leakFact('CONVERT', ctx.leaks, windowGames)} Play your own winning positions out against the engine until the win is on the board.`,
    });
  }
  const rookegRefs = drillRefs(t.rookegTargets);
  if (t.rookegDrills > 0) {
    seeds.push({
      prior: P.rookeg,
      leakShares: sharesOverLeaks(P.rookeg.leaks, ctx.leaks),
      target: { leak: 'ENDGAME_ROOK', focus: 'playout', poolFilter: 'own', ...refTarget(rookegRefs) },
      deepLink: `/endgames?type=own&block=${BLOCK_ID_TOKEN}${refQuery(rookegRefs)}`,
      maxMinutes: t.rookegDrills * muOf('rookeg'),
      reason: `${leakFact(['ENDGAME_ROOK', 'DEFENSE_EG'], ctx.leaks, windowGames)} Your own rook endgames, played out with every move checked.`,
    });
  }

  if (ctx.srs.untaggedCards > 0) {
    seeds.push({
      prior: P.recall,
      leakShares: { POSITIONAL: 1 },
      target: { leak: 'POSITIONAL', poolFilter: 'filtered', targetP: P.recall.targetP },
      deepLink: `/puzzles/drill?block=${BLOCK_ID_TOKEN}&pool=filtered&leak=POSITIONAL`,
      maxMinutes: ctx.srs.untaggedCards * muOf('recall'),
      reason: `${Math.round(ctx.untaggedShare * 100)}% of the win probability you give away comes from mistakes with no tactical motif. `
        + `These are ${ctx.srs.untaggedCards} of those positions from your own games, with no hint about the theme.`,
    });
  }

  if (t.coachThemes.length) {
    seeds.push({
      prior: P.coach,
      leakShares: sharesOverLeaks(P.coach.leaks, ctx.leaks),
      target: { leak: 'DEFENSE', themes: t.coachThemes },
      deepLink: `/coach?themes=${encodeURIComponent(t.coachThemes.join(','))}&block=${BLOCK_ID_TOKEN}`,
      reason: 'A full game against the engine. It steers play toward themes you are due to work on, then debriefs you on where it caught you out.',
    });
  }

  if (t.deepcalcPuzzles > 0) {
    seeds.push({
      prior: P.deepcalc,
      leakShares: sharesOverLeaks(P.deepcalc.leaks, ctx.leaks),
      target: { leak: 'POSITIONAL', targetP: P.deepcalc.targetP },
      deepLink: `/deepcalc?block=${BLOCK_ID_TOKEN}`,
      reason: 'Enter the whole line, your moves and the replies you expect, before any feedback. '
        + 'It trains the part of calculation that one-move puzzles skip: finding the defence you did not consider.',
    });
  }

  const seg = t.courseSegments[0];
  if (seg) {
    seeds.push({
      prior: P.study,
      idSuffix: `${seg.courseId}:${seg.lessonId}:${seg.index}`,
      title: `${seg.lessonTitle} (${seg.kind === 'content' ? 'read' : `${seg.exercises} exercises`})`,
      leakShares: seg.leakShares,
      specificity: seg.specificity,
      target: {
        courseId: seg.courseId, lessonId: seg.lessonId, segment: seg.index,
        leak: primaryOf(seg.leakShares),
      },
      deepLink: `/courses/${seg.courseId}?lesson=${encodeURIComponent(seg.lessonId)}&segment=${seg.index}&block=${BLOCK_ID_TOKEN}`,
      maxMinutes: seg.minutes,
      minBlock: Math.min(P.study.minBlock, seg.minutes),
      reason: `The next part of ${seg.courseTitle} in your curriculum.`,
    });
  }

  if (t.tacticsThemes.length) {
    seeds.push({
      prior: P.tactics,
      leakShares: sharesOverLeaks(P.tactics.leaks, ctx.leaks),
      target: { leak: 'ATTACK', themes: t.tacticsThemes, targetP: P.tactics.targetP },
      deepLink: `/puzzles?theme=${encodeURIComponent(t.tacticsThemes.join(','))}&block=${BLOCK_ID_TOKEN}`,
      reason: `Rated puzzles on ${themeList(t.tacticsThemes)}, chosen by how much win probability each costs you in games and how you do on it in puzzles. Pitched so you should solve about ${Math.round((P.tactics.targetP ?? 0.75) * 4)} in 4.`,
    });
  }

  if (t.repertoireLines > 0) {
    seeds.push({
      prior: P.repertoire,
      leakShares: sharesOverLeaks(P.repertoire.leaks, ctx.leaks),
      target: { leak: 'OPENING' },
      deepLink: `/repertoire?block=${BLOCK_ID_TOKEN}`,
      maxMinutes: t.repertoireLines * muOf('repertoire'),
      reason: `${t.repertoireLines} opening lines from your repertoire are due for review.`,
    });
  }

  if (ctx.layoffDays >= 2 && t.deepcalcPuzzles > 0) {
    seeds.push({
      prior: P.warmup,
      leakShares: {},
      target: { targetP: P.warmup.targetP },
      deepLink: `/puzzles?warmup=1&targetP=0.90&offset=-300&block=${BLOCK_ID_TOKEN}`,
      conditional: 'play',
      valueCapElo: params.warmupCapElo,
      reason: `You have not played for ${Math.floor(ctx.layoffDays)} days. A few easy puzzles first, so your first rated game is not the warm-up.`,
    });
  }

  seeds.push({
    prior: P.play,
    leakShares: {},
    target: { games: 0 },
    deepLink: 'https://www.chess.com/play/online',
    reason: 'Rapid, and use your time. Games sync within about 20 minutes, so one you just finished may not be counted yet.',
  });

  return seeds.map((seed) => toCandidate(seed, ctx, params));
}

function toCandidate(seed: CandidateSeed, ctx: Ctx, params: Params): ActivityCandidate {
  const prior = seed.prior;
  const calib = ctx.calib[prior.id];
  const specificity = seed.specificity ?? prior.specificity;
  const isPlay = prior.id === 'play';
  const mu = isPlay
    ? ctx.play.muGame
    : (calib?.mu && calib.mu > 0 ? calib.mu : prior.muMinutes);

  const tau = prior.itemsPerTau > 0 ? tauFor(mu, prior.itemsPerTau) : prior.tauMinutes;

  const { M: capM, mCapSource } = isPlay
    ? { M: ctx.play.maxGames * ctx.play.muGame, mCapSource: 'tau' as const }
    : capFor(tau, calib);

  const M = Math.max(0, Math.min(capM, seed.maxMinutes ?? Number.POSITIVE_INFINITY));
  const sigmaLog = calib && calib.nBlocks >= params.sigmaLogCalibratedBlocks
    ? params.sigmaLogCalibrated
    : prior.sigmaLog;

  const reached = LEAKS.filter((l) => (seed.leakShares[l] ?? 0) > 0);
  const droppable = reached.length > 0
    && reached.every((l) => ctx.leaks.find((s) => s.leak === l)?.phase === 'maintenance');

  return {
    id: seed.idSuffix ? `${prior.id}:${seed.idSuffix}` : prior.id,
    kind: prior.id,
    title: seed.title ?? prior.title,
    leakShares: seed.leakShares,
    primaryLeak: primaryOf(seed.leakShares),

    rho: rhoFor({ id: prior.id, specificity, rhoOverride: prior.rhoOverride }, params),
    specificity,
    sigmaLog,
    tau,
    mu,
    unit: prior.unit,
    muBasis: calib?.muBasis ?? (prior.provenance === 'measured' ? 'measured' : 'assumed'),
    minBlock: seed.minBlock ?? prior.minBlock,
    M: prior.id === 'warmup' ? Math.min(M, params.warmupCapMinutes) : M,
    mCapSource,
    alpha: calib?.alpha ?? prior.alphaSeed,
    valueMultiplier: seed.valueMultiplier ?? 1,
    target: seed.target,
    deepLink: seed.deepLink,
    reason: seed.reason,
    provenance: seed.provenance ?? prior.provenance,
    targetP: prior.targetP ?? null,
    ...(droppable ? { droppable: true } : {}),
    ...(seed.conditional ? { conditional: seed.conditional } : {}),
    ...(seed.valueCapElo != null ? { valueCapElo: seed.valueCapElo } : {}),
  };
}
