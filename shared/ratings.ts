import edition from './edition.json';
import { THEME_GROUPS } from './puzzleThemes';
import { themeTags, type PuzzleSet } from './puzzleSet';

export type SectionGroup = 'puzzles' | 'endgames' | 'openings' | 'vision' | 'themes';
export interface Section {
  id: string;
  label: string;
  group: SectionGroup;

  parent: string | null;

  to: string;

  under?: string;
}

const s = (group: SectionGroup, id: string, label: string, to: string, parent: string | null = null): Section => ({ id, label, group, to, parent });

const THEME_IS: Readonly<Record<string, string>> = { endgame: 'endgame', pawnEndgame: 'endgame.pawn', rookEndgame: 'endgame.rook' };

const KIND_OF: Readonly<Record<string, string>> = {
  pawnEndgame: 'endgame.pawn', rookEndgame: 'endgame.rook', bishopEndgame: 'endgame.minor', knightEndgame: 'endgame.minor',
  queenEndgame: 'endgame.queen', queenRookEndgame: 'endgame.queen',
};

const UNDER: Readonly<Record<string, string>> = { bishopEndgame: 'endgame.minor', knightEndgame: 'endgame.minor', queenEndgame: 'endgame.queen', queenRookEndgame: 'endgame.queen' };

const isMate = (tag: string) => tag === 'mate' || /^mateIn\d$/.test(tag);
const set = (theme: string) => `/puzzles?theme=${theme}`;

const ALL_SECTIONS: readonly Section[] = [
  s('puzzles', 'standard', 'Puzzles', '/puzzles'),
  s('puzzles', 'mistakes', 'My mistakes', '/puzzles/mistakes'),
  s('puzzles', 'rush', 'Rush', '/puzzles/rush'),
  s('puzzles', 'rush.3min', 'Rush, 3 minutes', '/puzzles/rush', 'rush'),
  s('puzzles', 'rush.5min', 'Rush, 5 minutes', '/puzzles/rush', 'rush'),
  s('puzzles', 'rush.survival', 'Rush, survival', '/puzzles/rush', 'rush'),
  s('puzzles', 'chances', 'Chances missed', '/puzzles/chances'),
  s('puzzles', 'defend', 'Defend', '/puzzles/defend'),
  s('puzzles', 'two', 'Two moves', '/puzzles/two-moves'),
  s('puzzles', 'tactic', 'Is there a tactic?', '/puzzles/tactic-or-not'),
  s('puzzles', 'calc', 'Calculation', '/puzzles/calculation'),
  s('puzzles', 'blind', 'Blindfold', '/puzzles/blindfold'),
  s('puzzles', 'blind.empty', 'Blindfold, no pieces', '/puzzles/blindfold', 'blind'),
  s('puzzles', 'blind.diagram', 'Blindfold, old diagram', '/puzzles/blindfold', 'blind'),
  s('puzzles', 'guess', 'Guess the move', '/puzzles/guess'),

  s('endgames', 'endgame', 'Endgames', '/endgames'),
  s('endgames', 'endgame.pawn', 'Pawn endings', set('pawnEndgame'), 'endgame'),
  s('endgames', 'endgame.opposition', 'Opposition', '/endgames/opposition', 'endgame.pawn'),
  s('endgames', 'endgame.shouldering', 'Shouldering', '/endgames/shouldering', 'endgame.pawn'),
  s('endgames', 'endgame.rook', 'Rook endings', set('rookEndgame'), 'endgame'),
  s('endgames', 'endgame.lucena', 'Lucena', '/endgames/lucena', 'endgame.rook'),
  s('endgames', 'endgame.philidor', 'Philidor', '/endgames/philidor', 'endgame.rook'),
  s('endgames', 'endgame.rook-v-pawn', 'Rook against a pawn', '/endgames/rook-v-pawn', 'endgame.rook'),
  s('endgames', 'endgame.minor', 'Bishop and knight endings', set('bishopEndgame,knightEndgame'), 'endgame'),
  s('endgames', 'endgame.queen', 'Queen endings', set('queenEndgame,queenRookEndgame'), 'endgame'),
  s('endgames', 'endgame.mates', 'Mates in the endgame', set('endgame~mate'), 'endgame'),
  s('endgames', 'endgame.wins', 'Wins you let slip', '/endgames/wins', 'endgame'),
  s('endgames', 'endgame.draws', 'Draws you let slip', '/endgames/draws', 'endgame'),
  s('endgames', 'endgame.convert', 'Convert an advantage', '/endgames/convert', 'endgame'),
  s('endgames', 'endgame.master', 'Master endings', '/endgames/master', 'endgame'),

  s('openings', 'openings', 'Openings', '/openings'),
  s('openings', 'openings.white', 'Openings as White', '/openings', 'openings'),
  s('openings', 'openings.black', 'Openings as Black', '/openings', 'openings'),

  s('vision', 'vision', 'Board vision', '/puzzles/vision'),
  s('vision', 'vision.coordinates', 'Coordinates', '/puzzles/vision', 'vision'),
  s('vision', 'vision.colors', 'Square colours', '/puzzles/vision', 'vision'),
  s('vision', 'vision.knightPath', 'Knight path', '/puzzles/vision', 'vision'),
  s('vision', 'vision.blindfold', 'Follow in your head', '/puzzles/vision', 'vision'),
  s('vision', 'vision.ghost', 'Rebuild the position', '/puzzles/vision', 'vision'),

  ...THEME_GROUPS.flatMap((g) => g.themes.filter((t) => !(t.id in THEME_IS)).map((t): Section => ({
    id: `theme.${t.id}`, label: t.label, to: set(t.id), parent: null,
    group: t.id in UNDER ? 'endgames' : 'themes', under: UNDER[t.id] ?? g.id,
  }))),
];

