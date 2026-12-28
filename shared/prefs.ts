import { SITE } from './where';
import edition from './edition.json';
import { SPAR_LEVELS } from './spar';

export type PrefSection =
  | 'board' | 'appearance' | 'puzzles' | 'rush' | 'calc' | 'endgames' | 'openings' | 'review'
  | 'sync' | 'spar' | 'coach' | 'phone' | 'data' | 'users';

export const PREF_SECTIONS: ReadonlyArray<{ id: PrefSection; label: string }> = [
  { id: 'board', label: 'Board and pieces' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'puzzles', label: 'Puzzles' },
  { id: 'rush', label: 'Rush' },
  { id: 'calc', label: 'Calculation and Blindfold' },
  { id: 'endgames', label: 'Endgames' },
  { id: 'openings', label: 'Openings' },
  { id: 'review', label: 'Review and analysis board' },
  { id: 'sync', label: 'Games and sync' },
  { id: 'spar', label: 'Spar and Voice chess' },
  { id: 'coach', label: 'Coach' },
  { id: 'phone', label: 'Phone' },
  { id: 'data', label: 'Your data' },
  { id: 'users', label: 'ChessLab users' },
];

export type PrefValue = string | number | boolean;
export interface PrefOption<V extends PrefValue = PrefValue> { value: V; label: string }

interface Base { section: PrefSection; label: string; note?: string; words?: string; soon?: string }
export interface SwitchPref extends Base { kind: 'switch'; def: boolean }
export interface ChoicePref extends Base { kind: 'choice'; def: string | number; options: readonly PrefOption<string | number>[] }
export interface RangePref extends Base { kind: 'range'; def: number; min: number; max: number; step: number; unit: string }
export type PrefDef = SwitchPref | ChoicePref | RangePref;

const o = <V extends string | number>(...xs: Array<readonly [V, string]>) => xs.map(([value, label]) => ({ value, label }));

export const PIECE_SETS = ['cburnett', 'merida', 'staunty', 'maestro', 'chessnut', 'rhosgfx'] as const;

