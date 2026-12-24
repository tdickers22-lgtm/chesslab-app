import { db } from '../db/index';
import { DEFAULT_PARAMS, wp } from './session/value';
import { chooseTau, fitThemeOffsets, normalCdf, type ThemeObs } from './themefit';

const TAU_PRIOR = 150;

const TAU_FIT_MIN_WEIGHT = 300;
const TAU_GRID = [50, 75, 100, 150, 200, 300] as const;

const SKILL_HALFLIFE_DAYS = 180;

const COST_HALFLIFE_DAYS = 75;

const DEFAULT_PUZZLE_RD = 80;

const OWN_RD = 350;
const FIT_TTL_MS = 10 * 60_000;

export const NON_SKILL_TAGS: ReadonlySet<string> = new Set([
  'oneMove', 'short', 'long', 'veryLong',
  'master', 'masterVsMaster', 'superGM',
  'crushing', 'advantage', 'equality',
  'opening', 'middlegame', 'endgame',
  'mate',
]);

function skillTags(tags: readonly string[]): string[] {
  return [...new Set(tags.map((t) => t.replace(/^allowed:/, '')))].filter((t) => t && !NON_SKILL_TAGS.has(t));
}

interface ThemeCost { cost: number; count: number }
interface CostTable { byTheme: Map<string, ThemeCost>; total: number }
let costCache: CostTable | null = null;

export function invalidateGameEvidence(): void { costCache = null; }

function gameCost(): CostTable {
  if (costCache) return costCache;
  const now = Date.now();
  const rows = db.prepare(`
    SELECT m.motifs AS motifs, m.eval_before AS eb, m.eval_after AS ea, g.end_time AS et
      FROM rated_mistakes m JOIN games g ON g.id = m.game_id
     WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz')
  `).all() as { motifs: string | null; eb: number | null; ea: number | null; et: number | null }[];
  const byTheme = new Map<string, ThemeCost>();
  let total = 0;
  for (const r of rows) {
    const ageDays = r.et ? Math.max(0, (now - r.et * 1000) / 86_400_000) : 0;
    const drop = Math.max(0, wp(r.eb ?? 0, DEFAULT_PARAMS) - wp(r.ea ?? 0, DEFAULT_PARAMS)) * 2 ** (-ageDays / COST_HALFLIFE_DAYS);
    total += drop;
    let tags: string[] = [];
    try { tags = skillTags(JSON.parse(r.motifs || '[]')); } catch { tags = []; }
    for (const t of tags) {
      const c = byTheme.get(t) ?? { cost: 0, count: 0 };
      c.cost += drop / tags.length;
      c.count += 1;
      byTheme.set(t, c);
    }
  }
  costCache = { byTheme, total };
  return costCache;
}

interface ThemePosterior { mean: number; sd: number; attempts: number }
interface SkillFit { byTheme: Map<string, ThemePosterior>; tau: number; at: number }
let fitCache: SkillFit | null = null;

export function invalidateThemeFit(): void { fitCache = null; }

function ownFirstLooks(): Array<{ themes: string | null; pass: number; ts: number }> {
  return db.prepare("SELECT themes, pass, ts FROM card_reviews WHERE first = 1 AND kind = 'mistake'").all() as Array<{ themes: string | null; pass: number; ts: number }>;
}

