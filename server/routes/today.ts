import { Router } from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, db, getMeta } from '../db/index';
import { addDays, localDate } from '../model/plandebt';
import { loadCourses } from '../model/session/context';
import { continueLesson, type PathV3, type StudyBookmark } from '../model/studypath';
import type { Course } from '../../shared/types';
import { doseStatus } from '../model/srs';
import { studySummary } from '../model/study';
import { keyMoments } from '../review/context';
import '../review/prewarm';
import { analysisQueue, maybeRefresh, status as lightStatus } from '../sync/light';
import { activeDays, activeInLast } from './plan';
import {
  composeToday, REVIEW_WINDOW_MS,
  type LessonState, type LossState, type MomentLite,
  type SyncState, type TodayPayload, type TodayState, type WeekState,
} from '../model/today';

const router = Router();

const MAX_MOMENT_LOSSES = 12;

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
     WHERE s.last_review IS NOT NULL AND m.game_id IN (SELECT value FROM json_each(?)) -- all kinds: ids of his losses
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

export function loadLosses(now: number): LossState[] {
  const since = Math.floor((now - REVIEW_WINDOW_MS) / 1000);
  const rows = db.prepare(`
    SELECT id, opp_name, time_class, end_time, analyzed FROM rated_games
     WHERE result = 'loss' AND time_class IN ('rapid', 'blitz')
       AND end_time >= ?
     ORDER BY end_time DESC LIMIT 60
  `).all(since) as Array<{ id: string; opp_name: string | null; time_class: string; end_time: number; analyzed: number }>;
  if (!rows.length) return [];
  const reviewed = reviewedIds();
  const drilled = fenced('drilled cards', () => drilledIds(rows.map((r) => r.id)), new Set<string>());
  const queued = new Set(fenced('analysis queue', () => analysisQueue(now, 200), []).filter((g) => g.tier === 1).map((g) => g.id));
  let budget = MAX_MOMENT_LOSSES;
  return rows.map((r) => {
    const isReviewed = reviewed.has(r.id) || drilled.has(r.id);
    const analysed = !!r.analyzed;
    let km: { moments: MomentLite[]; verified: boolean } = { moments: [], verified: false };
    if (analysed && !isReviewed && budget > 0) {
      budget--;
      km = fenced(`key moments ${r.id}`, () => momentsOf(r.id), km);
    }
    return {
      gameId: r.id, opponent: r.opp_name, timeClass: r.time_class, endTime: r.end_time,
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

export function loadLesson(): { lesson: LessonState | null; hasCourses: boolean } {
  const courses = loadCourses();
  if (!courses.length) return { lesson: null, hasCourses: false };
  let progress: Record<string, string[]> = {};
  try { progress = JSON.parse(getMeta('course_progress') ?? '{}'); } catch { progress = {}; }
  let bookmark: StudyBookmark | null = null;
  try { bookmark = JSON.parse(getMeta('course_bookmark') ?? 'null'); } catch { bookmark = null; }
  const state = (courseId: string, lessonId: string): LessonState | null => {
    const course = courses.find((c) => c.id === courseId);
    const i = course?.lessons.findIndex((l) => l.id === lessonId) ?? -1;
    if (!course || i < 0) return null;
    const lesson = course.lessons[i] as { id: string; title?: string };
    return {
      courseId: course.id, courseTitle: (course as { title?: string }).title ?? course.id,
      lessonId: lesson.id, lessonTitle: lesson.title ?? lesson.id, index: i + 1, total: course.lessons.length,
    };
  };
  const next = continueLesson(courses as unknown as Course[], progress, bookmark, readPathV3());
  if (next) return { lesson: state(next.courseId, next.lessonId), hasCourses: true };
  let log: Array<{ c: string; ts: number }> = [];
  try { log = JSON.parse(getMeta('course_study_log') ?? '[]'); } catch { log = []; }
  const order: string[] = [];
  for (const row of [...log].reverse()) if (row && typeof row.c === 'string' && !order.includes(row.c)) order.push(row.c);
  for (const id of Object.keys(progress)) if (!order.includes(id)) order.push(id);
  for (const id of order) {
    const course = courses.find((c) => c.id === id);
    if (!course || course.library || !course.lessons.length) continue;
    const done = new Set(progress[id] ?? []);
    const i = course.lessons.findIndex((l) => !done.has(l.id));
    if (i < 0) continue;
    return { lesson: state(course.id, course.lessons[i].id), hasCourses: true };
  }
  return { lesson: null, hasCourses: true };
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

function loadPuzzlesToday(now: number): { tried: number; solved: number } {
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  const row = db.prepare(`SELECT COUNT(*) tried, COALESCE(SUM(success), 0) solved FROM attempts WHERE track = 'standard' AND ts >= ?`)
    .get(midnight.getTime()) as { tried: number; solved: number };
  return { tried: Number(row.tried), solved: Number(row.solved) };
}

const NO_SYNC: SyncState = { active: false, mode: 'off', forcedOff: false, fetching: false, lastFetchTs: null, queuedAnalysis: 0, pausedReason: null };
const NO_WEEK: WeekState = { games: 0, wins: 0, reviewed: 0, puzzles: 0, studyMs: 0, todayStudyMs: 0 };

export function loadTodayState(now = Date.now()): TodayState {
  const lessonInfo = fenced('lesson', loadLesson, { lesson: null, hasCourses: false });
  const active = fenced('attendance', activeDays, new Set<string>());
  return {
    now,
    date: localDate(new Date(now)),
    losses: fenced('losses', () => loadLosses(now), []),
    sync: fenced('sync', loadSync, NO_SYNC),
    lesson: lessonInfo.lesson,
    hasCourses: lessonInfo.hasCourses,
    drillDue: fenced('drill dose', () => doseStatus().remainingToday, null),
    puzzlesToday: fenced('puzzles today', () => loadPuzzlesToday(now), { tried: 0, solved: 0 }),
    week: fenced('week', () => loadWeek(now), NO_WEEK),
    attendance: { active30: activeInLast(active, 30), active7: activeInLast(active, 7) },
  };
}

export function todayPayload(now = Date.now()): TodayPayload {
  return composeToday(loadTodayState(now));
}

router.get('/', (_req, res) => {

  fenced('maybeRefresh', () => maybeRefresh(), false);
  try {
    res.json(todayPayload());
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
