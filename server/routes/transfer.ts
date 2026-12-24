import { Router } from 'express';
import type { Request, Response } from 'express';
import { db, getMeta, setMeta } from '../db/index';

const router = Router();

const WINDOW_WEEKS = 52;
const CACHE_KEY = 'transfer_scorecard_v1';
const CACHE_TTL_MS = 60 * 60 * 1000;
const MAX_THEMES = 10;
const FULL_ATTEMPTS = 10;
const LIST_ATTEMPTS = 3;
const DOSE_WEEKS = 4;
const EFFECT_WEEKS = 4;
const MIN_WINDOW_MOVES = 200;
const MIN_PAIRS = 6;
const R_BAND = 0.25;

const MOTIF_VOCAB = [
  'fork', 'pin', 'skewer', 'sacrifice', 'discoveredAttack', 'hangingPiece', 'promotion',
  'mate', 'mateIn1', 'mateIn2', 'mateIn3', 'backRankMate',
  'endgame', 'rookEndgame', 'queenEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame', 'queenRookEndgame',
];

const WK = `date(end_time, 'unixepoch', 'localtime', '-6 days', 'weekday 1')`;
const WK_G = `date(g.end_time, 'unixepoch', 'localtime', '-6 days', 'weekday 1')`;

const WK_RATED = `date(COALESCE(rated_ts, ts) / 1000, 'unixepoch', 'localtime', '-6 days', 'weekday 1')`;

let weeklyGamesStmtCached: ReturnType<typeof db.prepare> | null = null;
const weeklyGamesStmt = () => (weeklyGamesStmtCached ??= db.prepare(`
  SELECT ${WK} AS wk, count(*) AS games, coalesce(sum(ply_count), 0) AS plies
    FROM rated_games WHERE analyzed = 1 AND time_class IN ('rapid', 'blitz') AND end_time >= ?
   GROUP BY wk
`));

const attemptsStmt = db.prepare(`
  SELECT ts, themes FROM attempts
   WHERE track = 'standard' AND themes IS NOT NULL AND ts >= ?
`);

let motifWeeklyCached: ReturnType<typeof db.prepare> | null = null;
const motifWeeklyStmt = () => (motifWeeklyCached ??= db.prepare(`
  SELECT ${WK_G} AS wk, replace(j.value, 'allowed:', '') AS theme, count(*) AS n
    FROM rated_mistakes m JOIN games g ON g.id = m.game_id, json_each(m.motifs) j
   WHERE g.time_class IN ('rapid', 'blitz') AND g.end_time >= ?
   GROUP BY wk, theme
`));

let motifVocabCached: ReturnType<typeof db.prepare> | null = null;
const motifVocabStmt = () => (motifVocabCached ??= db.prepare(`
  SELECT DISTINCT replace(j.value, 'allowed:', '') AS theme
    FROM rated_mistakes m JOIN games g ON g.id = m.game_id, json_each(m.motifs) j
   WHERE g.time_class IN ('rapid', 'blitz')
`));

let rapidWeeklyStmtCached: ReturnType<typeof db.prepare> | null = null;
const rapidWeeklyStmt = () => (rapidWeeklyStmtCached ??= db.prepare(`
  SELECT wk, rating FROM (
    SELECT ${WK} AS wk, user_rating AS rating,
           row_number() OVER (PARTITION BY ${WK} ORDER BY end_time DESC) AS rn
      FROM rated_games
     WHERE time_class = 'rapid' AND user_rating IS NOT NULL AND end_time >= ?
  ) WHERE rn = 1 ORDER BY wk
`));

let puzzleWeeklyCached: ReturnType<typeof db.prepare> | null = null;
const puzzleWeeklyStmt = () => (puzzleWeeklyCached ??= db.prepare(`
  SELECT wk, rating FROM (
    SELECT ${WK_RATED} AS wk, rating_after AS rating,
           row_number() OVER (PARTITION BY ${WK_RATED} ORDER BY COALESCE(rated_ts, ts) DESC, id DESC) AS rn
      FROM attempts
     WHERE track = 'standard' AND rating_after IS NOT NULL AND COALESCE(rated_ts, ts) >= ?
  ) WHERE rn = 1 ORDER BY wk
`));

let blunderWeeklyCached: ReturnType<typeof db.prepare> | null = null;
const blunderWeeklyStmt = () => (blunderWeeklyCached ??= db.prepare(`
  SELECT ${WK_G} AS wk, count(*) AS n
    FROM rated_mistakes m JOIN games g ON g.id = m.game_id
   WHERE m.severity = 'blunder' AND g.time_class IN ('rapid', 'blitz') AND g.end_time >= ?
   GROUP BY wk
`));

