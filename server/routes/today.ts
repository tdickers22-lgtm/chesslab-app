import { Router, type Response } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, db, getMeta, setMeta } from '../db/index';
import { activeDays, activeInLast, addDays, localDate } from '../model/days';
import { bookmarkNow, currentLesson, lessonNow, progressNow, type PathV3, type StudyBookmark } from '../model/studypath';
import { loadCourses, studyLog } from './courses';
import { doseStatus } from '../model/srs';
import { studySummary } from '../model/study';
import { gameRatings } from '../model/gameRatings';
import { keyMoments } from '../review/context';
import '../review/prewarm';
import { analysisQueue, maybeRefresh, status as lightStatus } from '../sync/light';
import { countOpeningsDue } from '../repertoire/deck';
import { lessonTurn, makePlan, parsePlan, planView, PLAN_MINUTES, type DayPlan, type DidToday, type Done, type PlanMinutes, type PlanView } from '../model/plan';
import {
  composeToday, REVIEW_WINDOW_MS,
  type GameState, type LessonState, type MomentLite,
  type SyncState, type TodayPayload, type TodayState, type WeekState,
} from '../model/today';

const router = Router();

const MAX_MOMENT_GAMES = 12;

function fenced<T>(label: string, fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch (err) {
    console.warn(`[today] ${label}: ${(err as Error).message}`);
    return fallback;
  }
}

function reviewedIds(): Set<string> {
  try {
    const v = JSON.parse(getMeta('reviewed_games') || '[]');
    return new Set(Array.isArray(v) ? v.map(String) : []);
  } catch { return new Set(); }
}

function drilledIds(ids: string[]): Set<string> {
  if (!ids.length) return new Set();
  const rows = db.prepare(`
    SELECT DISTINCT m.game_id id FROM counted_mistakes m
      JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
     WHERE s.last_review IS NOT NULL AND m.game_id IN (SELECT value FROM json_each(?)) -- all kinds: ids of his rated games
  `).all(JSON.stringify(ids)) as Array<{ id: string }>;
  return new Set(rows.map((r) => r.id));
}

function momentsOf(gameId: string): { moments: MomentLite[]; verified: boolean } {
  const km = keyMoments(gameId);
  return {
    verified: km.verified,
    moments: km.moments.map((m) => ({
      ply: m.ply, moveNo: m.moveNo, fenBefore: m.fenBefore, san: m.san, kind: m.kind, drop: m.drop, esBefore: m.esBefore, esAfter: m.esAfter,
    })),
  };
}

export function loadGames(now: number): GameState[] {
  const since = Math.floor((now - REVIEW_WINDOW_MS) / 1000);
  const rows = db.prepare(`
    SELECT id, opp_name, time_class, end_time, analyzed, result FROM rated_games
     WHERE time_class IN ('rapid', 'blitz') AND end_time >= ?
     ORDER BY CASE result WHEN 'loss' THEN 0 WHEN 'draw' THEN 1 ELSE 2 END, end_time DESC LIMIT 120
  `).all(since) as Array<{ id: string; opp_name: string | null; time_class: string; end_time: number; analyzed: number; result: string }>;
  if (!rows.length) return [];
  const reviewed = reviewedIds();
  const drilled = fenced('drilled cards', () => drilledIds(rows.map((r) => r.id)), new Set<string>());
  const queued = new Set(fenced('analysis queue', () => analysisQueue(now, 200), []).filter((g) => g.tier === 1).map((g) => g.id));
  let budget = MAX_MOMENT_GAMES;
  return rows.map((r) => {
    const isReviewed = reviewed.has(r.id) || drilled.has(r.id);
    const analysed = !!r.analyzed;
    let km: { moments: MomentLite[]; verified: boolean } = { moments: [], verified: false };
    if (analysed && !isReviewed && budget > 0) {
      budget--;
      km = fenced(`key moments ${r.id}`, () => momentsOf(r.id), km);
    }
    return {
      gameId: r.id, result: r.result === 'loss' || r.result === 'win' ? r.result : 'draw',
      opponent: r.opp_name, timeClass: r.time_class, endTime: r.end_time,
      analysed, reviewed: isReviewed, queued: !analysed && queued.has(r.id), ...km,
    };
  });
}

