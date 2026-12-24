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
  accuracyDelta: number | null;
  improving: number;
  worsening: number;
  trackedThemes: number;
  accuracyByWeek: Array<{ week: string; avg: number; games: number }>;
  blundersPerGame: Array<{ week: string; games: number; blundersPerGame: number }>;
  phaseTrend: Array<{ phase: Phase; points: Array<{ week: string; rate: number }> }>;
  themeTrajectory: ThemeTrajectory[];
  puzzleRatingByDay: Array<{ day: string; rating: number }>;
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

export type Verdict = 'improving' | 'flat' | 'worsening' | 'insufficient';
export interface TrendSeries { points: Array<{ week: string; value: number }>; current: number | null; delta: number | null }
export interface TransferScorecard {
  generatedAt: number;
  weeks: string[];
  headline: string;
  note: string;
  overall: { rapid: TrendSeries; puzzle: TrendSeries; blunders: TrendSeries };
  themes: Array<{
    theme: string; attempts: number; occurrences: number; dose: number[]; rate: (number | null)[];
    verdict: Verdict; reason: string; r: number | null; pairs: number; effectPer10: number | null;
    olderRate: number | null; recentRate: number | null;
  }>;
  unmeasured: Array<{ theme: string; attempts: number }>;
  totals: { attempts: number; analyzedGames: number; userMoves: number; weeks: number };
}

export interface ValueLeak {
  leak: string; L: number; se: number; x: number;
  state?: string; phase?: string;
  sigmaLead?: number | null; gamesUntilVerdict?: number | null; measuredGames?: number;
}

export interface IprBand { rating: number; lo: number; hi: number; n?: number }

export type IprPayload =
  | { available: false; reason?: string }
  | {
    available?: true;
    rating: number; lo: number; hi: number; n: number;
    window?: number | string | { games?: number; timeClass?: string };
    scale?: string;
    phases?: Array<IprBand & { phase: string }> | Record<string, IprBand | null>;
    timePressure?: IprBand | null;
    series?: Array<IprBand & { t?: number | string; ts?: number; date?: string; end?: number | string }>;
  };

export interface IprRow { label: string; text: string }
export interface IprView {
  headline: string;
  rows: IprRow[];

  note: string | null;
}

const r0 = (n: number) => Math.round(n);
const isBand = (b: unknown): b is IprBand =>
  !!b && typeof b === 'object' && [(b as IprBand).rating, (b as IprBand).lo, (b as IprBand).hi].every((v) => typeof v === 'number' && Number.isFinite(v));
const bandText = (b: IprBand) => `${r0(b.rating)} (90% band ${r0(b.lo)} to ${r0(b.hi)})${typeof b.n === 'number' ? `, ${b.n} ${b.n === 1 ? 'move' : 'moves'}` : ''}`;

function windowText(w: unknown): string {
  if (typeof w === 'string' && w.trim()) return w.trim();
  if (typeof w === 'number' && w > 0) return `last ${w} rapid games`;
  if (w && typeof w === 'object') {
    const o = w as { games?: number; timeClass?: string };
    if (typeof o.games === 'number') return `last ${o.games} ${o.timeClass ?? 'rapid'} games`;
  }
  return 'last 50 rapid games';
}

function scaleText(s: unknown): string {
  const t = typeof s === 'string' && s.trim() ? s.trim() : 'chess.com rapid';
  return /scale$/i.test(t) ? t : `${t} scale`;
}

const PHASE_LABEL: Record<string, string> = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' };

function seriesWhen(p: { t?: number | string; ts?: number; date?: string; end?: number | string }): string | null {
  const raw = p.date ?? p.end ?? p.t ?? p.ts;
  if (raw === undefined || raw === null) return null;
  const day = typeof raw === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw) : null;
  const ms = day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])).getTime()
    : typeof raw === 'number' ? (raw < 1e12 ? raw * 1000 : raw) : Date.parse(raw);
  if (!Number.isFinite(ms)) return typeof raw === 'string' ? raw : null;
  return new Date(ms).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function iprView(raw: unknown): IprView | null {
  if (!raw || typeof raw !== 'object') return null;
  const p = raw as Record<string, unknown>;
  if (p.available === false || !isBand(p)) return null;
  const n = typeof p.n === 'number' ? p.n : null;
  const headline = `Move quality, ${windowText(p.window)}: ${r0(p.rating as number)} (90% band ${r0(p.lo as number)} to ${r0(p.hi as number)}), ${scaleText(p.scale)}${n !== null ? `, ${n} ${n === 1 ? 'game' : 'games'}` : ''}${typeof p.asOf==='string'?`, games through ${p.asOf.slice(0,10)}`:''}`;

  const rows: IprRow[] = [];
  const phases = p.phases;
  const phaseList: Array<[string, unknown]> = Array.isArray(phases)
    ? phases.map((x) => [String((x as { phase?: string }).phase ?? ''), x])
    : phases && typeof phases === 'object' ? Object.entries(phases as Record<string, unknown>) : [];
  for (const key of ['opening', 'middlegame', 'endgame']) {
    const hit = phaseList.find(([k]) => k === key);
    if (hit && isBand(hit[1])) rows.push({ label: PHASE_LABEL[key], text: bandText(hit[1]) });
  }
  if (isBand(p.timePressure)) rows.push({ label: 'Under 60 s on the clock', text: bandText(p.timePressure) });

  let note: string | null = null;
  const series = Array.isArray(p.series) ? (p.series as unknown[]).filter(isBand) as Array<IprBand & Record<string, unknown>> : [];
  if (series.length >= 2) {
    const first = series[0];
    const last = series[series.length - 1];
    const up = last.lo > first.hi;
    const down = last.hi < first.lo;
    if (up || down) {
      const when = seriesWhen(first as Parameters<typeof seriesWhen>[0]);
      const by = r0(Math.abs(last.rating - first.rating));
      note = `${up ? 'Up' : 'Down'} ${by} since ${when ?? 'the first window'}, the estimated bands do not overlap.`;
    }
  }
  return { headline, rows, note };
}

export function iprMounted(features: unknown): boolean {
  const list = (features as { features?: Array<{ name?: string; file?: string; mounted?: boolean; error?: string | null }> })?.features;
  if (!Array.isArray(list)) return false;
  return list.some((f) => (f.name === 'ipr' || f.file === 'ipr.feature.ts') && f.mounted !== false && !f.error);
}

export async function fetchIpr(): Promise<IprView | null> {
  const features = await cachedGet<unknown>('/features').catch(() => null);
  if (!iprMounted(features)) return null;
  const raw = await cachedGet<unknown>('/ipr').catch(() => null);
  return iprView(raw);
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

export function monthTicks(buckets: string[]): Array<{ i: number; label: string }> {
  const out: Array<{ i: number; label: string }> = [];
  let prev = '';
  buckets.forEach((b, i) => {
    const d = bucketDate(b);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    if (key === prev) return;
    const month = d.toLocaleString('en', { month: 'short' });
    out.push({ i, label: d.getMonth() === 0 ? `${month} '${String(d.getFullYear()).slice(2)}` : month });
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