export const SECTIONS: readonly Section[] = ALL_SECTIONS.filter((x) => !(edition.absent as string[]).includes(x.to ?? ''));
const BY_ID = new Map(SECTIONS.map((x) => [x.id, x]));
export const sectionById = (id: string): Section | undefined => BY_ID.get(id);

export const SECTION_GROUPS: ReadonlyArray<{ id: SectionGroup; label: string }> = [
  { id: 'puzzles', label: 'Puzzles' }, { id: 'endgames', label: 'Endgames' }, { id: 'openings', label: 'Openings' },
  { id: 'vision', label: 'Board vision' }, { id: 'themes', label: 'Themes' },
];

const ROWS: Readonly<Record<string, string | ReadonlyArray<{ id: string; label: string }>>> = {
  '/puzzles/build': 'standard', '/endgames/mixed': 'endgame', '/puzzles?theme=endgame': 'endgame', '/openings?s=problems': 'openings', '/openings?s=left': 'openings',
  '/openings?s=lines': [{ id: 'openings.white', label: 'White' }, { id: 'openings.black', label: 'Black' }],
};

export const rowSection = (to: string): string | ReadonlyArray<{ id: string; label: string }> | null =>
  ROWS[to] ?? SECTIONS.find((x) => x.to === to)?.id ?? null;

export function withParents(id: string): string[] {
  const out: string[] = [];
  for (let at: string | null | undefined = id; at && !out.includes(at); at = BY_ID.get(at)?.parent) out.push(at);
  return out;
}

export function sectionOfTheme(tag: string): string | null {
  const id = THEME_IS[tag] ?? `theme.${tag}`;
  return BY_ID.has(id) ? id : null;
}

export function themeSections(tags: readonly string[]): string[] {
  const out = new Set<string>();
  for (const t of tags) {
    const own = sectionOfTheme(t);
    if (own && own !== 'endgame') out.add(own);
    if (KIND_OF[t]) out.add(KIND_OF[t]);
  }
  if (tags.includes('endgame') && tags.some(isMate)) out.add('endgame.mates');
  return [...out];
}

const ENDING_TAG = new Set(['endgame', ...Object.keys(KIND_OF)]);

export const isEndingSet = (x: PuzzleSet): boolean =>
  x.phase === 'endgame' || (x.themes.length > 0 && x.themes.every((t) => t.split('~').some((tag) => ENDING_TAG.has(tag))));
export const MASTER_ENDINGS = 'endgame~masterVsMaster';

export function pageOfSet(x: PuzzleSet): string | null {
  if (isEndingSet(x)) return x.themes.length === 1 && x.themes[0] === MASTER_ENDINGS ? 'endgame.master' : 'endgame';
  return x.themes.length === 1 ? null : 'standard';
}

export function levelOfSet(x: PuzzleSet): string {
  if (isEndingSet(x)) {
    const kinds = new Set(themeTags(x).map((t) => KIND_OF[t]).filter(Boolean));
    if (x.themes.length === 1 && x.themes[0] === MASTER_ENDINGS) return 'endgame.master';
    if (!kinds.size && x.themes.length && x.themes.every((t) => t.split('~').some(isMate))) return 'endgame.mates';
    return kinds.size === 1 && x.themes.length ? [...kinds][0] : 'endgame';
  }
  return x.themes.length === 1 ? sectionOfTheme(x.themes[0].split('~')[0]) ?? 'standard' : 'standard';
}

export const SURE_RD = 110;
export interface Rating { rating: number; rd: number; n: number }

export const ratingText = (r: Rating | null | undefined): string => (!r || !r.n ? 'Not started' : `${Math.round(r.rating)}${r.rd < SURE_RD ? '' : '?'}`);

export interface Moved { section: string; before: number; after: number; rd: number; n: number }
export const changeText = (m: Pick<Moved, 'before' | 'after'>): string => { const d = Math.round(m.after) - Math.round(m.before); return d > 0 ? `+${d}` : d < 0 ? `-${-d}` : '0'; };

export interface SectionRating extends Rating { id: string;  change: number | null; last: number | null }
