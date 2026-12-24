export const STUDY_TZ = 'America/Toronto';

export const STUDY_MODES = [
  'puzzles', 'rush', 'blind', 'vision', 'drill', 'woodpecker', 'safecheck', 'deepcalc', 'endgames',
  'coach', 'nemesis', 'scout',
  'courses', 'classics', 'books', 'repertoire', 'ask',
  'games', 'analysis',
  'plan', 'stats',
  'voice', 'chances', 'defend', 'tactic', 'guess',
  'other',
] as const;
export type StudyMode = typeof STUDY_MODES[number];
const MODE_SET: ReadonlySet<string> = new Set(STUDY_MODES);
export const isStudyMode = (m: unknown): m is StudyMode => typeof m === 'string' && MODE_SET.has(m);

export type StudyGroup = 'train' | 'play' | 'study' | 'games' | 'other';
export const MODE_GROUP: Record<StudyMode, StudyGroup> = {
  puzzles: 'train', rush: 'train', blind: 'train', vision: 'train', drill: 'train', woodpecker: 'train',
  safecheck: 'train', deepcalc: 'train', endgames: 'train',
  chances: 'train', defend: 'train', tactic: 'train', guess: 'train',
  nemesis: 'train', repertoire: 'train', scout: 'study',
  coach: 'play', voice: 'play',
  courses: 'study', classics: 'study', books: 'study',
  games: 'games', analysis: 'games',
  ask: 'other', plan: 'other', stats: 'other', other: 'other',
};
export const GROUP_LABEL: Record<StudyGroup, string> = {
  train: 'Train', play: 'Play', study: 'Learn', games: 'Games', other: 'Today and Progress',
};

export const MODE_LABEL: Record<StudyMode, string> = {
  puzzles: 'Puzzles', rush: 'Rush', blind: 'Blindfold', vision: 'Board vision', drill: 'My mistakes',
  woodpecker: 'Repeat set', safecheck: 'Two moves', deepcalc: 'Calculation', endgames: 'Endgames',
  chances: 'Chances missed', defend: 'Defend', tactic: 'Is there a tactic?', guess: 'Guess the move',
  coach: 'Spar', voice: 'Voice chess', nemesis: 'Problem lines', scout: 'Scout', courses: 'Courses', classics: 'Master games', books: 'Books',
  repertoire: 'Openings', ask: 'Ask', games: 'Games', analysis: 'Analysis board',
  plan: 'Today', stats: 'Progress', other: 'Other',
};

export const THINKING_MODES: ReadonlySet<StudyMode> = new Set<StudyMode>(
  ['puzzles', 'rush', 'blind', 'vision', 'drill', 'woodpecker', 'safecheck', 'deepcalc', 'endgames', 'analysis',
   'chances', 'defend', 'tactic', 'guess', 'voice']);

export type StudyDevice = 'mac' | 'phone-full' | 'phone-pocket' | 'web';
export const STUDY_DEVICES: readonly StudyDevice[] = ['mac', 'phone-full', 'phone-pocket', 'web'];
export const DEVICE_LABEL: Record<StudyDevice | 'unknown', string> = {
  mac: 'Mac', 'phone-full': 'Phone', 'phone-pocket': 'Phone, Pocket', web: 'Other browser', unknown: 'Not known',
};

export const IDLE_MS = 5 * 60_000;
export const THINKING_IDLE_MS = 15 * 60_000;
export const BUSY_IDLE_MS = 20 * 60_000;
export const TAIL_MS = 60_000;
export const ARM_BACKDATE_MS = 60_000;
export const SESSION_GAP_MS = 10 * 60_000;
export const SEGMENT_ROLL_MS = 60 * 60_000;
export const MAX_SEGMENT_MS = 6 * 3_600_000;
export const MAX_SEGMENT_AGE_MS = 60 * 86_400_000;
export const FUTURE_SKEW_MS = 2 * 60_000;
export const TICK_MS = 5_000;
export const SUSPEND_GAP_MS = 30_000;
export const HEARTBEAT_MS = 60_000;
export const POCKET_HEARTBEAT_MS = 30_000;
export const INGEST_MAX_ITEMS = 1000;
export const SEND_MAX_ITEMS = 100;
export const DAY_COUNTS_MS = 60_000;

