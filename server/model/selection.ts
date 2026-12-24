import { db } from '../db/index';
import type { Glicko, Puzzle } from '../../shared/types';
import { sampleTargetTheme, themeOffset } from './bayes';
import { offsetForTarget } from './themefit';
import { getBlindTax, effectiveRating, blindCaps, PIECE_BASE, DEPTH_BASE } from './blindtax';
import { getRating } from './ratings';
import { MIN_PLAYS, NOT_IN_POCKET, NOT_SEEN, puzzleIndex, setWhere } from './puzzleIndex';
import { isMix, NO_SET, RATING_MAX, RATING_MIN, type PuzzleSet } from '../../shared/puzzleSet';
import { levelOfSet, SURE_RD } from '../../shared/ratings';

export { NOT_IN_POCKET };

function rowToPuzzle(row: any): Puzzle {
  return {
    id: row.id, fen: row.fen, moves: row.moves.split(' '), rating: row.rating, rd: row.rd ?? undefined,
    themes: (row.themes || '').split(' ').filter(Boolean), pieceCount: row.piece_count, gameUrl: row.game_url,
  };
}

const SCAN_BUDGET = 4000;

export const DEFAULT_TARGET_P = 0.70;

const TYPICAL_PUZZLE_RD = 80;

interface WindowQuery {
  lo: number;
  hi: number;
  indexWhere?: string;
  indexParams?: any[];
  filterWhere: string;
  filterParams?: any[];
  take?: number;
}

function sampleWindow(q: WindowQuery): any | undefined {
  const take = q.take ?? 50;
  const prefix = q.indexWhere ? `${q.indexWhere} AND ` : '';
  const probe = (from: number, to: number, dir: 'ASC' | 'DESC'): any[] =>
    db.prepare(`
      SELECT * FROM (
        SELECT * FROM puzzles WHERE ${prefix}rating BETWEEN ? AND ? ORDER BY rating ${dir} LIMIT ${SCAN_BUDGET}
      ) WHERE ${q.filterWhere} LIMIT ${take}
    `).all(...(q.indexParams ?? []), from, to, ...(q.filterParams ?? []));
  const pivot = q.lo + Math.random() * Math.max(0, q.hi - q.lo);
  const segments: [number, number, 'ASC' | 'DESC'][] = Math.random() < 0.5
    ? [[pivot, q.hi, 'ASC'], [q.lo, pivot, 'DESC']]
    : [[q.lo, pivot, 'DESC'], [pivot, q.hi, 'ASC']];
  for (const [from, to, dir] of segments) {
    const rows = probe(from, to, dir);
    if (rows.length) return rows[Math.floor(Math.random() * rows.length)];
  }
  return undefined;
}

export interface StandardPick { puzzle: Puzzle; targetTheme: string | null; probe: boolean }

function findIn(s: PuzzleSet, lo: number, hi: number, exclude: readonly string[]): any | undefined {
  const ix = puzzleIndex();
  if (ix) return ix.pick(s, lo, hi, 1, new Set(exclude))[0];
  const { where, params } = setWhere(s);
  const not = exclude.length ? ` AND id NOT IN (${exclude.map(() => '?').join(',')})` : '';
  if (s.pool === 'failed') {
    const rows = db.prepare(`SELECT * FROM puzzles WHERE ${where}${not} AND +rating BETWEEN ? AND ? LIMIT 200`).all(...params, ...exclude, lo, hi);
    return rows[Math.floor(Math.random() * rows.length)];
  }
  return sampleWindow({ lo, hi, filterWhere: where + not, filterParams: [...params, ...exclude] });
}

interface StandardCtx {
  r: Glicko;
  set?: PuzzleSet;

  offset?: number;
  excludeIds?: readonly string[];
}

function levelFor(r: Glicko, theme: string | null, P: number, offset: number): { target: number; spread: number } {
  const spread = Math.max(60, Math.min(150, r.rd));
  const post = theme ? themeOffset(theme) : null;

  const sd = Math.sqrt(Math.min(SURE_RD, r.rd) ** 2 + (post?.sd ?? 0) ** 2 + TYPICAL_PUZZLE_RD ** 2 + Math.min(SURE_RD, spread) ** 2 / 3);
  return { target: r.rating + (post?.mean ?? 0) - offsetForTarget(P, sd) + offset, spread };
}

const SET_ENOUGH = 30;
const SET_WINDOWS = [150, 400, 900, 2_500];

