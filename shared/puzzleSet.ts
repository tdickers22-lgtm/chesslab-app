import { themeName } from './puzzleThemes';

export type PuzzlePool = 'new' | 'failed' | 'all';
export interface PuzzleSet {

  themes: string[];

  openings: string[];

  min?: number;
  max?: number;

  offset?: number;
  color?: 'white' | 'black';

  moves: number[];
  phase?: 'opening' | 'middlegame' | 'endgame';

  men: number[];

  popularity?: 90 | 95;
  pool?: PuzzlePool;
}

export const NO_SET: PuzzleSet = Object.freeze({ themes: [], openings: [], moves: [], men: [] }) as unknown as PuzzleSet;
export const DEFAULT_POPULARITY = 80;
export const POPULARITIES = [80, 90, 95] as const;
export const MEN: ReadonlyArray<{ id: number; from: number; to: number; label: string }> = [
  { id: 1, from: 2, to: 7, label: 'Up to 7' },
  { id: 2, from: 8, to: 15, label: '8 to 15' },
  { id: 3, from: 16, to: 23, label: '16 to 23' },
  { id: 4, from: 24, to: 32, label: '24 or more' },
];
export const MOVE_COUNTS: ReadonlyArray<{ id: number; label: string }> = [
  { id: 1, label: '1 move' }, { id: 2, label: '2 moves' }, { id: 3, label: '3 moves' }, { id: 4, label: '4 or more' },
];
export const RATING_MIN = 400, RATING_MAX = 3300;
const PHASES = ['opening', 'middlegame', 'endgame'] as const;
const ID = /^[A-Za-z0-9]+$/, OPENING = /^[A-Za-z0-9_'.,()-]+$/;

const list = (v: string | null, ok: RegExp): string[] => [...new Set((v ?? '').split(',').map((s) => s.trim()).filter((s) => ok.test(s)))].slice(0, 60);
const count = (v: string | null, ids: readonly number[]): number[] => [...new Set((v ?? '').split(',').map(Number))].filter((n) => ids.includes(n)).sort();
const num = (v: string | null, lo: number, hi: number): number | undefined => {
  if (v === null || v.trim() === '' || !Number.isFinite(Number(v))) return undefined;
  return Math.max(lo, Math.min(hi, Math.round(Number(v))));
};
type Query = { get(name: string): string | null };

export function parseSet(q: Query): PuzzleSet {
  const themes = (q.get('theme') ?? '').split(',').map((s) => s.split('~').map((t) => t.trim()).filter((t) => ID.test(t)).join('~')).filter(Boolean);
  const out: PuzzleSet = {
    themes: [...new Set(themes)].slice(0, 80), openings: list(q.get('opening'), OPENING),
    moves: count(q.get('moves'), [1, 2, 3, 4]), men: count(q.get('men'), [1, 2, 3, 4]),
  };
  const min = num(q.get('min'), RATING_MIN, RATING_MAX), max = num(q.get('max'), RATING_MIN, RATING_MAX), offset = num(q.get('offset'), -800, 800);
  if (min !== undefined || max !== undefined) {
    out.min = Math.min(min ?? RATING_MIN, max ?? RATING_MAX);
    out.max = Math.max(min ?? RATING_MIN, max ?? RATING_MAX);
  } else if (offset !== undefined) out.offset = offset;
  const color = q.get('color'), phase = q.get('phase'), pool = q.get('pool'), pop = num(q.get('pop'), 0, 100);
  if (color === 'white' || color === 'black') out.color = color;
  if (PHASES.some((p) => p === phase)) out.phase = phase as PuzzleSet['phase'];
  if (pool === 'new' || pool === 'failed' || pool === 'all') out.pool = pool;
  if (pop !== undefined && pop > DEFAULT_POPULARITY) out.popularity = pop >= 95 ? 95 : 90;
  return out;
}

export function setQuery(s: PuzzleSet): string {
  const q: string[] = [];
  const add = (k: string, v: string | number | undefined) => { if (v !== undefined && v !== '') q.push(`${k}=${encodeURIComponent(String(v)).replace(/%2C/g, ',')}`); };
  add('theme', s.themes.join(','));
  add('opening', s.openings.join(','));
  add('min', s.min); add('max', s.max); add('offset', s.offset);
  add('color', s.color); add('moves', s.moves.join(',')); add('phase', s.phase); add('men', s.men.join(','));
  add('pop', s.popularity); add('pool', s.pool);
  return q.join('&');
}

export const wantsAll = (s: PuzzleSet): boolean => s.themes.length === 1 && s.themes[0].includes('~');
export const themeTags = (s: PuzzleSet): string[] => [...new Set(s.themes.flatMap((t) => t.split('~')))];
export function withThemes(s: PuzzleSet, tags: readonly string[], all: boolean): PuzzleSet {
  return { ...s, themes: tags.length > 1 && all ? [tags.join('~')] : [...tags] };
}

export const oneTheme = (s: PuzzleSet): boolean => s.themes.length === 1;

export const isMix = (s: PuzzleSet): boolean =>
  !s.themes.length && !s.openings.length && !s.moves.length && !s.men.length && !s.color && !s.phase && !s.popularity && s.min === undefined && (s.pool ?? 'new') === 'new';

export const openingName = (tag: string): string => tag.replace(/_/g, ' ');
const offsetName = (n: number): string => (n === 0 ? 'Your level' : `${n > 0 ? '+' : '-'}${Math.abs(n)}`);

export interface SetChip { key: string; label: string; without: PuzzleSet }

export function setChips(s: PuzzleSet): SetChip[] {
  const out: SetChip[] = [];
  const all = wantsAll(s), tags = themeTags(s);
  if (s.themes.some((t) => t.includes('~')) && !all) {
    for (const t of s.themes) out.push({ key: `t-${t}`, label: t.split('~').map(themeName).join(' + '), without: { ...s, themes: s.themes.filter((x) => x !== t) } });
  } else for (const t of tags) out.push({ key: `t-${t}`, label: themeName(t), without: withThemes(s, tags.filter((x) => x !== t), all) });
  for (const o of s.openings) out.push({ key: `o-${o}`, label: openingName(o), without: { ...s, openings: s.openings.filter((x) => x !== o) } });
  if (s.min !== undefined) out.push({ key: 'range', label: `${s.min} to ${s.max}`, without: { ...s, min: undefined, max: undefined } });
  if (s.offset) out.push({ key: 'offset', label: `Level ${offsetName(s.offset)}`, without: { ...s, offset: undefined } });
  if (s.color) out.push({ key: 'color', label: s.color === 'white' ? 'You play White' : 'You play Black', without: { ...s, color: undefined } });
  for (const m of s.moves) out.push({ key: `m-${m}`, label: MOVE_COUNTS[m - 1].label, without: { ...s, moves: s.moves.filter((x) => x !== m) } });
  if (s.phase) out.push({ key: 'phase', label: themeName(s.phase), without: { ...s, phase: undefined } });
  for (const m of s.men) out.push({ key: `p-${m}`, label: `${MEN[m - 1].label.replace(/^Up/, 'up')} pieces`.replace(/^u/, 'U'), without: { ...s, men: s.men.filter((x) => x !== m) } });
  if (s.popularity) out.push({ key: 'pop', label: `Liked by ${s.popularity}%`, without: { ...s, popularity: undefined } });
  if (s.pool === 'failed') out.push({ key: 'pool', label: 'Failed before', without: { ...s, pool: undefined } });
  if (s.pool === 'all') out.push({ key: 'pool', label: 'New and old', without: { ...s, pool: undefined } });
  return out;
}

export const setName = (s: PuzzleSet): string => setChips(s).slice(0, 3).map((c) => c.label).join(', ') || 'Mixed puzzles';