type Verdict = 'improving' | 'flat' | 'worsening' | 'insufficient';

export interface ThemeCard {
  theme: string;
  attempts: number;
  occurrences: number;
  dose: number[];
  rate: (number | null)[];
  verdict: Verdict;
  reason: string;
  r: number | null;
  pairs: number;
  effectPer10: number | null;
  olderRate: number | null;
  recentRate: number | null;
}

interface TrendPoint { week: string; value: number }
interface TrendSeries { points: TrendPoint[]; current: number | null; delta: number | null }

export interface ScorecardPayload {
  generatedAt: number;
  windowWeeks: number;
  weeks: string[];
  headline: string;
  note: string;
  overall: { rapid: TrendSeries; puzzle: TrendSeries; blunders: TrendSeries };
  themes: ThemeCard[];
  unmeasured: { theme: string; attempts: number }[];
  totals: { attempts: number; analyzedGames: number; userMoves: number; weeks: number };
}

const pad2 = (n: number) => String(n).padStart(2, '0');
const dayStr = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

function mondayOf(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - ((d.getDay() + 6) % 7));
}

function pearson(x: number[], y: number[]): number | null {
  const n = x.length;
  if (n < 2) return null;
  const mx = x.reduce((s, v) => s + v, 0) / n;
  const my = y.reduce((s, v) => s + v, 0) / n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = x[i] - mx, dy = y[i] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  if (sxx === 0 || syy === 0) return null;
  return sxy / Math.sqrt(sxx * syy);
}

export interface DoseCorrelation { r: number | null; pairs: number; effectPer10: number | null; doseVaries: boolean }

export function correlateDose(dose: number[], occ: number[], moves: number[]): DoseCorrelation {
  const xs: number[] = [], ys: number[] = [];
  const span = DOSE_WEEKS + EFFECT_WEEKS;
  for (let w = 0; w + span <= dose.length; w++) {
    let d = 0, o1 = 0, m1 = 0, o2 = 0, m2 = 0;
    for (let i = w; i < w + DOSE_WEEKS; i++) { d += dose[i]; o1 += occ[i]; m1 += moves[i]; }
    for (let i = w + DOSE_WEEKS; i < w + span; i++) { o2 += occ[i]; m2 += moves[i]; }
    if (m1 < MIN_WINDOW_MOVES || m2 < MIN_WINDOW_MOVES) continue;
    xs.push(d);
    ys.push((100 * o2) / m2 - (100 * o1) / m1);
  }

  const doseVaries = new Set(xs).size >= 2 && Math.max(0, ...xs) >= 3;
  const r = doseVaries ? pearson(xs, ys) : null;
  let effectPer10: number | null = null;
  if (r !== null) {

    const n = xs.length;
    const mx = xs.reduce((s, v) => s + v, 0) / n;
    const my = ys.reduce((s, v) => s + v, 0) / n;
    let sxx = 0, sxy = 0;
    for (let i = 0; i < n; i++) { sxx += (xs[i] - mx) ** 2; sxy += (xs[i] - mx) * (ys[i] - my); }
    if (sxx > 0) effectPer10 = +((10 * sxy) / sxx).toFixed(2);
  }
  return { r: r === null ? null : +r.toFixed(2), pairs: xs.length, effectPer10, doseVaries };
}

function pooledRate(occ: number[], moves: number[], from: number, to: number): number | null {
  let o = 0, m = 0;
  for (let i = from; i < to; i++) { o += occ[i]; m += moves[i]; }
  return m >= MIN_WINDOW_MOVES ? +((100 * o) / m).toFixed(2) : null;
}

function trendOfPoints(points: TrendPoint[], digits = 0): TrendSeries {
  const current = points.length ? points[points.length - 1].value : null;
  let delta: number | null = null;
  if (points.length >= 4) {
    const mid = Math.floor(points.length / 2);
    const avg = (a: TrendPoint[]) => a.reduce((s, p) => s + p.value, 0) / a.length;
    delta = +(avg(points.slice(mid)) - avg(points.slice(0, mid))).toFixed(Math.max(digits, 1));
  }
  return { points, current, delta };
}

