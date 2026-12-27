import { Router } from 'express';
import { db } from '../db/index';
import { themeWeaknesses } from '../model/index';
import { pointsLost } from '../model/points';
import { evidenceInputKey } from './evidence';

const router = Router();

const WEEK = `strftime('%G-%V', end_time, 'unixepoch', 'localtime')`;
const CLASSES = `('rapid', 'blitz')`;
const PHASES = ['opening', 'middlegame', 'endgame'] as const;

const THEMES = 6, THEME_GAMES = 8;

type Trend = 'improving' | 'worsening' | 'flat' | 'insufficient';
const mean = (a: readonly number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);

function trendOf(rates: readonly number[]): { trend: Trend; recent: number; older: number } {
  if (rates.length < 4) return { trend: 'insufficient', recent: 0, older: 0 };
  const mid = Math.floor(rates.length / 2), older = mean(rates.slice(0, mid)), recent = mean(rates.slice(mid));
  const trend = older > 0 && recent < older * 0.85 ? 'improving' : recent > older * 1.15 || (older === 0 && recent > 0.05) ? 'worsening' : 'flat';
  return { trend, recent, older };
}

function headline(better: number, worse: number, all: number, weeks: number): string {
  if (weeks < 2 || !all) return 'Too few analysed games so far to say if something gets better.';
  const what = `the ${all} kinds of mistake that cost you most`;
  if (better === all) return `All of ${what} come up less often than before.`;
  if (better) return `${better} of ${what} ${better === 1 ? 'comes' : 'come'} up less often than before.`;
  return worse ? `None of ${what} comes up less often than before.` : `Nothing has changed much in ${what}.`;
}

function report() {
  const games = db.prepare(`SELECT ${WEEK} week, COUNT(*) games FROM rated_games WHERE analyzed = 1 AND time_class IN ${CLASSES} GROUP BY week ORDER BY week`).all() as Array<{ week: string; games: number }>;
  const accuracyByWeek = db.prepare(`SELECT ${WEEK} week, ROUND(AVG(accuracy), 1) avg, COUNT(*) games FROM rated_games WHERE accuracy IS NOT NULL AND time_class IN ${CLASSES} GROUP BY week ORDER BY week`)
    .all() as Array<{ week: string; avg: number; games: number }>;

  const weekOf = new Map((db.prepare(`SELECT id, ${WEEK} week FROM rated_games WHERE time_class IN ${CLASSES}`).all() as Array<{ id: string; week: string }>).map((g) => [g.id, g.week]));
  const blunders = new Map<string, number>(), serious = new Map<string, number>(), tagged = new Map<string, Map<string, Set<string>>>();
  const add = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  for (const m of db.prepare('SELECT game_id id, severity, phase, motifs FROM rated_mistakes').iterate() as Iterable<{ id: string; severity: string; phase: string | null; motifs: string | null }>) {
    const week = weekOf.get(m.id);
    if (week === undefined) continue;
    if (m.severity === 'blunder') add(blunders, week);
    if (m.phase && (m.severity === 'blunder' || m.severity === 'mistake')) add(serious, `${m.phase} ${week}`);
    if (!m.motifs || m.motifs === '[]') continue;

    for (const t of new Set((JSON.parse(m.motifs) as string[]).map((x) => x.replace(/^allowed:/, '')))) {
      let weeks = tagged.get(t);
      if (!weeks) tagged.set(t, weeks = new Map());
      let ids = weeks.get(week);
      if (!ids) weeks.set(week, ids = new Set());
      ids.add(m.id);
    }
  }
  const rate = (n: number | undefined, of: number) => (of ? +((n ?? 0) / of).toFixed(3) : 0);
  const count = (theme: string) => [...(tagged.get(theme)?.values() ?? [])].reduce((n, ids) => n + ids.size, 0);

  let ranked: string[] = [];
  try { ranked = themeWeaknesses().map((w) => w.theme); } catch {  }
  const themeTrajectory = ranked.filter((t) => count(t) >= THEME_GAMES).slice(0, THEMES).map((theme) => {
    const points = games.map((g) => ({ week: g.week, mistakeRate: rate(tagged.get(theme)!.get(g.week)?.size, g.games) }));
    return { theme, total: count(theme), points, ...trendOf(points.map((p) => p.mistakeRate)) };
  });
  const known = themeTrajectory.filter((t) => t.trend !== 'insufficient'), of = (t: Trend) => known.filter((x) => x.trend === t).length;
  return {
    headline: headline(of('improving'), of('worsening'), known.length, accuracyByWeek.length),
    accuracyByWeek,
    blundersPerGame: games.map((g) => ({ week: g.week, games: g.games, blundersPerGame: rate(blunders.get(g.week), g.games) })),
    phaseTrend: PHASES.map((phase) => ({ phase, points: games.map((g) => ({ week: g.week, rate: rate(serious.get(`${phase} ${g.week}`), g.games) })) })),
    themeTrajectory,
    totals: { analyzedGames: games.reduce((s, r) => s + r.games, 0), weeks: accuracyByWeek.length },
  };
}

let kept: { key: string; value: ReturnType<typeof report> } | null = null;
router.get('/', (_req, res) => {
  const key = `${evidenceInputKey()}|${(db.prepare('SELECT MAX(id) id FROM attempts').get() as { id: number | null }).id}`;
  if (kept?.key !== key) kept = { key, value: report() };
  res.json(kept.value);
});

router.get('/points', (_req, res) => {
  try { res.json(pointsLost()); } catch (e) { res.status(500).json({ error: (e as Error).message }); }
});

export default router;