export function setLevel(s: PuzzleSet, offset: number, r: Glicko = getRating(levelOfSet(s))): { min: number; max: number } {
  if (s.min !== undefined && s.max !== undefined) return { min: s.min, max: s.max };
  if (s.pool === 'failed') return { min: 0, max: 4_000 };
  const { target } = levelFor(r, null, DEFAULT_TARGET_P, s.offset ?? offset);
  const around = (w: number) => ({ min: Math.max(RATING_MIN, Math.round(target - w)), max: Math.min(RATING_MAX, Math.round(target + w)) });
  const ix = puzzleIndex();
  if (!ix || isMix(s)) return around(SET_WINDOWS[0]);
  return SET_WINDOWS.map(around).find((r) => ix.count(s, r.min, r.max) >= SET_ENOUGH) ?? { min: 0, max: 4_000 };
}

function pickStandardWith(ctx: StandardCtx): StandardPick {
  const { r } = ctx, set = ctx.set ?? NO_SET, exclude = ctx.excludeIds ?? [];

  const mix = isMix(set.pool === 'all' ? { ...set, pool: undefined } : set);

  const theme = set.themes.length ? set.themes[Math.floor(Math.random() * set.themes.length)]
    : mix && Math.random() < 0.65 ? sampleTargetTheme() : null;
  const at = (lo: number, hi: number, t: string | null = theme) => findIn({ ...set, themes: t ? [t] : [] }, lo, hi, exclude);

  const range = !mix && puzzleIndex() ? setLevel(set, ctx.offset ?? 0, r) : { min: set.min ?? 0, max: set.max ?? 4_000 };
  let row: any, probe = false;
  if (set.min !== undefined && set.max !== undefined) row = at(set.min, set.max);
  else if (set.pool === 'failed') row = at(0, 4_000);
  else {

    probe = mix && !set.offset && !ctx.offset && Math.random() < 1 / 6;
    const { target: middle, spread } = levelFor(r, mix ? theme : null, probe ? 0.5 : DEFAULT_TARGET_P, set.offset ?? ctx.offset ?? 0);
    const target = middle + (Math.random() * 2 - 1) * spread;
    const near = (w: number, t: string | null = theme) => at(target - w, target + w, t);
    if (mix) row = near(40) ?? near(150) ?? near(400) ?? near(40, null) ?? near(250, null) ?? near(2_500, null);
    else if (puzzleIndex()) {

      const within = (w: number) => at(Math.max(range.min, target - w), Math.min(range.max, target + w));
      row = within(40) ?? within(150) ?? at(range.min, range.max);
    } else row = near(40) ?? near(150) ?? near(400) ?? near(900) ?? near(2_500);
  }

  if (!row && set.themes.length > 1) row = findIn(set, range.min, range.max, exclude);
  if (!row) throw new NoPuzzle(mix ? 'No puzzle found. Are the puzzles imported?'

    : puzzleIndex() ? 'No puzzle left that fits this set.' : 'None found at a quick look. The full list is still being made: try again in a few minutes.');
  return { puzzle: rowToPuzzle(row), targetTheme: theme?.split('~')[0] ?? null, probe };
}

export class NoPuzzle extends Error {}

export const MODE_THEMES = {
  calc: ['long', 'veryLong', 'quietMove'],
  chances: ['advantage', 'crushing'],
  defend: ['equality'],
} as const;
export type ModeTrack = keyof typeof MODE_THEMES;
export function pickModePuzzle(track: ModeTrack, offset = 0): StandardPick {
  return pickStandardWith({ r: getRating(track), set: { ...NO_SET, themes: [...MODE_THEMES[track]] }, offset });
}

export function pickStandardPuzzle(set: PuzzleSet = NO_SET, offset = 0): StandardPick {
  return pickStandardWith({ r: getRating(levelOfSet(set)), set, offset });
}

export const pickTacticPuzzle = (): StandardPick => pickStandardWith({ r: getRating('tactic') });

export async function pickStandardBatch(n: number, opts: { excludeIds?: readonly string[]; chunk?: number } = {}): Promise<StandardPick[]> {
  const r = getRating('standard');
  const chunk = Math.max(1, opts.chunk ?? 4);
  const exclude: string[] = [...(opts.excludeIds ?? [])];
  const out: StandardPick[] = [];
  let misses = 0;
  while (out.length < n && misses < 3) {
    let pick: StandardPick;
    try {
      pick = pickStandardWith({ r, excludeIds: exclude });
    } catch {
      misses++;
      continue;
    }
    exclude.push(pick.puzzle.id);
    out.push(pick);
    if (out.length % chunk === 0) await new Promise<void>((res) => setImmediate(res));
  }
  return out;
}

