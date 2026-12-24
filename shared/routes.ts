import edition from './edition.json';
import type { StudyMode } from './study';
import type { PrefSection } from './prefs';

export type HubId = 'today' | 'games' | 'train' | 'play' | 'learn' | 'progress' | 'settings';

export interface Hub {
  id: HubId;
  label: string;

  home: string;

  gear?: boolean;
}

export const HUBS: readonly Hub[] = [
  { id: 'today', label: 'Today', home: '/' },
  { id: 'games', label: 'Games', home: '/games' },
  { id: 'train', label: 'Train', home: '/train' },
  { id: 'play', label: 'Play', home: '/play' },
  { id: 'learn', label: 'Learn', home: '/learn' },
  { id: 'progress', label: 'Progress', home: '/progress' },
  { id: 'settings', label: 'Settings', home: '/settings', gear: true },
];

export type ComponentKey =
  | 'Today'
  | 'Games' | 'GameReview' | 'Board'
  | 'Train' | 'Puzzles' | 'BuildSet' | 'Rush' | 'Drill' | 'Chances' | 'Defend' | 'SafeCheck' | 'TacticOrNot' | 'DeepCalc'
  | 'Blindfold' | 'RepeatSet' | 'GuessMove' | 'Vision' | 'Endgames' | 'Repertoire'
  | 'Play' | 'Coach' | 'VoiceChess'
  | 'Learn' | 'CourseView' | 'Books' | 'Classics'
  | 'Progress' | 'Ratings'
  | 'Settings';

export interface QueryMode { param: string; values: Readonly<Record<string, StudyMode>> }

export type TrainGroup = 'puzzles' | 'endgames' | 'openings';

export interface RouteEntry {

  path: string;
  hub: HubId;

  label: string;
  componentKey: ComponentKey;

  description: string;

  studyMode: StudyMode | null;
  queryModes?: readonly QueryMode[];

  board?: boolean;

  gear?: readonly PrefSection[];

  group?: TrainGroup;

  words?: string;

  dynamic?: boolean;
}