export function buildScorecard(): ScorecardPayload {
  const curMonday = mondayOf(new Date());
  const startMonday = new Date(curMonday.getFullYear(), curMonday.getMonth(), curMonday.getDate() - (WINDOW_WEEKS - 1) * 7);
  const cutoffSec = Math.floor(startMonday.getTime() / 1000);
  const cutoffMs = startMonday.getTime();

  let weeks: string[] = [];
  for (let d = new Date(startMonday); d <= curMonday; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 7)) {
    weeks.push(dayStr(d));
  }
  const wIdx = new Map(weeks.map((w, i) => [w, i]));

  let gamesW: number[] = new Array(weeks.length).fill(0);
  let movesW: number[] = new Array(weeks.length).fill(0);
  for (const r of weeklyGamesStmt().all(cutoffSec) as { wk: string; games: number; plies: number }[]) {
    const i = wIdx.get(r.wk);
    if (i === undefined) continue;
    gamesW[i] = r.games;
    movesW[i] = Math.round(r.plies / 2);
  }

  const doseByTheme = new Map<string, number[]>();
  const attemptsByTheme = new Map<string, number>();
  let attemptCount = 0;
  for (const row of attemptsStmt.all(cutoffMs) as { ts: number; themes: string }[]) {
    const i = wIdx.get(dayStr(mondayOf(new Date(row.ts))));
    if (i === undefined) continue;
    attemptCount++;
    for (const t of new Set(row.themes.trim().split(/\s+/).filter(Boolean))) {
      let arr = doseByTheme.get(t);
      if (!arr) { arr = new Array(weeks.length).fill(0); doseByTheme.set(t, arr); }
      arr[i]++;
      attemptsByTheme.set(t, (attemptsByTheme.get(t) ?? 0) + 1);
    }
  }

  const occByTheme = new Map<string, number[]>();
  const occTotals = new Map<string, number>();
  for (const r of motifWeeklyStmt().all(cutoffSec) as { wk: string; theme: string; n: number }[]) {
    const i = wIdx.get(r.wk);
    if (i === undefined) continue;
    let arr = occByTheme.get(r.theme);
    if (!arr) { arr = new Array(weeks.length).fill(0); occByTheme.set(r.theme, arr); }
    arr[i] += r.n;
    occTotals.set(r.theme, (occTotals.get(r.theme) ?? 0) + r.n);
  }

  let blunderW: number[] = new Array(weeks.length).fill(0);
  for (const r of blunderWeeklyStmt().all(cutoffSec) as { wk: string; n: number }[]) {
    const i = wIdx.get(r.wk);
    if (i !== undefined) blunderW[i] = r.n;
  }

  let first = 0;
  const doseArrays = [...doseByTheme.values()];
  while (first < weeks.length - (DOSE_WEEKS + EFFECT_WEEKS) && gamesW[first] === 0 && !doseArrays.some((a) => a[first] > 0)) first++;
  if (first > 0) {
    const cut = <T,>(a: T[]) => a.slice(first);
    weeks = cut(weeks); gamesW = cut(gamesW); movesW = cut(movesW); blunderW = cut(blunderW);
    for (const [k, v] of doseByTheme) doseByTheme.set(k, cut(v));
    for (const [k, v] of occByTheme) occByTheme.set(k, cut(v));
  }
  const firstWeek = weeks[0];

  const measurable = new Set(MOTIF_VOCAB);
  for (const r of motifVocabStmt().all() as { theme: string }[]) measurable.add(r.theme);

  const ranked = [...attemptsByTheme.entries()]
    .filter(([t]) => measurable.has(t))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const picked = [
    ...ranked.filter(([, n]) => n >= FULL_ATTEMPTS),

    ...ranked.filter(([, n]) => n >= LIST_ATTEMPTS && n < FULL_ATTEMPTS),
  ].slice(0, MAX_THEMES);

  const unmeasured = [...attemptsByTheme.entries()]
    .filter(([t, n]) => !measurable.has(t) && n >= FULL_ATTEMPTS)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 12)
    .map(([theme, attempts]) => ({ theme, attempts }));

  const zeros = new Array(weeks.length).fill(0);
  const mid = Math.floor(weeks.length / 2);

  const themes: ThemeCard[] = picked.map(([theme, attempts]) => {
    const dose = doseByTheme.get(theme) ?? zeros;
    const occ = occByTheme.get(theme) ?? zeros;
    const occurrences = occTotals.get(theme) ?? 0;
    const rate = weeks.map((_, i) => (movesW[i] > 0 ? +((100 * occ[i]) / movesW[i]).toFixed(2) : null));
    const olderRate = pooledRate(occ, movesW, 0, mid);
    const recentRate = pooledRate(occ, movesW, mid, weeks.length);
    const cor = correlateDose(dose, occ, movesW);

    let verdict: Verdict;
    let reason: string;
    if (attempts < FULL_ATTEMPTS) {
      verdict = 'insufficient';
      reason = `needs ${FULL_ATTEMPTS}+ trained attempts to judge, has ${attempts}`;
    } else if (occurrences === 0) {
      verdict = 'insufficient';
      reason = 'this motif has not appeared in your analyzed games in the window';
    } else if (cor.pairs < MIN_PAIRS) {
      verdict = 'insufficient';
      reason = `only ${cor.pairs} usable 8-week window${cor.pairs === 1 ? '' : 's'} of overlapping training + games, need ${MIN_PAIRS}`;
    } else if (!cor.doseVaries) {
      verdict = 'insufficient';
      reason = 'training dose is too uniform across windows to correlate against';
    } else if (cor.r === null) {
      verdict = 'flat';
      reason = 'in-game mistake rate never moved across the windows';
    } else if (cor.r <= -R_BAND) {
      verdict = 'improving';
      reason = `heavier training months precede a falling in-game rate (r = ${cor.r})`;
    } else if (cor.r >= R_BAND) {
      verdict = 'worsening';
      reason = `in-game rate rose after heavier training months (r = ${cor.r}), may just mean you train what's already hurting`;
    } else {
      verdict = 'flat';
      reason = `no correlation between dose and the following month's rate (r = ${cor.r})`;
    }

    return { theme, attempts, occurrences, dose, rate, verdict, reason, r: cor.r, pairs: cor.pairs, effectPer10: cor.effectPer10, olderRate, recentRate };
  });

  const rapidPoints = (rapidWeeklyStmt().all(cutoffSec) as { wk: string; rating: number }[])
    .filter((r) => r.wk >= firstWeek)
    .map((r) => ({ week: r.wk, value: r.rating }));
  const puzzlePoints = (puzzleWeeklyStmt().all(cutoffMs) as { wk: string; rating: number }[])
    .filter((r) => r.wk >= firstWeek)
    .map((r) => ({ week: r.wk, value: Math.round(r.rating) }));
  const blunderPoints: TrendPoint[] = [];
  for (let i = 0; i < weeks.length; i++) {
    if (movesW[i] > 0) blunderPoints.push({ week: weeks[i], value: +((100 * blunderW[i]) / movesW[i]).toFixed(2) });
  }

  const bOlder = pooledRate(blunderW, movesW, 0, mid);
  const bRecent = pooledRate(blunderW, movesW, mid, weeks.length);
  const blunders: TrendSeries = {
    points: blunderPoints,
    current: blunderPoints.length ? blunderPoints[blunderPoints.length - 1].value : null,
    delta: bOlder !== null && bRecent !== null ? +(bRecent - bOlder).toFixed(2) : null,
  };

  const rated = themes.filter((t) => t.verdict !== 'insufficient');
  const improving = rated.filter((t) => t.verdict === 'improving').length;
  const worsening = rated.filter((t) => t.verdict === 'worsening').length;
  let headline: string;
  if (rated.length === 0) {
    headline = 'Not enough overlapping training and game history to judge transfer yet.';
  } else if (improving > 0 && worsening === 0) {
    headline = `Training looks like it's transferring: ${improving} of ${rated.length} measurable themes improve after training blocks.`;
  } else if (improving > worsening) {
    headline = `${improving} of ${rated.length} measurable themes improve after training blocks, ${worsening} move${worsening === 1 ? 's' : ''} the wrong way.`;
  } else if (worsening > improving) {
    headline = `Transfer isn't showing yet: ${worsening} of ${rated.length} measurable themes worsen after training blocks.`;
  } else {
    headline = `No clear transfer signal yet across ${rated.length} measurable themes.`;
  }

  return {
    generatedAt: Date.now(),
    windowWeeks: weeks.length,
    weeks,
    headline,
    note: 'Suggestive, not causal, overlapping 8-week windows, no control group, and small weekly samples. Treat direction as a hint, not proof.',
    overall: {
      rapid: trendOfPoints(rapidPoints),
      puzzle: trendOfPoints(puzzlePoints),
      blunders,
    },
    themes,
    unmeasured,
    totals: {
      attempts: attemptCount,
      analyzedGames: gamesW.reduce((s, v) => s + v, 0),
      userMoves: movesW.reduce((s, v) => s + v, 0),
      weeks: weeks.length,
    },
  };
}

function scorecardHandler(req: Request, res: Response) {
  const refresh = req.query.refresh === '1';
  if (!refresh) {
    const raw = getMeta(CACHE_KEY);
    if (raw) {
      try {
        const cached = JSON.parse(raw) as { ts: number; payload: ScorecardPayload };
        if (cached?.payload && Date.now() - cached.ts < CACHE_TTL_MS) {
          return res.json({ ...cached.payload, cached: true });
        }
      } catch {  }
    }
  }
  const payload = buildScorecard();
  setMeta(CACHE_KEY, JSON.stringify({ ts: Date.now(), payload }));
  res.json({ ...payload, cached: false });
}

router.get('/scorecard', scorecardHandler);
router.get('/', scorecardHandler);

export default router;
