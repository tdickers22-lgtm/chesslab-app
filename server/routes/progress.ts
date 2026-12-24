import { Router } from 'express';
import { db } from '../db/index';
import { themeWeaknesses } from '../model/index';

const router = Router();

const WEEK = `strftime('%G-%V', end_time, 'unixepoch', 'localtime')`;
const WEEK_G = `strftime('%G-%V', g.end_time, 'unixepoch', 'localtime')`;

const CLASSES = `('rapid', 'blitz')`;

interface WeekCount { week: string; games: number }
interface TrendTheme {
  theme: string;
  total: number;
  points: { week: string; mistakeRate: number }[];
  trend: 'improving' | 'worsening' | 'flat' | 'insufficient';
  recent: number;
  older: number;
}

function classifyTrend(rates: number[]): { trend: TrendTheme['trend']; recent: number; older: number } {
  if (rates.length < 4) return { trend: 'insufficient', recent: 0, older: 0 };
  const mid = Math.floor(rates.length / 2);
  const older = rates.slice(0, mid);
  const recent = rates.slice(mid);
  const avg = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const o = avg(older);
  const r = avg(recent);
  let trend: TrendTheme['trend'] = 'flat';

  if (o > 0 && r < o * 0.85) trend = 'improving';
  else if (r > o * 1.15 || (o === 0 && r > 0.05)) trend = 'worsening';
  return { trend, recent: r, older: o };
}