const ALL_ROUTES: readonly RouteEntry[] = [

  { path: '/', hub: 'today', label: 'Today', componentKey: 'Today', studyMode: 'plan',
    description: 'What to do next', words: 'home start plan' },

  { path: '/games', hub: 'games', label: 'Games', componentKey: 'Games', studyMode: 'games',
    description: 'Your games, newest first', words: 'my games library history chess.com archive', gear: ['sync'] },
  { path: '/games/:id', hub: 'games', label: 'Game review', componentKey: 'GameReview', studyMode: 'games', board: true, dynamic: true,
    description: 'Key moments, moves and the engine on one game', gear: ['review'] },
  { path: '/games/board', hub: 'games', label: 'Analysis board', componentKey: 'Board', studyMode: 'analysis', board: true,
    description: 'Set up any position and ask the engine', words: 'lichess board engine stockfish fen position editor analyse analyze', gear: ['review'] },

  { path: '/train', hub: 'train', label: 'Train', componentKey: 'Train', studyMode: null,
    description: 'Every way to train, by name', words: 'practice exercises' },
  { path: '/puzzles', hub: 'train', group: 'puzzles', label: 'Puzzles', componentKey: 'Puzzles', studyMode: 'puzzles', board: true,
    description: 'Rated puzzles, picked for your weak themes', words: 'tactics', gear: ['puzzles'] },
  { path: '/puzzles/mistakes', hub: 'train', group: 'puzzles', label: 'My mistakes', componentKey: 'Drill', studyMode: 'drill', board: true,
    description: 'Positions you got wrong, until you get them right', words: 'drill review spaced repetition srs blunders blunder errors cards flashcards', gear: ['puzzles'] },
  { path: '/puzzles/rush', hub: 'train', group: 'puzzles', label: 'Rush', componentKey: 'Rush', studyMode: 'rush', board: true,
    description: 'As many as you can against the clock', words: 'puzzle rush storm survival speed blitz tactics', gear: ['rush'] },
  { path: '/puzzles/chances', hub: 'train', group: 'puzzles', label: 'Chances missed', componentKey: 'Chances', studyMode: 'chances', board: true,
    description: 'Your opponent slipped and you did not punish it', words: 'miss missed punish opportunities wins', gear: ['puzzles'] },
  { path: '/puzzles/defend', hub: 'train', group: 'puzzles', label: 'Defend', componentKey: 'Defend', studyMode: 'defend', board: true,
    description: 'Under pressure: one or two moves hold', words: 'worse defence defense defensive save equality hold', gear: ['puzzles'] },
  { path: '/puzzles/two-moves', hub: 'train', group: 'puzzles', label: 'Two moves', componentKey: 'SafeCheck', studyMode: 'safecheck', board: true,
    description: 'One of them loses, or both are safe', words: 'is it safe safety check blunder check hanging' },
  { path: '/puzzles/tactic-or-not', hub: 'train', group: 'puzzles', label: 'Is there a tactic?', componentKey: 'TacticOrNot', studyMode: 'tactic', board: true,
    description: 'Tactic or quiet position? Nobody tells you', words: 'quiet nothing forced spot', gear: ['puzzles'] },
  { path: '/puzzles/calculation', hub: 'train', group: 'puzzles', label: 'Calculation', componentKey: 'DeepCalc', studyMode: 'deepcalc', board: true,
    description: 'Play the whole line on a board that stands still', words: 'deep calc calculate variation long line', gear: ['calc'] },
  { path: '/puzzles/blindfold', hub: 'train', group: 'puzzles', label: 'Blindfold', componentKey: 'Blindfold', studyMode: 'blind', board: true,
    description: 'No pieces, or an old diagram and the moves since', words: 'blind visualization visualisation imagine', gear: ['calc'] },
  { path: '/puzzles/repeat', hub: 'train', group: 'puzzles', label: 'Repeat set', componentKey: 'RepeatSet', studyMode: 'woodpecker', board: true,
    description: 'The same 100 to 300 puzzles, round after round', words: 'woodpecker cycles method repetition', gear: ['puzzles'] },
  { path: '/puzzles/guess', hub: 'train', group: 'puzzles', label: 'Guess the move', componentKey: 'GuessMove', studyMode: 'guess', board: true,
    description: 'Play the winner of a master game, move by move', words: 'solitaire masters predict' },
  { path: '/puzzles/vision', hub: 'train', group: 'puzzles', label: 'Board vision', componentKey: 'Vision', studyMode: 'vision', board: true, queryModes: [{ param: 'track', values: { blind: 'blind' } }],
    description: 'Coordinates, square colours, knight paths, rebuild', words: 'visualization squares knight memory notation' },
  { path: '/puzzles/build', hub: 'train', group: 'puzzles', label: 'Build a set', componentKey: 'BuildSet', studyMode: 'puzzles',
    description: 'Choose the themes and how hard', words: 'custom themes filter choose create set builder' },
  { path: '/endgames', hub: 'train', group: 'endgames', label: 'Endgames', componentKey: 'Endgames', studyMode: 'endgames', board: true,
    description: 'Every ending on one page', words: 'endings tablebase syzygy endgame trainer lab', gear: ['endgames'] },
  { path: '/endgames/:family', hub: 'train', group: 'endgames', label: 'Endgame', componentKey: 'Endgames', studyMode: 'endgames', board: true, dynamic: true,
    description: 'One kind of ending', gear: ['endgames'] },
  { path: '/openings', hub: 'train', group: 'openings', label: 'Openings', componentKey: 'Repertoire', studyMode: 'repertoire', board: true,
    queryModes: [{ param: 's', values: { problems: 'nemesis' } }],
    description: 'Drill the moves of your openings', words: 'repertoire opening drill book moves lines theory', gear: ['openings'] },

  { path: '/play', hub: 'play', label: 'Play', componentKey: 'Play', studyMode: null,
    description: 'The ways to play a game', words: 'new game opponent' },
  { path: '/play/spar', hub: 'play', label: 'Spar', componentKey: 'Coach', studyMode: 'coach', board: true,
    description: 'A game against Stockfish near your level', words: 'coach bot computer engine stockfish play training game history past', gear: ['spar'] },
  { path: '/play/voice', hub: 'play', label: 'Voice chess', componentKey: 'VoiceChess', studyMode: 'voice', board: true,
    description: 'Say your moves, with the board hidden', words: 'blindfold speak microphone hidden talk' },

  { path: '/learn', hub: 'learn', label: 'Learn', componentKey: 'Learn', studyMode: 'courses',
    description: 'Your courses in order, books and master games', words: 'study courses lessons path' },
  { path: '/courses/:id', hub: 'learn', label: 'Course', componentKey: 'CourseView', studyMode: 'courses', board: true, dynamic: true,
    description: 'The lessons of one course' },
  { path: '/courses/:id/lessons/:lessonId', hub: 'learn', label: 'Lesson', componentKey: 'CourseView', studyMode: 'courses', board: true, dynamic: true,
    description: 'One lesson' },
  { path: '/books', hub: 'learn', label: 'Books', componentKey: 'Books', studyMode: 'books',
    description: 'Free chess books, read here', words: 'pdf reading shelf library' },
  { path: '/master-games', hub: 'learn', label: 'Master games', componentKey: 'Classics', studyMode: 'classics', board: true,
    description: 'Search 2.7 million games and play them through', words: 'classics famous grandmaster database' },

  { path: '/progress', hub: 'progress', label: 'Progress', componentKey: 'Progress', studyMode: 'stats',
    queryModes: [{ param: 's', values: { ask: 'ask' } }],
    description: 'Rating, where your points go, clock use and study time', words: 'stats statistics dashboard' },
  { path: '/progress/ratings', hub: 'progress', label: 'Ratings', componentKey: 'Ratings', studyMode: 'stats',
    description: 'Your rating in every kind of training, and how it moved', words: 'rating elo level glicko strength weakest strongest theme puzzle endgame rush' },

  { path: '/settings', hub: 'settings', label: 'Settings', componentKey: 'Settings', studyMode: null,
    description: 'Board, sound, puzzles, sync, the Coach and your data', words: 'preferences options' },
];

