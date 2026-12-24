import { fmtStudyDuration } from '../../shared/study';
import { playerName } from '../../shared/identity';

const MIN = 60_000;
const HOUR = 60 * MIN;

export const REVIEW_WINDOW_MS = 72 * HOUR;

export const REVIEW_MIN_DROP = 0.15;

export const MINUTES_PER_MOMENT = 1.25;
export const CHESS_COM_PLAY = 'https://www.chess.com/play/online';

export interface MomentLite {
  fenBefore?: string;
  ply: number;
  moveNo: number;
  san: string;
  kind: 'mine' | 'missed';

  drop: number;
  esBefore: number;
  esAfter: number;
}

export interface LossState {
  gameId: string;
  opponent: string | null;
  timeClass: string;

  endTime: number;
  analysed: boolean;
  reviewed: boolean;

  queued: boolean;

  moments: MomentLite[];

  verified: boolean;
}

export interface SyncState {

  active: boolean;
  mode: 'light' | 'off' | 'legacy';
  forcedOff: boolean;
  fetching: boolean;
  lastFetchTs: number | null;
  queuedAnalysis: number;

  pausedReason: string | null;
}

export interface LessonState {
  courseId: string;
  courseTitle: string;
  lessonId: string;
  lessonTitle: string;

  index: number;
  total: number;
}

export interface WeekState {
  games: number;
  wins: number;
  reviewed: number;
  puzzles: number;
  studyMs: number;
  todayStudyMs: number;
}

export interface TodayState {
  now: number;
  date: string;
  losses: LossState[];
  sync: SyncState;
  lesson: LessonState | null;
  hasCourses: boolean;

  drillDue: number | null;
  puzzlesToday: { tried: number; solved: number };
  week: WeekState;
  attendance: { active30: number; active7: number };
}

export type NextKind = 'review' | 'analysing' | 'mistakes' | 'idle';

export type NextActionButton = { type: 'link'; label: string; to: string; external?: boolean };

export interface NextAction {
  kind: NextKind;
  title: string;
  detail: string | null;
  action: NextActionButton;
  progress: { done: number; total: number } | null;
  gameId: string | null;

  preview?: { fen: string; move: number; opponent: string; timeClass: string; when: string };

  moments: { count: number; verified: boolean; minutes: number; others: number } | null;
}

export interface SecondaryItem {
  kind: 'lesson' | 'study' | 'drill' | 'puzzles';
  label: string;
  title: string;
  detail: string;
  to: string;
}

export interface WeekItem { value: string; label: string }
export interface WeekLine { items: WeekItem[]; text: string }

export interface TodayPayload {
  generatedAt: number;
  date: string;
  greeting: string;
  attendance: { active30: number; active7: number };
  next: NextAction;
  secondary: SecondaryItem[];
  week: WeekLine;
  syncLine: string | null;
}

export function plural(n: number, word: string, many?: string): string {
  return `${n} ${n === 1 ? word : (many ?? `${word}s`)}`;
}