export const RUSH_CLIMB = { near: { from: -250, step: 35 }, easy: { from: -600, step: 40 }, top: 400 } as const;

export const rushLevel = (mode?: string): number => Math.round(Math.max(getRating(mode ? `rush.${mode}` : 'rush').rating, getRating('standard').rating));
export function rushTarget(solved: number, level: number, start: 'near' | 'easy' = 'near'): number {
  const { from, step } = RUSH_CLIMB[start];
  return Math.max(500, Math.round(level + Math.min(RUSH_CLIMB.top, from + step * Math.max(0, solved))));
}

export function pickRush(solved: number, n: number, o: { start?: 'near' | 'easy'; not?: readonly string[]; mode?: string } = {}): Array<{ puzzle: Puzzle; targetRating: number }> {
  const level = rushLevel(o.mode), not = [...(o.not ?? [])], out: Array<{ puzzle: Puzzle; targetRating: number }> = [];
  for (let i = 0; i < n; i++) {
    const target = rushTarget(solved + i, level, o.start);
    const row = [25, 75, 200, 500].reduce<any>((hit, w) => hit ?? findIn(NO_SET, target - w, target + w, not), undefined);
    if (!row) break;
    not.push(row.id);
    out.push({ puzzle: rowToPuzzle(row), targetRating: target });
  }
  if (!out.length) throw new NoPuzzle('No puzzle found. Are the puzzles imported?');
  return out;
}

export const BLIND_MEN = 8;

const BLIND_THEMES = "(themes LIKE '%mate%' OR themes LIKE '%fork%')";

export function pickBlindDiagram(): { puzzle: Puzzle; ahead: number } {
  const r = getRating('blind.diagram'), tax = getBlindTax();
  for (const w of [80, 200, 500, 1_000]) {
    const ahead = Math.random() < 0.6 ? 3 : 5, mid = r.rating - (tax.wD * ahead) / 2 + (Math.random() * 2 - 1) * 60;

    const moves = (ahead - 1) / 2 + (Math.random() < 0.5 ? 1 : 2);
    const row = findIn({ ...NO_SET, moves: [moves] }, mid - w, mid + w, []);
    if (row) return { puzzle: rowToPuzzle(row), ahead };
  }
  throw new NoPuzzle('No puzzle left for this.');
}

export function pickBlindPuzzle(): { puzzle: Puzzle; effective: number; caps: { maxPieces: number; maxPlies: number } } {
  const r = getRating('blind.empty');
  const tax = getBlindTax();
  const own = blindCaps(r.rating), caps = { maxPieces: Math.min(BLIND_MEN, own.maxPieces), maxPlies: own.maxPlies };
  const target = r.rating + (Math.random() * 2 - 1) * 60;

  const cells: [number, number][] = [];
  for (let p = 3; p <= caps.maxPieces; p++) for (let d = 1; d <= caps.maxPlies; d++) cells.push([p, d]);
  for (let i = cells.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [cells[i], cells[j]] = [cells[j], cells[i]]; }

  const pickFrom = (p: number, d: number, minPop: number, window: number): any => {
    const ratingTarget = target - tax.wP * (p - PIECE_BASE) - tax.wD * (d - DEPTH_BASE);
    return sampleWindow({
      lo: ratingTarget - window, hi: ratingTarget + window,
      indexWhere: 'piece_count = ? AND solve_plies = ?', indexParams: [p, d],
      filterWhere: `popularity >= ? AND nb_plays >= 50 AND ${BLIND_THEMES} AND ${NOT_SEEN}`, filterParams: [minPop],
    });
  };

  for (const window of [60, 150, 350, 700]) {
    for (const [p, d] of cells) {
      const row = pickFrom(p, d, 60, window);
      if (row) return { puzzle: rowToPuzzle(row), effective: effectiveRating(row.rating, row.piece_count, row.solve_plies, tax), caps };
    }
  }

  const ratingCap = Math.max(600, r.rating + 600);
  const rows = db.prepare(`SELECT * FROM puzzles WHERE piece_count <= ? AND solve_plies <= 2 AND rating <= ? AND popularity >= 50 AND ${BLIND_THEMES} AND ${NOT_SEEN} LIMIT 50`).all(BLIND_MEN, ratingCap) as any[];
  if (!rows.length) throw new Error('no blind puzzle found');
  const row = rows[Math.floor(Math.random() * rows.length)];
  return { puzzle: rowToPuzzle(row), effective: effectiveRating(row.rating, row.piece_count, row.solve_plies, tax), caps };
}