export const ROUTES: readonly RouteEntry[] = ALL_ROUTES.filter((r) => !(edition.absent as string[]).includes(r.path));

export const PROGRESS_SECTIONS: ReadonlyArray<{ id: string; label: string; words: string }> = [
  { id: 'rating', label: 'Rating', words: 'elo rapid blitz glicko strength graph' },
  { id: 'points', label: 'Points', words: 'where points go leaks weaknesses lose losing' },
  { id: 'time', label: 'Time', words: 'clock time use time trouble pace' },
  { id: 'study', label: 'Study', words: 'study time hours calendar activity sessions' },
  { id: 'ask', label: 'Ask', words: 'ask about my chess question coach' },
];

export const PROGRESS_OLD: Readonly<Record<string, string>> = { leaks: 'points', model: 'study' };

export interface LegacyRedirect { from: string; to: string }

export const LEGACY_REDIRECTS: readonly LegacyRedirect[] = [
  { from: '/today', to: '/' },
  { from: '/session/:id', to: '/progress?s=study' },

  { from: '/dashboard', to: '/progress?s=rating' },
  { from: '/studytime', to: '/progress?s=study' },
  { from: '/timeuse', to: '/progress?s=time' },
  { from: '/transfer', to: '/progress?s=study' },
  { from: '/ask', to: '/progress?s=ask' },
  { from: '/stats', to: '/progress' },

  { from: '/import', to: '/games?import=1' },
  { from: '/analysis', to: '/games/board' },
  { from: '/scout', to: '/games' },
  { from: '/library', to: '/games' },

  { from: '/puzzles/drill', to: '/puzzles/mistakes' },
  { from: '/review', to: '/puzzles/mistakes' },
  { from: '/safecheck', to: '/puzzles/two-moves' },
  { from: '/deepcalc', to: '/puzzles/calculation' },
  { from: '/blind', to: '/puzzles/blindfold' },
  { from: '/puzzles/blind', to: '/puzzles/blindfold' },
  { from: '/woodpecker', to: '/puzzles/repeat' },
  { from: '/rush', to: '/puzzles/rush' },
  { from: '/vision', to: '/puzzles/vision' },
  { from: '/repertoire', to: '/openings' },
  { from: '/nemesis', to: '/openings?s=problems' },

  { from: '/coach', to: '/play/spar' },
  { from: '/play/coach', to: '/play/spar' },
  { from: '/voice-chess', to: '/play/voice' },

  { from: '/courses', to: '/learn' },
  { from: '/study', to: '/learn' },
  { from: '/classics', to: '/master-games' },
];