export function loadSync(): SyncState {
  const l = lightStatus();
  return {
    active: l.mode === 'light' && !l.forcedOff,
    mode: l.mode, forcedOff: l.forcedOff, fetching: l.fetching,
    lastFetchTs: l.lastFetchTs, queuedAnalysis: l.queuedAnalysis, pausedReason: l.lastSkipReason,
  };
}

function readPathV3(): PathV3 | null {
  try { return JSON.parse(readFileSync(path.join(DATA_DIR, 'course_sources', 'path-v3.json'), 'utf8')) as PathV3; } catch { return null; }
}

function readBookmark(): StudyBookmark | null {
  try { return bookmarkNow(loadCourses(), JSON.parse(getMeta('course_bookmark') ?? 'null')); } catch { return null; }
}
function readProgress(): Record<string, string[]> {
  try { return progressNow(loadCourses(), JSON.parse(getMeta('course_progress') ?? '{}') ?? {}); } catch { return {}; }
}

export function loadLesson(): { lesson: LessonState | null; hasCourses: boolean } {
  const courses = loadCourses();
  const at = currentLesson(courses, readProgress(), readBookmark(), readPathV3(), studyLog());
  const course = courses.find((c) => c.id === at?.courseId), i = course?.lessons.findIndex((l) => l.id === at!.lessonId) ?? -1;
  return {
    lesson: course && i >= 0 ? { courseId: course.id, courseTitle: course.title ?? course.id, lessonId: course.lessons[i].id, lessonTitle: course.lessons[i].title ?? course.lessons[i].id, index: i + 1, total: course.lessons.length } : null,
    hasCourses: courses.length > 0,
  };
}

const count = (sql: string, ...args: unknown[]): number =>
  Number((db.prepare(sql).get(...(args as never[])) as { c: number | null }).c ?? 0);

export function loadWeek(now: number): WeekState {
  const today = localDate(new Date(now));
  const fromDate = addDays(today, -6);
  const [y, m, d] = fromDate.split('-').map(Number);
  const fromMs = new Date(y, m - 1, d).getTime();
  const fromSec = Math.floor(fromMs / 1000);
  const games = db.prepare(`
    SELECT id, result FROM rated_games
     WHERE end_time >= ?
  `).all(fromSec) as Array<{ id: string; result: string }>;
  const reviewed = reviewedIds();
  const drilled = fenced('drilled cards', () => drilledIds(games.map((g) => g.id)), new Set<string>());
  const study = fenced('study time', () => studySummary({ range: '7d', now }).totals, null);
  return {
    games: games.length,
    wins: games.filter((g) => g.result === 'win').length,
    reviewed: games.filter((g) => reviewed.has(g.id) || drilled.has(g.id)).length,
    puzzles: fenced('puzzles', () => count('SELECT COUNT(*) c FROM attempts WHERE ts >= ?', fromMs), 0),
    studyMs: study?.d7.trackedMs ?? 0,
    todayStudyMs: study?.today.trackedMs ?? 0,
  };
}

const midnight = (now: number): number => new Date(now).setHours(0, 0, 0, 0);
const tried = (d: Done): { tried: number; solved: number } => ({ tried: d.n, solved: d.right ?? 0 });

const since = {
  row: (sql: string, ...args: unknown[]): Done => { const r = db.prepare(sql).get(...(args as never[])) as { n: number; ok: number | null }; return { n: Number(r.n), right: Number(r.ok ?? 0) }; },
  puzzles: (ts: number): Done => since.row(`SELECT COUNT(*) n, SUM(success) ok FROM attempts WHERE track = 'standard' AND ts >= ?`, ts),
  endgames: (ts: number): Done => since.row('SELECT COUNT(*) n, SUM(ok) ok FROM endgame_attempts WHERE first = 1 AND ts >= ?', ts),
  cards: (ts: number, kind: string): Done => since.row('SELECT COUNT(*) n, SUM(pass) ok FROM card_reviews WHERE first = 1 AND kind = ? AND ts >= ?', kind, ts),
};
const NONE: Done = { n: 0, right: 0 };

const NO_SYNC: SyncState = { active: false, mode: 'off', forcedOff: false, fetching: false, lastFetchTs: null, queuedAnalysis: 0, pausedReason: null };
const NO_WEEK: WeekState = { games: 0, wins: 0, reviewed: 0, puzzles: 0, studyMs: 0, todayStudyMs: 0 };