function skillFit(): SkillFit {
  if (fitCache && Date.now() - fitCache.at < FIT_TTL_MS) return fitCache;
  const now = Date.now();
  const rows = db.prepare(`
    SELECT a.themes AS themes, a.success AS success, a.puzzle_rating AS pr, a.rating_before AS rb,
           COALESCE(a.rated_ts, a.ts) AS ts, p.rd AS prd
      FROM attempts a LEFT JOIN puzzles p ON p.id = a.puzzle_id
     WHERE a.track IN ('standard', 'tactic') AND a.rating_before IS NOT NULL AND a.puzzle_rating IS NOT NULL
  `).all() as { themes: string | null; success: number; pr: number; rb: number; ts: number; prd: number | null }[];

  const index = new Map<string, number>();
  const names: string[] = [];
  const counts: number[] = [];
  const obs: ThemeObs[] = [];
  let weightSum = 0;
  for (const r of rows) {
    const tags = skillTags((r.themes ?? '').split(' ').filter(Boolean));
    if (!tags.length) continue;
    const ids = tags.map((t) => {
      let i = index.get(t);
      if (i === undefined) { i = names.length; index.set(t, i); names.push(t); counts.push(0); }
      counts[i]++;
      return i;
    });
    const weight = 2 ** (-Math.max(0, now - r.ts) / 86_400_000 / SKILL_HALFLIFE_DAYS);
    weightSum += weight;
    obs.push({ themes: ids, gap: r.rb - r.pr, rd: r.prd ?? DEFAULT_PUZZLE_RD, solved: r.success === 1, weight });
  }

  for (const r of ownFirstLooks()) {
    const tags = skillTags((r.themes ?? '').split(' ').filter(Boolean)).filter((t) => index.has(t));
    if (!tags.length) continue;
    obs.push({ themes: tags.map((t) => index.get(t)!), gap: 0, rd: OWN_RD, solved: r.pass === 1, weight: 0.5 * 2 ** (-Math.max(0, now - r.ts) / 86_400_000 / SKILL_HALFLIFE_DAYS) });
  }

  const tau = weightSum >= TAU_FIT_MIN_WEIGHT ? chooseTau(obs, names.length, TAU_GRID) : TAU_PRIOR;
  const fit = fitThemeOffsets(obs, names.length, tau);
  const byTheme = new Map<string, ThemePosterior>();
  names.forEach((t, i) => byTheme.set(t, { mean: fit.mean[i], sd: fit.sd[i], attempts: counts[i] }));
  fitCache = { byTheme, tau, at: now };
  return fitCache;
}

export function themeOffset(theme: string): ThemePosterior {
  const fit = skillFit();
  return fit.byTheme.get(theme) ?? { mean: 0, sd: fit.tau, attempts: 0 };
}

let baselineCache: { v: number; at: number } | null = null;
export function baselineRating(): number {
  if (baselineCache && Date.now() - baselineCache.at < 5_000) return baselineCache.v;
  const r = db.prepare("SELECT rating, games FROM ratings WHERE track='standard'").get() as any;
  let v: number;
  if (r && r.games >= 15) {
    v = r.rating;
  } else {
    const rapid = db.prepare("SELECT user_rating FROM rated_games WHERE time_class='rapid' ORDER BY end_time DESC LIMIT 1").get() as any;
    v = rapid?.user_rating ?? 1500;
  }
  baselineCache = { v, at: Date.now() };
  return v;
}

export function updateThemesOnAttempt(): void {
  invalidateThemeFit();
}

export interface ThemeWeakness {
  theme: string;
  offset: number;
  sd: number;
  weakness: number;
  pWeaker: number;
  costShare: number;
  mistakes: number;
  attempts: number;
  score: number;
}

export function themeWeaknesses(): ThemeWeakness[] {
  const fit = skillFit();
  const cost = gameCost();
  const themes = new Set<string>([...fit.byTheme.keys(), ...cost.byTheme.keys()]);
  const out: ThemeWeakness[] = [];
  for (const theme of themes) {
    const post = fit.byTheme.get(theme) ?? { mean: 0, sd: fit.tau, attempts: 0 };
    const c = cost.byTheme.get(theme);
    const costShare = cost.total > 0 && c ? c.cost / cost.total : 0;
    const pWeaker = normalCdf(-post.mean / post.sd);
    out.push({
      theme, offset: post.mean, sd: post.sd, weakness: Math.max(0, -post.mean), pWeaker, costShare,
      mistakes: c?.count ?? 0, attempts: post.attempts, score: costShare * pWeaker,
    });
  }
  return out.sort((a, b) => b.score - a.score || a.offset - b.offset);
}

export function sampleTargetTheme(exclude: readonly string[] = [], rand: () => number = Math.random): string | null {
  const pool = themeWeaknesses().filter((w) => w.score > 0 && !exclude.includes(w.theme));
  const total = pool.reduce((s, w) => s + w.score, 0);
  if (!(total > 0)) return null;
  let u = rand() * total;
  for (const w of pool) {
    u -= w.score;
    if (u <= 0) return w.theme;
  }
  return pool[pool.length - 1].theme;
}