export interface Place { label: string; to: string; hint: string; hub: HubId; group?: TrainGroup | 'practical'; words?: string }

export const ENDGAME_FAMILIES: ReadonlyArray<{ id: string; label: string; hint: string; words?: string }> = [
  { id: 'mixed', label: 'Mixed endings', hint: 'All kinds, shuffled', words: 'random' },
  { id: 'lucena', label: 'Lucena', hint: 'Rook and pawn: build the bridge and win', words: 'rook endgame bridge win' },
  { id: 'philidor', label: 'Philidor', hint: 'Rook against rook and pawn: hold the draw', words: 'rook endgame third rank draw' },
  { id: 'rook-v-pawn', label: 'Rook against a pawn', hint: 'Stop the passed pawn', words: 'rook endgame' },
  { id: 'opposition', label: 'Opposition', hint: 'King and pawn: win the key squares', words: 'king pawn endgame' },
  { id: 'shouldering', label: 'Shouldering', hint: 'King and pawn: keep the other king away', words: 'king pawn endgame' },
];

export const PRACTICAL_DECKS: ReadonlyArray<{ id: string; label: string; hint: string; words?: string }> = [
  { id: 'wins', label: 'Wins you let slip', hint: 'Winning endings from your own games', words: 'my endgames own thrown' },
  { id: 'draws', label: 'Draws you let slip', hint: 'Endings you could have held', words: 'my endgames own thrown' },
  { id: 'convert', label: 'Convert an advantage', hint: 'You were winning. Win it against Stockfish', words: 'winning conversion advantage technique' },
  { id: 'master', label: 'Master endings', hint: 'Endgame puzzles from games between titled players', words: 'grandmaster endgame' },
];

export const PLACES: readonly Place[] = [
  { label: 'Friends', to: '/games?kind=friends', hint: 'Unrated games against people', hub: 'games', words: 'friend friendly casual unrated' },
  { label: 'Bots', to: '/games?kind=bots', hint: 'Games against computers', hub: 'games', words: 'bot computer engine spar' },
  { label: 'Import', to: '/games?import=1', hint: 'Paste a PGN, a link or a bot game', hub: 'games', words: 'import games pgn paste upload add lichess link' },
  ...ENDGAME_FAMILIES.map((f) => ({ label: f.label, to: `/endgames/${f.id}`, hint: f.hint, hub: 'train' as HubId, group: 'endgames' as const, words: f.words })),
  ...PRACTICAL_DECKS.map((f) => ({ label: f.label, to: `/endgames/${f.id}`, hint: f.hint, hub: 'train' as HubId, group: 'practical' as const, words: f.words })),
  { label: 'Endgame puzzles', to: '/puzzles?theme=endgame', hint: 'Lichess puzzles from endings, with a rating of their own', hub: 'train', group: 'endgames', words: 'endings tactics rated' },
  { label: 'My lines', to: '/openings?s=lines', hint: 'Every line you drill, on a board', hub: 'train', group: 'openings', words: 'repertoire tree browse' },
  { label: 'Problem lines', to: '/openings?s=problems', hint: 'The openings that beat you', hub: 'train', group: 'openings', words: 'nemesis worst openings' },
  { label: 'Where you left your lines', to: '/openings?s=left', hint: 'Games where you played another move', hub: 'train', group: 'openings', words: 'deviations departures' },
  ...PROGRESS_SECTIONS.map((s) => ({ label: s.label, to: `/progress?s=${s.id}`, hint: 'On Progress', hub: 'progress' as HubId, words: s.words })),
];