const ROUTES: Array<[string, StudyMode | null]> = [
  ['/', 'plan'], ['/today', 'plan'], ['/session', 'plan'],
  ['/play', null], ['/play/spar', 'coach'], ['/play/coach', 'coach'], ['/play/voice', 'voice'], ['/voice-chess', 'voice'],
  ['/coach', 'coach'], ['/nemesis', 'nemesis'], ['/scout', 'scout'],
  ['/puzzles', 'puzzles'], ['/puzzles/rush', 'rush'], ['/puzzles/blind', 'blind'],
  ['/puzzles/vision', 'vision'], ['/puzzles/drill', 'drill'], ['/puzzles/mistakes', 'drill'], ['/puzzles/blindfold', 'blind'],
  ['/puzzles/chances', 'chances'], ['/puzzles/defend', 'defend'], ['/puzzles/two-moves', 'safecheck'], ['/puzzles/tactic-or-not', 'tactic'],
  ['/puzzles/calculation', 'deepcalc'], ['/puzzles/repeat', 'woodpecker'], ['/puzzles/guess', 'guess'],
  ['/woodpecker', 'woodpecker'], ['/safecheck', 'safecheck'], ['/deepcalc', 'deepcalc'], ['/endgames', 'endgames'],
  ['/learn', 'courses'], ['/courses', 'courses'], ['/classics', 'classics'], ['/master-games', 'classics'], ['/books', 'books'],
  ['/openings', 'repertoire'], ['/repertoire', 'repertoire'],
  ['/games', 'games'], ['/games/board', 'analysis'], ['/analysis', 'analysis'], ['/import', null],
  ['/dashboard', 'stats'], ['/progress', 'stats'], ['/timeuse', 'stats'], ['/transfer', 'stats'], ['/studytime', 'stats'],
  ['/ask', 'ask'], ['/settings', null],

  ['/rush', 'rush'], ['/blind', 'blind'], ['/vision', 'vision'], ['/review', 'drill'],

  ['/train', null], ['/study', null], ['/library', null], ['/stats', null],
];

const owns = (prefix: string, path: string) =>
  prefix === '/' ? path === '/' : path === prefix || path.startsWith(prefix + '/');

export function routeMode(pathname: string): StudyMode | null {
  const path = (pathname || '/').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  let best: [string, StudyMode | null] | null = null;
  for (const r of ROUTES) {
    if (owns(r[0], path) && (!best || r[0].length > best[0].length)) best = r;
  }
  return best ? best[1] : null;
}

export const POCKET_TAB_MODE: Record<string, StudyMode> = {
  home: 'plan', puzzles: 'puzzles', review: 'drill', history: 'stats',
};

export interface StudySegmentIn {
  clientId: string;
  mode: string;
  route?: string;
  start: number;
  end: number;
}

export interface StudySegmentsBody {
  device: StudyDevice | string;
  sim?: boolean;
  segments: StudySegmentIn[];
}

export type StudyItemStatus = 'ok' | 'duplicate' | 'rejected' | 'error';
export interface StudyItemOut { clientId: string; status: StudyItemStatus; error?: string; start?: number; end?: number }
export interface StudySegmentsResponse { serverTime: number; results: StudyItemOut[] }

export interface StudySplit { trackedMs: number; estimatedMs: number }
export type StudyRange = '7d' | '30d' | '90d' | 'all';
export const STUDY_RANGES: readonly StudyRange[] = ['7d', '30d', '90d', 'all'];

export interface StudySessionRow {
  start: number; end: number; activeMs: number;
  date: string; startLocal: string; endLocal: string;
  modes: Array<{ mode: StudyMode; ms: number }>;
  devices: Array<StudyDevice | 'unknown'>;
  estimated: boolean;
}

export interface StudySummary {
  tz: string;
  now: number;
  today: string;
  trackingSince: number | null;
  range: StudyRange;
  totals: { today: StudySplit; d7: StudySplit; d30: StudySplit; all: StudySplit };
  daily: Array<{ date: string } & StudySplit>;
  heatmap: { tracked: number[][]; estimated: number[][] };
  byMode: Array<{ mode: StudyMode; group: StudyGroup } & StudySplit>;
  byDevice: Array<{ device: StudyDevice | 'unknown' } & StudySplit>;
  sessions: StudySessionRow[];

  daysLast30: number;
  segments: number;
}

export interface StudyToday {
  date: string;
  trackedMs: number;
  estimatedMs: number;
  sessions: number;
  lastEnd: number | null;
}

export function fmtStudyDuration(ms: number): string {
  const min = Math.floor(Math.max(0, ms) / 60_000);
  if (min < 1) return '< 1 min';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h >= 100) return `${h} h`;
  return `${h} h ${String(min % 60).padStart(2, '0')} min`;
}
