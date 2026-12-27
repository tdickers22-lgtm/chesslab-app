import { api } from './api';

const TTL_MS = 60_000;
const cache = new Map<string, { at: number; p: Promise<unknown> }>();

export function cachedGet<T>(path: string, now = Date.now()): Promise<T> {
  const hit = cache.get(path);
  if (hit && now - hit.at < TTL_MS) return hit.p as Promise<T>;
  const p = api<T>(path);
  cache.set(path, { at: now, p });
  p.catch(() => { if (cache.get(path)?.p === p) cache.delete(path); });
  return p;
}

export function clearProgressCache(): void { cache.clear(); }

export interface ProgressReport {
  headline: string;
  accuracyByWeek: Array<{ week: string; avg: number; games: number }>;
  blundersPerGame: Array<{ week: string; games: number; blundersPerGame: number }>;
  phaseTrend: Array<{ phase: Phase; points: Array<{ week: string; rate: number }> }>;
  themeTrajectory: ThemeTrajectory[];
  totals: { analyzedGames: number; weeks: number };
}
export type Phase = 'opening' | 'middlegame' | 'endgame';
export interface ThemeTrajectory {
  theme: string;
  total: number;
  points: Array<{ week: string; mistakeRate: number }>;
  trend: 'improving' | 'worsening' | 'flat' | 'insufficient';
  recent: number;
  older: number;
}

export interface ModelReport {
  ratings: Record<string, { rating: number; rd: number; vol: number; games: number }>;
  blindTax: { wP: number; wD: number; fitAttempts: number };
  blindCaps: { maxPieces: number; maxPlies: number };
  weaknesses: Array<{ theme: string; offset: number; sd: number; pWeaker: number; costShare: number; mistakes: number; attempts: number; score: number }>;
  phases: Array<{ phase: Phase; severity: 'inaccuracy' | 'mistake' | 'blunder'; n: number; wpLost: number }>;
  openings: Array<{ color: 'white' | 'black'; opening_name: string; n: number; w: number; d: number; l: number; avg_acc: number | null }>;
  overall: { games: number; analyzed: number };
  coach: { n: number; w: number | null; d: number | null; l: number | null };
  srsDue: number;
  srsDose: number;
  lastSync: string | null;
}

export interface DayActivity { standard: number; blind: number; standardSolved: number; blindSolved: number; rush: number; rushSolved: number; coach: number; total: number }

export type ThinkClass = 'snap' | 'normal' | 'long';
export interface RateStat { moves: number; blunders: number; rate: number | null }
export interface ClassStat extends RateStat { cls: ThinkClass; share: number | null }
export interface BucketStat extends RateStat { label: string }
export interface ClockSummary {
  scanned: number; withClocks: number; analyzed: number;
  snapMaxS: number; longMinS: number; galleryMinClockS: number;
  byClass: ClassStat[];
  histogram: BucketStat[];
  totalBlunders: number;
  timeTrouble: { in: RateStat; out: RateStat };
  byTimeClass: Array<{ timeClass: string; games: number; flagged: number; flagRate: number | null; avgRemain20: number | null; avgRemain30: number | null; n20: number; n30: number }>;
  snapBlunders: SnapBlunder[];
}
export interface SnapBlunder {
  gameId: string; url: string | null; ply: number; moveNo: number;
  fen: string; movePlayed: string; moveSan: string | null; bestMove: string | null; bestSan: string | null;
  winBefore: number; winAfter: number; mate: 'allowed' | 'missed' | null;
  think: number; clockBefore: number;
  color: 'white' | 'black'; timeClass: string; opponent: string | null; playedOn: string | null;
}

export function changeIn(points: ReadonlyArray<{ ts: number; rating: number }>, days?: number, now = Date.now()): number | null {
  if (points.length < 2) return null;
  const from = days ? now - days * 86_400_000 : -Infinity, first = points.findIndex((p) => p.ts >= from), last = points[points.length - 1];
  return first < 0 ? null : last.rating - points[Math.max(0, first - 1)].rating;
}

export function plain(text: string | null | undefined): string {
  if (!text) return '';
  return text
    .replace(/(\d)\s*\u2013\s*(\d)/g, '$1 to $2')
    .replace(/\s*[\u2013\u2014]\s*/g, ', ');
}