const clean = (pathname: string): string => {
  const p = (pathname || '/').split(/[?#]/)[0].replace(/\/+$/, '');
  return p || '/';
};

export function matchPattern(pattern: string, pathname: string): boolean {
  const a = clean(pattern).split('/');
  const b = clean(pathname).split('/');
  if (a.length !== b.length) return false;
  return a.every((seg, i) => (seg.startsWith(':') ? b[i].length > 0 : seg === b[i]));
}

export function routeFor(pathname: string): RouteEntry | undefined {
  const p = clean(pathname);
  return ROUTES.find((r) => !r.path.includes(':') && r.path === p) ?? ROUTES.find((r) => r.path.includes(':') && matchPattern(r.path, p));
}

export function legacyFor(pathname: string): LegacyRedirect | undefined {
  const p = clean(pathname);
  return LEGACY_REDIRECTS.find((r) => matchPattern(r.from, p));
}

export function redirectTarget(to: string, search = '', hash = ''): string {
  const [targetPath, targetQuery = ''] = to.split('?');
  const merged = new URLSearchParams(targetQuery);
  const old = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
  for (const [k, v] of old) if (!merged.has(k)) merged.append(k, v);
  const q = merged.toString();
  const h = hash && hash !== '#' ? (hash.startsWith('#') ? hash : `#${hash}`) : '';
  return `${targetPath}${q ? `?${q}` : ''}${h}`;
}

export function resolvePath(url: string): string | null {
  const [beforeHash, hash = ''] = url.split('#');
  const [pathname, search = ''] = beforeHash.split('?');
  if (routeFor(pathname)) return url;
  const legacy = legacyFor(pathname);
  if (!legacy) return null;
  const target = redirectTarget(legacy.to, search, hash ? `#${hash}` : '');
  return routeFor(target.split(/[?#]/)[0]) ? target : null;
}

export const pathOf = (key: ComponentKey): string => ROUTES.find((r) => r.componentKey === key && !r.path.includes(':'))!.path;

export const hasPage = (key: ComponentKey): boolean => ROUTES.some((r) => r.componentKey === key);
export const hubById = (id: HubId): Hub => HUBS.find((h) => h.id === id)!;

export function hubOf(pathname: string): HubId | undefined {
  const r = routeFor(pathname);
  if (r) return r.hub;
  const legacy = legacyFor(pathname);
  return legacy ? routeFor(legacy.to.split('?')[0])?.hub : undefined;
}

export const NAV_HUBS: readonly Hub[] = HUBS.filter((h) => !h.gear);

export function hubPages(hub: HubId): RouteEntry[] {
  return ROUTES.filter((r) => r.hub === hub && !r.path.includes(':') && r.path !== hubById(hub).home);
}

export function placeFor(pathname: string): Place | undefined {
  const p = clean(pathname);
  return PLACES.find((x) => x.to === p);
}

export function trailFor(pathname: string): { hub: Hub; label: string | null } | null {
  const r = routeFor(pathname);
  if (!r) return null;
  const hub = hubById(r.hub);
  return { hub, label: r.path === hub.home ? null : placeFor(pathname)?.label ?? r.label };
}

export function studyModeFor(pathname: string, search = ''): StudyMode | null | undefined {
  const r = routeFor(pathname);
  if (!r) {

    const old = search ? legacyFor(pathname) : undefined;
    if (!old) return undefined;
    const to = new URL(redirectTarget(old.to, search), 'http://x');
    return studyModeFor(to.pathname, to.search);
  }
  if (r.queryModes && search) {
    const q = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    for (const m of r.queryModes) {
      const v = q.get(m.param);
      if (v != null && Object.hasOwn(m.values, v)) return m.values[v];
    }
  }
  return r.studyMode;
}