export const PREFS = {

  'board.pieces': { section: 'board', kind: 'choice', label: 'Pieces', def: 'cburnett', words: 'piece set style',
    options: o(['cburnett', 'Cburnett'], ['merida', 'Merida'], ['staunty', 'Staunty'], ['maestro', 'Maestro'], ['chessnut', 'Chessnut'], ['rhosgfx', 'Rhos']) },
  'board.theme': { section: 'board', kind: 'choice', label: 'Board colour', def: 'sand', words: 'board color squares theme green brown grey blue',
    options: o(['sand', 'Sand'], ['slate', 'Slate'], ['moss', 'Moss'], ['grey', 'Grey'], ['contrast', 'High contrast']) },
  'board.coords': { section: 'board', kind: 'switch', label: 'Coordinates', def: true, note: 'Letters and numbers on the edge squares.', words: 'files ranks notation letters' },
  'board.input': { section: 'board', kind: 'choice', label: 'Move pieces by', def: 'both', words: 'drag click tap',
    options: o(['both', 'Click or drag'], ['click', 'Click'], ['drag', 'Drag']) },
  'board.dots': { section: 'board', kind: 'switch', label: 'Show where a piece can go', def: true, words: 'legal moves dots' },
  'board.lastMove': { section: 'board', kind: 'switch', label: 'Mark the last move', def: true, words: 'highlight' },
  'board.speed': { section: 'board', kind: 'choice', label: 'Piece speed', def: 'fast', words: 'animation motion',
    options: o(['off', 'Off'], ['fast', 'Fast'], ['normal', 'Normal'], ['slow', 'Slow']) },
  'board.autoQueen': { section: 'board', kind: 'switch', label: 'Promote to a queen without asking', def: false, words: 'promotion auto queen' },
  'board.mySide': { section: 'board', kind: 'switch', label: 'My side at the bottom', def: true, note: 'Off: White is always at the bottom.', words: 'flip orientation' },
  'board.notation': { section: 'board', kind: 'choice', label: 'Move names', def: 'letters', words: 'figurine notation san',
    options: o(['letters', 'Letters, Nf3'], ['figures', 'Figures, \u2658f3']) },
  'board.sound': { section: 'board', kind: 'switch', label: 'Sound', def: true, words: 'mute noise audio' },
  'board.volume': { section: 'board', kind: 'range', label: 'Volume', def: 50, min: 10, max: 100, step: 10, unit: '%', words: 'sound loud quiet' },

  'appearance.theme': { section: 'appearance', kind: 'choice', label: 'Dark or light', def: 'dark', words: 'theme mode night colours',
    options: o(['dark', 'Dark'], ['light', 'Light'], ['system', 'Same as this device']) },
  'appearance.text': { section: 'appearance', kind: 'choice', label: 'Text size', def: 100, words: 'font bigger smaller zoom',
    options: o([90, '90%'], [100, '100%'], [110, '110%'], [125, '125%']) },

  'puzzles.offset': { section: 'puzzles', kind: 'choice', label: 'How hard', def: 0, note: 'Against your puzzle rating.', words: 'difficulty easier harder level',
    options: o([-600, 'Much easier'], [-300, 'Easier'], [0, 'Normal'], [300, 'Harder'], [600, 'Much harder']) },
  'puzzles.next': { section: 'puzzles', kind: 'choice', label: 'Go to the next one by itself', def: 0, words: 'auto advance automatic',
    options: o([0, 'Never'], [2, 'After 2 s'], [4, 'After 4 s']) },
  'puzzles.showRating': { section: 'puzzles', kind: 'switch', label: 'Show the puzzle rating while solving', def: false },
  'puzzles.showTheme': { section: 'puzzles', kind: 'switch', label: 'Show the theme while solving', def: false, note: 'It gives part of the answer away.', words: 'hint motif' },
  'puzzles.clock': { section: 'puzzles', kind: 'switch', label: 'Show a clock while solving', def: false, words: 'timer time' },
  'puzzles.friendGames': { section: 'puzzles', kind: 'switch', label: 'My mistakes: also from friend games', def: false, words: 'unrated friendly' },
  'puzzles.acceptGood': { section: 'puzzles', kind: 'switch', label: 'Accept another good move', def: true },
  'puzzles.onWrong': { section: 'puzzles', kind: 'choice', label: 'On a wrong move', def: 'why',
    options: o(['why', 'Show me why'], ['retry', 'Just let me try again']) },
  'puzzles.mistakesPerDay': { section: 'puzzles', kind: 'range', label: 'My mistakes: new ones per day', def: 12, min: 4, max: 40, step: 4, unit: '' },
  'puzzles.pool': { section: 'puzzles', kind: 'choice', label: 'Which puzzles', def: 'new',
    options: o(['new', 'New ones'], ['failed', 'Ones I failed'], ['all', 'All']) },

  'rush.mode': { section: 'rush', kind: 'choice', label: 'Length', def: '3min', words: 'survival minutes',
    options: o(['3min', '3 minutes'], ['5min', '5 minutes'], ['survival', 'Survival']) },
  'rush.strikes': { section: 'rush', kind: 'switch', label: 'Stop after three misses', def: true, note: 'Survival always does.' },
  'rush.start': { section: 'rush', kind: 'choice', label: 'Start level', def: 'near', options: o(['near', 'Near my level'], ['easy', 'Easy']) },

  'calc.hide': { section: 'calc', kind: 'choice', label: 'Calculation: hide the pieces', def: 0, words: 'visualize disappear blindfold',
    options: o([0, 'Never'], [10, 'After 10 s'], [30, 'After 30 s']) },
  'calc.replies': { section: 'calc', kind: 'choice', label: 'Calculation: the replies', def: 'given', options: o(['given', 'Given to me'], ['guess', 'I find them too']) },
  'calc.speak': { section: 'calc', kind: 'switch', label: 'Blindfold: speak the moves', def: true, words: 'voice read aloud' },

  'endgames.accept': { section: 'endgames', kind: 'choice', label: 'What counts as right', def: 'any',
    options: o(['any', 'Any winning move'], ['partial', 'Slow wins count half'], ['fastest', 'Only the fastest']) },
  'endgames.defender': { section: 'endgames', kind: 'choice', label: 'The defender plays', def: 'stubborn',
    options: o(['stubborn', 'The longest defence'], ['tricky', 'For tricks'], ['random', 'Any move']) },
  'endgames.rookShare': { section: 'endgames', kind: 'choice', label: 'Rook endings in Mixed', def: 50, options: o([25, 'A quarter'], [50, 'Half'], [75, 'Most']) },
  'endgames.stopAtMate': { section: 'endgames', kind: 'choice', label: 'When only the mate is left', def: 'ask', options: o(['ask', 'Ask'], ['stop', 'Stop'], ['play', 'Play on']) },
  'endgames.lichess': { section: 'endgames', kind: 'switch', label: 'Ask Lichess about 6 and 7 pieces', def: false },

  'openings.newPerDay': { section: 'openings', kind: 'range', label: 'New positions per day', def: 6, min: 0, max: 20, step: 2, unit: '' },
  'openings.playOn': { section: 'openings', kind: 'switch', label: 'Play on after the line', def: true },
  'openings.names': { section: 'openings', kind: 'switch', label: 'Show opening names', def: true },

  'review.evalBar': { section: 'review', kind: 'switch', label: 'Eval bar', def: true, words: 'evaluation bar advantage' },
  'review.engine': { section: 'review', kind: 'switch', label: 'Engine on at the start', def: true, words: 'stockfish live analysis' },
  'review.lines': { section: 'review', kind: 'choice', label: 'Engine lines', def: 3, words: 'multipv variations number',
    options: o([1, '1'], [2, '2'], [3, '3'], [4, '4'], [5, '5']) },
  'review.labels': { section: 'review', kind: 'switch', label: 'Move labels on the board', def: true, note: 'Brilliant, Mistake, Blunder and the rest.', words: 'badge icons classification blunder brilliant' },
  'review.threats': { section: 'review', kind: 'switch', label: 'Threats', def: false, note: 'Arrows: what the other side would play next, and pins. A ring: a man that can be won.', words: 'arrows overlay attack' },
  'review.checks': { section: 'review', kind: 'switch', label: 'Checks', def: false, note: 'A plus on every square where a check is possible.', words: 'overlay' },
  'review.control': { section: 'review', kind: 'switch', label: 'Square control', def: false, note: 'One tint for squares you attack more often, another for theirs.', words: 'overlay heatmap' },
  'review.openAt': { section: 'review', kind: 'choice', label: 'Open a game at', def: 'start', words: 'start position first',
    options: o(['start', 'The start'], ['end', 'The end'], ['moment', 'Your key moves, to retry']) },
  'review.hideBest': { section: 'review', kind: 'switch', label: 'Hide the best move until I try', def: false, note: 'While you step through a game, the eval bar and the engine lines stay away at your key moves until you have retried them.', words: 'spoiler find it first' },

  'spar.clock': { section: 'spar', kind: 'choice', label: 'Spar: clock', def: '10+0', words: 'time control', options: o(['5+3', '5+3'], ['10+0', '10+0'], ['15+10', '15+10']) },
  'spar.level': { section: 'spar', kind: 'choice', label: 'Spar: level', def: 'near', words: 'strength rating elo stockfish', options: o<string | number>(['near', 'Near me'], ...SPAR_LEVELS.map((n) => [n, String(n)] as const)) },
  'spar.askResign': { section: 'spar', kind: 'switch', label: 'Ask before resigning', def: true },
  'spar.speechRate': { section: 'spar', kind: 'choice', label: 'Voice: speed', def: 1, words: 'speech rate slower faster',
    options: o([0.8, 'Slower'], [1, 'Normal'], [1.2, 'Faster']) },

  'data.count': { section: 'data', kind: 'switch', label: 'Count me as a user', def: true, words: 'privacy statistics tracking anonymous analytics',
    note: 'Adds one to a counter on GitHub when you start, and once a day, week and month. No name, no games, nothing about you.' },
} as const satisfies Record<string, PrefDef>;

