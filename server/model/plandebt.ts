import { db, getMeta, setMeta } from '../db/index';

export type PlanKind = 'drill' | 'puzzles' | 'coach' | 'repertoire' | 'review' | 'study' | 'play';

export interface AskItem {
  kind: PlanKind;
  minutes: number;
  count?: number;
  ref?: string;
}
export interface DayAsk { target: number; items: AskItem[] }

export function localDate(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  return localDate(new Date(y, m - 1, d + n));
}

export interface DayActivity {
  drills: number;
  puzzles: number;
  puzzlesSolved: number;
  coach: number;
  games: number;
  lessons: number;
  exams: number;
}

const one = (sql: string, ...args: unknown[]): number =>
  ((db.prepare(sql).get(...(args as never[])) as { c: number }).c) || 0;

export function activityOn(date: string): DayActivity {
  const drills = one(
    `SELECT COUNT(*) c FROM srs_cards WHERE last_review IS NOT NULL AND date(last_review/1000,'unixepoch','localtime') = ?`, date);

  const puzzles = one(
    `SELECT COUNT(*) c FROM attempts WHERE track = 'standard' AND date(ts/1000,'unixepoch','localtime') = ?`, date);
  const puzzlesSolved = one(
    `SELECT COALESCE(SUM(success),0) c FROM attempts WHERE track = 'standard' AND date(ts/1000,'unixepoch','localtime') = ?`, date);
  const coach = one(
    `SELECT COUNT(*) c FROM coach_games WHERE result != 'abandoned' AND date(ts/1000,'unixepoch','localtime') = ?`, date);

  const games = one(
    `SELECT COUNT(*) c FROM rated_games WHERE time_class IN ('rapid','blitz')
       AND date(end_time,'unixepoch','localtime') = ?`, date);
  const exams = one(
    `SELECT COUNT(*) c FROM course_exam_runs WHERE finished_ts IS NOT NULL AND date(finished_ts/1000,'unixepoch','localtime') = ?`, date);
  let lessons = 0;
  try {
    const rows = JSON.parse(getMeta('course_study_log') ?? '[]') as Array<{ ts: number }>;
    lessons = rows.filter((r) => localDate(new Date(r.ts)) === date).length;
  } catch { lessons = 0; }
  return { drills, puzzles, puzzlesSolved, coach, games, lessons, exams };
}

export function completionsOn(date: string): Record<string, boolean> {
  try { return JSON.parse(getMeta(`plan_${date}`) || '{}'); } catch { return {}; }
}

export function ratioFor(item: AskItem, act: DayActivity, comp: Record<string, boolean>): number {
  if (comp[item.kind]) return 1;
  const n = Math.max(1, item.count ?? 1);
  const hit = (v: number) => Math.max(0, Math.min(1, v / n));
  switch (item.kind) {
    case 'drill': return hit(act.drills);
    case 'puzzles': return hit(act.puzzlesSolved);
    case 'coach': return hit(act.coach);
    case 'play': return hit(act.games);
    case 'study': return item.ref?.startsWith('exam:') ? hit(act.exams) : hit(act.lessons);

    case 'review': return gameReviewed(item.ref) ? 1 : 0;

    default: return 0;
  }
}

function gameReviewed(id: string | undefined): boolean {
  if (!id) return false;
  try {
    const v = JSON.parse(getMeta('reviewed_games') || '[]');
    if (Array.isArray(v) && v.map(String).includes(String(id))) return true;
  } catch {  }
  return one(
    `SELECT COUNT(*) c FROM counted_mistakes m JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
      WHERE m.game_id = ? AND s.last_review IS NOT NULL -- all kinds: one game`, id) > 0;
}

export function settle(date: string, ask: DayAsk): { asked: number; done: number } {
  const act = activityOn(date);
  const comp = completionsOn(date);
  let asked = 0; let done = 0;
  for (const it of ask.items) {
    asked += it.minutes;
    done += it.minutes * ratioFor(it, act, comp);
  }
  return { asked: Math.round(asked), done: Math.round(done) };
}

const askKey = (date: string) => `planAsk_${date}`;
const KEEP_DAYS = 30;

export function getAsk(date: string): DayAsk | null {
  try {
    const v = JSON.parse(getMeta(askKey(date)) || 'null');
    return v && Array.isArray(v.items) ? v as DayAsk : null;
  } catch { return null; }
}

export function recordAsk(date: string, ask: DayAsk): void {
  const json = JSON.stringify(ask);
  if (getMeta(askKey(date)) === json) return;
  setMeta(askKey(date), json);
  const cutoff = addDays(date, -KEEP_DAYS);
  try {
    db.prepare(`DELETE FROM meta WHERE key LIKE 'planAsk\\_%' ESCAPE '\\' AND key < ?`).run(askKey(cutoff));
  } catch {  }
}

export const CARRY_DECAY = [1, 0.5, 0.25];
export const CARRY_CAP_FRACTION = 0.5;

const CARRYABLE: ReadonlySet<PlanKind> = new Set<PlanKind>(['study', 'review', 'puzzles']);

export interface Carry {
  minutes: number;
  raw: number;
  from: Array<{ date: string; minutes: number }>;
}

export function carryOver(today: string, target: number): Carry {
  const from: Array<{ date: string; minutes: number }> = [];
  let raw = 0;
  for (let i = 0; i < CARRY_DECAY.length; i++) {
    const date = addDays(today, -(i + 1));
    const ask = getAsk(date);
    if (!ask) continue;
    const carryable = { target: ask.target, items: ask.items.filter((it) => CARRYABLE.has(it.kind)) };
    if (!carryable.items.length) continue;
    const { asked, done } = settle(date, carryable);
    const short = Math.round(Math.max(0, asked - done) * CARRY_DECAY[i]);
    if (short > 0) { raw += short; from.push({ date, minutes: short }); }
  }
  return { minutes: Math.min(raw, Math.round(target * CARRY_CAP_FRACTION)), raw, from };
}

export function carriedFrom(kind: PlanKind, ref: string | undefined, today: string): string | undefined {
  if (!ref) return undefined;
  let found: string | undefined;
  for (let i = CARRY_DECAY.length; i >= 1; i--) {
    const date = addDays(today, -i);
    const ask = getAsk(date);
    const item = ask?.items.find((it) => it.kind === kind && it.ref === ref);
    if (!item) continue;
    if (ratioFor(item, activityOn(date), completionsOn(date)) >= 1) continue;
    found = date;
    break;
  }
  return found;
}