router.get('/', (_req, res) => {

  const analyzedRows = db.prepare(
    `SELECT ${WEEK} AS week, count(*) AS games FROM rated_games WHERE analyzed = 1 AND time_class IN ${CLASSES} GROUP BY week ORDER BY week`
  ).all() as WeekCount[];
  const analyzedByWeek = new Map(analyzedRows.map((r) => [r.week, r.games]));

  const accuracyByWeek = db.prepare(
    `SELECT ${WEEK} AS week, round(avg(accuracy), 1) AS avg, count(*) AS games
       FROM rated_games WHERE accuracy IS NOT NULL AND time_class IN ${CLASSES}
      GROUP BY week ORDER BY week`
  ).all() as { week: string; avg: number; games: number }[];

  const blunderRows = db.prepare(
    `SELECT ${WEEK_G} AS week, count(*) AS n
       FROM rated_mistakes m JOIN games g ON g.id = m.game_id
      WHERE m.severity = 'blunder' AND g.time_class IN ${CLASSES}
      GROUP BY week`
  ).all() as { week: string; n: number }[];
  const blunderByWeek = new Map(blunderRows.map((r) => [r.week, r.n]));
  const blundersPerGame = analyzedRows.map((r) => ({
    week: r.week,
    games: r.games,
    blundersPerGame: r.games ? +((blunderByWeek.get(r.week) ?? 0) / r.games).toFixed(3) : 0,
  }));

  const phaseRows = db.prepare(
    `SELECT ${WEEK_G} AS week, m.phase AS phase, count(*) AS n
       FROM rated_mistakes m JOIN games g ON g.id = m.game_id
      WHERE m.severity IN ('mistake', 'blunder') AND m.phase IS NOT NULL AND g.time_class IN ${CLASSES}
      GROUP BY week, phase`
  ).all() as { week: string; phase: string; n: number }[];
  const PHASES = ['opening', 'middlegame', 'endgame'] as const;
  const phaseTrend = PHASES.map((phase) => {
    const byWeek = new Map(phaseRows.filter((p) => p.phase === phase).map((p) => [p.week, p.n]));
    return {
      phase,
      points: analyzedRows.map((r) => ({
        week: r.week,
        rate: r.games ? +((byWeek.get(r.week) ?? 0) / r.games).toFixed(3) : 0,
      })),
    };
  });

  const motifCounts = new Map(
    (db.prepare(
      `SELECT j.value AS theme, count(*) AS n
         FROM rated_mistakes m JOIN games g ON g.id = m.game_id, json_each(m.motifs) j
        WHERE g.time_class IN ${CLASSES} GROUP BY j.value`
    ).all() as { theme: string; n: number }[]).map((r) => [r.theme, r.n])
  );
  const themeStmt = db.prepare(
    `SELECT ${WEEK_G} AS week, count(*) AS n
       FROM rated_mistakes m JOIN games g ON g.id = m.game_id, json_each(m.motifs) j
      WHERE j.value = ? AND g.time_class IN ${CLASSES}
      GROUP BY week`
  );
  let ranked: { theme: string }[] = [];
  try { ranked = themeWeaknesses(); } catch { ranked = []; }
  const candidates = ranked
    .filter((w) => (motifCounts.get(w.theme) ?? 0) >= 8)
    .slice(0, 6);

  const themeTrajectory: TrendTheme[] = candidates.map((w) => {
    const byWeek = new Map(
      (themeStmt.all(w.theme) as { week: string; n: number }[]).map((r) => [r.week, r.n])
    );
    const points = analyzedRows.map((r) => ({
      week: r.week,
      mistakeRate: r.games ? +((byWeek.get(r.week) ?? 0) / r.games).toFixed(3) : 0,
    }));
    const cls = classifyTrend(points.map((p) => p.mistakeRate));
    return { theme: w.theme, total: motifCounts.get(w.theme) ?? 0, points, ...cls };
  });

  const puzzleRatingByDay = db.prepare(
    `SELECT day, rating FROM (
        SELECT date(COALESCE(rated_ts, ts) / 1000, 'unixepoch', 'localtime') AS day,
               rating_after AS rating,
               row_number() OVER (
                 PARTITION BY date(COALESCE(rated_ts, ts) / 1000, 'unixepoch', 'localtime')
                 ORDER BY COALESCE(rated_ts, ts) DESC, id DESC
               ) AS rn
          FROM attempts
         WHERE track = 'standard' AND rating_after IS NOT NULL
      ) WHERE rn = 1 ORDER BY day`
  ).all() as { day: string; rating: number }[];

  const rated = themeTrajectory.filter((t) => t.trend !== 'insufficient');
  const improving = rated.filter((t) => t.trend === 'improving').length;
  const worsening = rated.filter((t) => t.trend === 'worsening').length;
  let headline: string;
  if (accuracyByWeek.length < 2 || rated.length === 0) {
    headline = 'Not enough analyzed history yet to chart a trend, keep syncing and analyzing games.';
  } else if (improving === rated.length) {
    headline = `Every one of your ${rated.length} tracked weaknesses is shrinking.`;
  } else if (improving > 0) {
    headline = `${improving} of your ${rated.length} tracked weaknesses ${improving === 1 ? 'is' : 'are'} shrinking.`;
  } else if (worsening > 0) {
    headline = `None of your ${rated.length} tracked weaknesses are shrinking yet, time to drill.`;
  } else {
    headline = `Your ${rated.length} tracked weaknesses are holding steady.`;
  }

  let accuracyDelta: number | null = null;
  if (accuracyByWeek.length >= 4) {
    const half = Math.floor(accuracyByWeek.length / 2);
    const avg = (a: { avg: number }[]) => a.reduce((s, x) => s + x.avg, 0) / a.length;
    accuracyDelta = +(avg(accuracyByWeek.slice(half)) - avg(accuracyByWeek.slice(0, half))).toFixed(1);
  }

  res.json({
    headline,
    accuracyDelta,
    improving,
    worsening,
    trackedThemes: rated.length,
    accuracyByWeek,
    blundersPerGame,
    phaseTrend,
    themeTrajectory,
    puzzleRatingByDay,
    analyzedByWeek: analyzedRows,
    totals: {
      analyzedGames: analyzedRows.reduce((s, r) => s + r.games, 0),
      weeks: accuracyByWeek.length,
    },
  });
});

export default router;