export type PrefKey = keyof typeof PREFS;
type Widen<D> = D extends { kind: 'switch' } ? boolean
  : D extends { kind: 'range' } ? number
    : D extends { options: readonly PrefOption<infer V>[]; def: infer F } ? (F extends number ? number : V extends string ? string : V) : never;
export type Prefs = { -readonly [K in PrefKey]: Widen<(typeof PREFS)[K]> };

export const PREF_KEYS = Object.keys(PREFS) as PrefKey[];
export const prefDef = (k: PrefKey): PrefDef => PREFS[k];
export const isPrefKey = (k: string): k is PrefKey => Object.hasOwn(PREFS, k);

export const isLive = (k: PrefKey): boolean => !prefDef(k).soon && (k !== 'data.count' || !!(edition as { counts?: boolean }).counts);

export const DEFAULT_PREFS: Prefs = Object.freeze(Object.fromEntries(PREF_KEYS.map((k) => [k, prefDef(k).def]))) as Prefs;

export function prefsOf(section: PrefSection): PrefKey[] {
  return PREF_KEYS.filter((k) => prefDef(k).section === section && isLive(k));
}

export function prefProblem(k: string, v: unknown): string | null {
  if (!isPrefKey(k)) return `${k}: no such setting`;
  const d = prefDef(k);
  if (d.kind === 'switch') return typeof v === 'boolean' ? null : `${k}: must be true or false`;
  if (d.kind === 'choice') return d.options.some((x) => x.value === v) ? null : `${k}: must be one of ${d.options.map((x) => x.value).join(', ')}`;
  return typeof v === 'number' && Number.isFinite(v) && v >= d.min && v <= d.max ? null : `${k}: must be between ${d.min} and ${d.max}`;
}