const THEME_NAME: Record<string, string> = {
  fork: 'forks', pin: 'pins', skewer: 'skewers', hangingPiece: 'hanging pieces',
  discoveredAttack: 'discovered attacks', trappedPiece: 'trapped pieces', sacrifice: 'sacrifices',
  mateIn1: 'mate in 1', mateIn2: 'mate in 2', mateIn3: 'mate in 3', backRankMate: 'back rank mates',
  promotion: 'promotion tactics', deflection: 'deflections', attraction: 'attraction',
  defensiveMove: 'defensive moves', quietMove: 'quiet moves',
  rookEndgame: 'rook endgames', pawnEndgame: 'pawn endgames', queenEndgame: 'queen endgames',
  queenRookEndgame: 'queen and rook endgames', bishopEndgame: 'bishop endgames', knightEndgame: 'knight endgames',
  endgame: 'endgames', advantage: 'converting advantages', crushing: 'finishing won games',
  exposedKing: 'exposed kings', kingsideAttack: 'kingside attacks', mate: 'mating attacks',
};

export function themeName(raw: string, title = false): string {
  const t = raw.replace(/^allowed:/, '');
  const s = THEME_NAME[t] ?? t.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase();
  return title ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

export const trainTheme = (raw: string) => raw.replace(/^allowed:/, '');

export function bucketDate(b: string): Date {
  const p = b.split('-').map(Number);
  if (p.length === 3) return new Date(p[0], p[1] - 1, p[2]);
  const [y, w] = p;
  const jan4 = new Date(y, 0, 4);
  const week1Monday = jan4.getTime() - ((jan4.getDay() + 6) % 7) * 86_400_000;
  return new Date(week1Monday + (w - 1) * 7 * 86_400_000);
}

export interface WeekRate { week: string; value: number; games: number }

export function smooth(weeks: readonly WeekRate[], most = 52): WeekRate[] {
  if (weeks.length <= most) return [...weeks];
  const by = new Map<string, WeekRate & { sum: number }>();
  for (const w of weeks) {
    const d = bucketDate(w.week), key = `${d.getFullYear()}-${d.getMonth()}`, m = by.get(key) ?? { week: w.week, value: 0, games: 0, sum: 0 };
    m.sum += w.value * w.games; m.games += w.games; m.value = m.games ? m.sum / m.games : 0;
    by.set(key, m);
  }
  return [...by.values()].map(({ sum: _, ...m }) => m);
}

export function monthTicks(buckets: string[], most = 8): Array<{ i: number; label: string }> {
  const all = everyMonth(buckets);
  for (const step of [1, 3, 6]) { const some = all.filter((t) => t.month % step === 0); if (some.length <= most) return some; }
  return all.filter((t) => t.month === 0);
}
function everyMonth(buckets: string[]): Array<{ i: number; label: string; month: number }> {
  const out: Array<{ i: number; label: string; month: number }> = [];
  let prev = '';
  buckets.forEach((b, i) => {
    const d = bucketDate(b);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key === prev) return;
    const month = d.toLocaleString('en', { month: 'short' });
    out.push({ i, month: d.getMonth(), label: d.getMonth() === 0 ? `${month} '${String(d.getFullYear()).slice(2)}` : month });
    prev = key;
  });
  return out;
}

export function fmtClock(s: number | null): string {
  if (s === null) return 'n/a';
  const total = Math.round(s);
  if (total < 60) return `${total} s`;
  const h = Math.floor(total / 3600), m = Math.floor((total % 3600) / 60), sec = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export const fmtPct = (n: number | null) => (n === null ? 'n/a' : `${n}%`);

export function sumRates(a: RateStat, b: RateStat): RateStat {
  const moves = a.moves + b.moves, blunders = a.blunders + b.blunders;
  return { moves, blunders, rate: moves > 0 ? Math.round((blunders / moves) * 1000) / 10 : null };
}

export function rateRatio(a: RateStat, b: RateStat): number | null {
  if (a.moves === 0 || b.moves === 0 || b.blunders === 0) return null;
  return Math.round(((a.blunders / a.moves) / (b.blunders / b.moves)) * 10) / 10;
}

export function rateZ(a: RateStat, b: RateStat): number | null {
  if (a.moves === 0 || b.moves === 0) return null;
  const pool = (a.blunders + b.blunders) / (a.moves + b.moves);
  const se = Math.sqrt(pool * (1 - pool) * (1 / a.moves + 1 / b.moves));
  return se > 0 ? (a.blunders / a.moves - b.blunders / b.moves) / se : null;
}

export function pointsPerGame(L: number): string {
  if (!Number.isFinite(L) || L <= 0) return 'nothing measurable';
  const every = Math.round(1 / L);
  const per = L >= 0.1 ? L.toFixed(2) : L.toFixed(3);
  return `${per} points a game${every >= 2 ? `, about 1 point every ${every} games` : ''}`;
}