export function plainText(s: string): string {
  return s
    .replace(/(\d)\s*\u2013\s*(\d)/g, '$1 to $2')
    .replace(/([a-h][1-8])\u2013([a-h][1-8])/g, '$1 to $2')
    .replace(/\s*[\u2013\u2014]\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function shortTitle(s: string): string {
  const t = plainText(s);
  const i = t.indexOf(':');
  return i > 0 ? t.slice(0, i).trim() : t;
}

export function relativeWhen(endTimeSec: number, now: number): string {
  const ms = Math.max(0, now - endTimeSec * 1000);
  if (ms < HOUR) return `${Math.max(1, Math.floor(ms / MIN))} min ago`;
  if (ms < 24 * HOUR) return `${plural(Math.floor(ms / HOUR), 'hour')} ago`;
  return `${plural(Math.floor(ms / (24 * HOUR)), 'day')} ago`;
}

export function reviewMinutes(n: number): number {
  return Math.max(2, Math.ceil(n * MINUTES_PER_MOMENT));
}

export function greeting(hour: number): string {
  const part = hour < 5 ? 'Late night' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return playerName() ? `${part}, ${playerName()}` : part;
}

const biggest = (moments: MomentLite[]): MomentLite | null =>
  moments.reduce<MomentLite | null>((best, m) => (best === null || m.drop > best.drop ? m : best), null);

const pct = (x: number) => `${Math.round(Math.max(0, Math.min(1, x)) * 100)}%`;
const capitalised = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function reviewableLosses(state: Pick<TodayState, 'now' | 'losses'>): LossState[] {
  const since = state.now - REVIEW_WINDOW_MS;
  return state.losses
    .filter((l) => l.analysed && !l.reviewed && l.endTime * 1000 >= since)
    .map((l) => ({ l, top: biggest(l.moments) }))
    .filter((x): x is { l: LossState; top: MomentLite } => x.top !== null && x.top.drop >= REVIEW_MIN_DROP - 1e-9)
    .sort((a, b) => b.top.drop - a.top.drop || b.l.endTime - a.l.endTime || a.l.gameId.localeCompare(b.l.gameId))
    .map((x) => x.l);
}

export function queuedLosses(state: Pick<TodayState, 'now' | 'losses'>): { queued: LossState[]; analysed: number } {
  const since = state.now - REVIEW_WINDOW_MS;
  const recent = state.losses.filter((l) => l.endTime * 1000 >= since);
  const queued = recent.filter((l) => !l.analysed && l.queued).sort((a, b) => b.endTime - a.endTime || a.gameId.localeCompare(b.gameId));
  return { queued, analysed: recent.filter((l) => l.analysed).length };
}

const base = (kind: NextKind, title: string, detail: string | null, action: NextActionButton): NextAction => ({
  kind, title, detail, action, progress: null, gameId: null, moments: null,
});

function reviewCard(loss: LossState, others: number, now: number): NextAction {
  const n = loss.moments.length;
  const minutes = reviewMinutes(n);
  const who = loss.opponent ? plainText(loss.opponent) : 'your opponent';
  const title = `Review your loss vs ${who}: ${loss.verified ? '' : 'about '}${plural(n, 'key moment')}, about ${minutes} minutes`;
  const top = biggest(loss.moments);
  const parts = [`${capitalised(loss.timeClass)}, ${relativeWhen(loss.endTime, now)}.`];
  if (loss.verified && top) parts.push(`Biggest: move ${top.moveNo}, win chance ${pct(top.esBefore)} to ${pct(top.esAfter)}.`);
  else parts.push('Win chances show once the engine has rechecked each moment.');
  if (others > 0) parts.push(`${plural(others, 'more loss', 'more losses')} to review.`);
  const card = base('review', title, parts.join(' '), { type: 'link', label: 'Start review', to: `/games/${encodeURIComponent(loss.gameId)}` });
  card.gameId = loss.gameId;
  card.moments = { count: n, verified: loss.verified, minutes, others };
  const first = loss.moments[0];
  if (first?.fenBefore) card.preview = {
    fen: first.fenBefore, move: first.moveNo, opponent: who,
    timeClass: capitalised(loss.timeClass), when: relativeWhen(loss.endTime, now),
  };
  return card;
}

function analysingCard(queued: LossState[], analysed: number, sync: SyncState): NextAction {
  const n = queued.length;
  const newest = queued[0];
  const to = `/games/${encodeURIComponent(newest.gameId)}`;
  if (!sync.active) {
    const title = n === 1 ? 'Your newest loss is not analysed yet' : `Your ${n} newest losses are not analysed yet`;
    const card = base('analysing', title,
      `Sync is off, so nothing analyses ${n === 1 ? 'it' : 'them'} by itself. Open ${n === 1 ? 'it' : 'one'} to analyse it now.`,
      { type: 'link', label: 'Open your newest loss', to });
    card.gameId = newest.gameId;
    card.progress = { done: analysed, total: analysed + n };
    return card;
  }
  const title = n === 1 ? 'Analysing your newest loss' : `Analysing your ${n} newest losses`;
  const parts = [`${analysed} of ${analysed + n} analysed. The review shows up here when one is ready.`];
  if (sync.pausedReason) parts.push(`Paused for now: ${plainText(sync.pausedReason)}`);
  const card = base('analysing', title, parts.join(' '), { type: 'link', label: 'Open your newest loss', to });
  card.gameId = newest.gameId;
  card.progress = { done: analysed, total: analysed + n };
  return card;
}

function mistakesCard(due: number): NextAction {
  return base('mistakes', `${plural(due, 'position')} from your own games`,
    'You went wrong here once. Find the better move now.',
    { type: 'link', label: 'Go over your mistakes', to: '/puzzles/mistakes' });
}

function idleCard(): NextAction {
  return base('idle', 'Play a rated game',
    'Nothing is waiting for you here. Your next loss shows up here to review.',
    { type: 'link', label: 'Play on chess.com', to: CHESS_COM_PLAY, external: true });
}

export function pickNextAction(state: TodayState): NextAction {
  const reviewable = reviewableLosses(state);
  if (reviewable.length) return reviewCard(reviewable[0], reviewable.length - 1, state.now);

  const { queued, analysed } = queuedLosses(state);
  if (queued.length) return analysingCard(queued, analysed, state.sync);

  if (state.drillDue) return mistakesCard(state.drillDue);
  return idleCard();
}

export function secondaryItems(state: TodayState): SecondaryItem[] {
  const out: SecondaryItem[] = [];
  const l = state.lesson;
  if (l) {
    out.push({
      kind: 'lesson', label: 'Continue', title: shortTitle(l.courseTitle),
      detail: `Lesson ${l.index} of ${l.total}: ${shortTitle(l.lessonTitle)}`,
      to: `/courses/${encodeURIComponent(l.courseId)}?lesson=${encodeURIComponent(l.lessonId)}`,
    });
  } else if (state.hasCourses) {
    out.push({ kind: 'study', label: 'Study', title: 'Your courses', detail: 'Start the first one', to: '/learn' });
  }
  const due = state.drillDue;
  out.push({
    kind: 'drill', label: 'Train', title: 'My mistakes',
    detail: due === null ? 'Positions from your own games' : due > 0 ? `${plural(due, 'position')} for today` : 'Nothing left for today',
    to: '/puzzles/mistakes',
  });
  const p = state.puzzlesToday;
  out.push({
    kind: 'puzzles', label: 'Train', title: 'Puzzles',
    detail: p.tried > 0 ? `${p.solved} of ${p.tried} solved today` : 'At your level',
    to: '/puzzles?pool=new',
  });
  return out;
}

export function weekLine(w: WeekState): WeekLine {
  const study = w.studyMs >= MIN ? fmtStudyDuration(w.studyMs) : '0 min';
  const items: WeekItem[] = [
    { value: String(w.games), label: w.games === 1 ? 'game' : 'games' },
    { value: String(w.wins), label: w.wins === 1 ? 'win' : 'wins' },
    { value: String(w.reviewed), label: 'reviewed' },
    { value: String(w.puzzles), label: w.puzzles === 1 ? 'puzzle' : 'puzzles' },
    { value: study, label: 'study' },
  ];
  const today = w.todayStudyMs >= MIN ? ` (${fmtStudyDuration(w.todayStudyMs)} today)` : '';
  const text = `Last 7 days: ${plural(w.games, 'game')} (${plural(w.wins, 'win')}), ${w.reviewed} reviewed, `
    + `${plural(w.puzzles, 'puzzle')}, ${study} of study${today}.`;
  return { items, text };
}

export function syncLine(sync: SyncState, now: number): string | null {
  if (sync.forcedOff) return 'Sync is switched off on this server.';
  if (sync.mode === 'off') return 'Automatic sync is off. Sync now on Games still works.';
  if (sync.fetching) return 'Fetching your new games now.';
  if (sync.lastFetchTs === null) return null;
  const ago = relativeWhen(Math.floor(sync.lastFetchTs / 1000), now);
  const q = sync.queuedAnalysis;
  return `Games synced ${ago}${q > 0 ? `, ${q} waiting for analysis` : ''}.`;
}

export function composeToday(state: TodayState): TodayPayload {
  return {
    generatedAt: state.now,
    date: state.date,
    greeting: greeting(new Date(state.now).getHours()),
    attendance: state.attendance,
    next: pickNextAction(state),
    secondary: secondaryItems(state),
    week: weekLine(state.week),
    syncLine: syncLine(state.sync, state.now),
  };
}