export function loadTodayState(now = Date.now()): TodayState {
  const lessonInfo = fenced('lesson', loadLesson, { lesson: null, hasCourses: false });
  const active = fenced('attendance', activeDays, new Set<string>());
  return {
    now,
    date: localDate(new Date(now)),
    games: fenced('games', () => loadGames(now), []),
    sync: fenced('sync', loadSync, NO_SYNC),
    lesson: lessonInfo.lesson,
    hasCourses: lessonInfo.hasCourses,
    drillDue: fenced('drill dose', () => doseStatus().remainingToday, null),
    endgames: {
      due: fenced('endings due', () => count('SELECT COUNT(*) c FROM endgame_items WHERE due IS NOT NULL AND due <= ?', now), 0),
      ...tried(fenced('endings today', () => since.endgames(midnight(now)), NONE)),
    },
    openingsDue: fenced('openings due', () => countOpeningsDue(now), 0),
    puzzlesToday: tried(fenced('puzzles today', () => since.puzzles(midnight(now)), NONE)),
    ratings: fenced('ratings', () => gameRatings(now), []),
    week: fenced('week', () => loadWeek(now), NO_WEEK),
    attendance: { active30: activeInLast(active, 30), active7: activeInLast(active, 7) },
  };
}

const readPlan = (): DayPlan | null => parsePlan(getMeta('day_plan') ?? null);

function stepIn(l: { courseId: string; lessonId: string } | null | undefined): number {
  const b = readBookmark();
  return l && b && b.courseId === l.courseId && b.lessonId === l.lessonId && typeof b.step === 'number' ? b.step : 0;
}

function didSince(plan: DayPlan): DidToday {
  const ids = plan.blocks.flatMap((b) => b.games?.map((g) => g.id) ?? []), had = plan.blocks.find((b) => b.lesson)?.lesson, all = reviewedIds();
  const lesson = had && { ...had, ...lessonNow(loadCourses(), had.courseId, had.lessonId) };
  const drilled = fenced('drilled cards', () => drilledIds(ids), new Set<string>());
  return {
    reviewed: new Set(ids.filter((id) => all.has(id) || drilled.has(id))),
    mistakes: fenced('mistakes since', () => since.cards(plan.ts, 'mistake'), NONE),
    openings: fenced('openings since', () => since.cards(plan.ts, 'opening'), NONE),
    endgames: fenced('endings since', () => since.endgames(plan.ts), NONE),
    puzzles: fenced('puzzles since', () => since.puzzles(plan.ts), NONE),
    lesson: { steps: Math.max(0, stepIn(lesson) - (lesson?.step ?? 0)), finished: !!lesson && !!readProgress()[lesson.courseId]?.includes(lesson.lessonId) },
  };
}

export function loadPlan(date: string): PlanView | null {
  const plan = readPlan();
  return plan && plan.date === date && plan.blocks.length ? planView(plan, didSince(plan), date) : null;
}

export function startPlan(minutes: PlanMinutes, now = Date.now()): void {
  const state = loadTodayState(now);
  setMeta('day_plan', JSON.stringify(makePlan({ ...state, step: stepIn(state.lesson) }, minutes, lessonTurn(readPlan(), state.date))));
}

export function stopPlan(): void {
  const plan = readPlan();
  if (plan) setMeta('day_plan', JSON.stringify({ ...plan, blocks: [] }));
}

export function todayPayload(now = Date.now()): TodayPayload {
  const state = loadTodayState(now);
  return composeToday(state, fenced('plan', () => loadPlan(state.date), null));
}

const answer = (res: Response): void => {
  try { res.json(todayPayload()); } catch (err) { res.status(500).json({ error: (err as Error).message }); }
};

router.get('/', (_req, res) => {

  fenced('maybeRefresh', () => maybeRefresh(), false);
  answer(res);
});

router.post('/plan', (req, res) => {
  const minutes = PLAN_MINUTES.find((m) => m === req.body?.minutes);
  if (!minutes) { res.status(400).json({ error: 'A plan is 15, 30 or 60 minutes.' }); return; }
  startPlan(minutes);
  answer(res);
});
router.delete('/plan', (_req, res) => { stopPlan(); answer(res); });

export default router;