export function cleanPrefs(input: unknown): Partial<Prefs> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return {};
  return Object.fromEntries(Object.entries(input).filter(([k, v]) => prefProblem(k, v) === null)) as Partial<Prefs>;
}

export interface OtherRow { id: string; section: PrefSection; label: string; note?: string; words?: string }

export const OTHER_ROWS: readonly OtherRow[] = [
  { id: 'sync.mode', section: 'sync', label: 'Get new games by itself', note: 'Looks for new chess.com games every minute while ChessLab is open.', words: 'automatic sync chess.com fetch' },
  { id: 'sync.analyse', section: 'sync', label: 'Analyse them by itself', note: 'New games first, older ones while the computer is not busy.', words: 'automatic analysis background' },
  { id: 'sync.batteryPause', section: 'sync', label: 'Pause under 10% battery', note: 'Only while it is not charging.', words: 'power charger' },
  { id: 'sync.maxPerCycle', section: 'sync', label: 'Older games per round', note: 'How many games from the past one round analyses. 0 for none.', words: 'backlog' },
  { id: 'sync.name', section: 'sync', label: 'chess.com name', words: 'username account' },
  { id: 'sync.now', section: 'sync', label: 'Sync now', words: 'refresh update fetch' },
  { id: 'coach.account', section: 'coach', label: 'Your AI account', note: 'Connect any service with a key. The Coach then explains your moves in words.', words: 'openai chatgpt gpt gemini google claude anthropic openrouter grok xai deepseek mistral groq api key connect model ai' },
  { id: 'coach.backend', section: 'coach', label: 'Who answers', note: 'The Stockfish card needs no model and always works.', words: 'claude model ai' },
  { id: 'coach.fallback', section: 'coach', label: 'If that one cannot answer', words: 'second choice codex fallback' },
  { id: 'coach.effort', section: 'coach', label: 'Effort', note: 'More effort is slower and more careful.', words: 'thinking' },
  { id: 'coach.dailyCap', section: 'coach', label: 'Answers per day', note: 'After that the Stockfish card answers until midnight.', words: 'limit' },
  { id: 'coach.ollama', section: 'coach', label: 'Allow a model on this computer', note: 'Only used when you pick it above.', words: 'ollama local' },
  { id: 'coach.test', section: 'coach', label: 'Test', note: 'Asks one real question. It uses one answer of your subscription.' },
  { id: 'phone.lastSync', section: 'phone', label: 'Last phone sync', words: 'pocket iphone app' },
  { id: 'phone.install', section: 'phone', label: 'ChessLab on your phone', words: 'pocket iphone app install home screen' },
  { id: 'data.parked', section: 'data', label: 'Parked mistakes', note: 'Old cards of My mistakes that are not asked. Bring them back or undo it.', words: 'deck cards undo restore retired triage' },
  { id: 'data.backup', section: 'data', label: 'Back up now', words: 'save copy backup' },
  { id: 'data.restore', section: 'data', label: 'Go back to a backup', words: 'restore undo backup' },
  { id: 'data.export', section: 'data', label: 'Export everything', note: 'Games, answers, ratings and settings as one file. Any other ChessLab can open it, the website too.', words: 'download database save export games move computer transfer' },
  { id: 'data.bring', section: 'data', label: 'Open a ChessLab file', note: 'An export from another computer or from the website.', words: 'import load move computer transfer restore database upload' },
  { id: 'data.exportPrefs', section: 'data', label: 'Export settings', note: 'A small text file.', words: 'download preferences export' },
  { id: 'users.open', section: 'users', label: 'How many people use ChessLab', note: 'The website and the app: users, growth and downloads.', words: 'users growth visitors downloads statistics platform friends analytics' },
];

const NOT_ON_THE_SITE = ['sync.batteryPause', 'coach.fallback', 'coach.ollama'], ONLY_ON_THE_SITE: string[] = [];

export function settingRows(): Array<{ id: string; section: PrefSection; label: string; note?: string; words?: string }> {
  return PREF_SECTIONS.filter((x) => !(edition.noSettings as string[]).includes(x.id) && !(SITE && (x.id === 'phone' || x.id === 'users'))).flatMap(({ id }) => [
    ...prefsOf(id).map((k) => { const d = prefDef(k); return { id: k as string, section: id, label: d.label, note: d.note, words: d.words }; }),
    ...OTHER_ROWS.filter((r) => r.section === id && !(SITE ? NOT_ON_THE_SITE : ONLY_ON_THE_SITE).includes(r.id)),
  ]);
}

