import { fsrs, createEmptyCard, Rating, State, type Card } from 'ts-fsrs';
import { db, getMeta } from '../db/index';
import { invalidateThemeFit, themeWeaknesses } from './bayes';
import { readPrefs } from '../prefs';
import { cardThemes } from './cardThemes';
import { cachedDrillLine } from './drilline';
import { ownPosition, type Named } from './itemEstimates';
import { getRating, itemRating, movedOf, rateItem, seenItem } from './ratings';
import type { Moved } from '../../shared/ratings';

const f = fsrs({ enable_fuzz: true, learning_steps: [], relearning_steps: [] });

export interface SrsCardRow {
  id: number; kind: string; ref: string; fen: string; data: string;
  due: number; stability: number; difficulty: number; reps: number; lapses: number; state: number; last_review: number | null;
  retired: number;
  introduced_at: number | null;
  streak: number;
  kept: number;
}

const insertStmt = db.prepare(`INSERT OR IGNORE INTO srs_cards
  (kind, ref, fen, data, due, stability, difficulty, reps, lapses, state, last_review)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`);

export function addCard(kind: string, ref: string, fen: string, data: object): void {
  const c = createEmptyCard(new Date());
  insertStmt.run(kind, ref, fen, JSON.stringify(data), c.due.getTime(), c.stability, c.difficulty, 0, 0, c.state);
}

const envNum = (name: string, dflt: number): number => {
  const n = process.env[name] == null ? NaN : Number(process.env[name]);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : dflt;
};
export const REVIEW_DOSE = envNum('REVIEW_DOSE', 40);

export const newPerDay = (): number => readPrefs().prefs['puzzles.mistakesPerDay'];

const DECK = "kind NOT IN ('opening','opening_line')";

export const CLEAR_GAP = 0.08, SAME_GAP = 0.04;

const OVERDUE_SATURATION_DAYS = 14;
const YOUNG_STABILITY_DAYS = 21;
const LEECH_LAPSES = 8;
const LEECH_PARK_DAYS = 45;
const RETIRE_STABILITY_DAYS = 365;

const localMidnight = (): number => new Date().setHours(0, 0, 0, 0);

export function reviewsToday(): number {
  return (db.prepare(`SELECT COUNT(*) c FROM srs_cards WHERE last_review >= ? AND ${DECK}`).get(localMidnight()) as any).c;
}

function newIntroducedToday(): number {
  return (db.prepare(`SELECT COUNT(*) c FROM srs_cards WHERE introduced_at >= ? AND ${DECK}`).get(localMidnight()) as any).c;
}

export function drillsKind(kind: string | null): boolean {
  if (kind === null || kind === 'bot') return false;
  return kind !== 'friend' || getMeta('drill_friend_games') === '1';
}

export function countDue(): number {
  return (db.prepare(`SELECT COUNT(*) c FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ?`).get(Date.now()) as any).c;
}

export interface DoseStatus {
  cap: number;
  done: number;
  remainingToday: number;
  backlog: number;
  newCap: number;
  newToday: number;
}

export function doseStatus(): DoseStatus {
  const done = reviewsToday();
  const newToday = newIntroducedToday();
  const row = db.prepare(`SELECT COUNT(*) total, COALESCE(SUM(reps = 0), 0) fresh FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ?`)
    .get(Date.now()) as { total: number; fresh: number };

  const servable = (row.total - row.fresh) + Math.min(row.fresh, Math.max(0, newPerDay() - newToday));
  return {
    cap: REVIEW_DOSE,
    done,
    remainingToday: Math.max(0, Math.min(REVIEW_DOSE - done, servable)),
    backlog: row.total,
    newCap: newPerDay(),
    newToday,
  };
}

export function remainingDose(): number {
  return doseStatus().remainingToday;
}

export function cardItem(r: Pick<SrsCardRow, 'kind' | 'fen' | 'data'>): Named | null {
  if (r.kind !== 'mistake') return null;
  try {
    const d = JSON.parse(r.data || '{}') as { gameId?: string; ply?: number; bestLine?: string[] };
    if (!d.gameId || !d.ply || !d.bestLine?.length) return null;

    return ownPosition(String(d.gameId), Number(d.ply), r.fen, cachedDrillLine(r.fen, d.bestLine) ?? d.bestLine.slice(0, 1));
  } catch { return null; }
}

const levels = new Map<number, number>();
export function cardLevel(r: SrsCardRow): number {
  const had = levels.get(r.id);
  if (had !== undefined) return had;
  let v: number;
  if (r.kind === 'puzzle') { try { v = Number(JSON.parse(r.data).rating) || 1_600; } catch { v = 1_600; } } else { const it = cardItem(r); v = it ? itemRating(it).rating : 1_600; }
  levels.set(r.id, v);
  return v;
}

export function utilityScorer(now = Date.now()): (r: SrsCardRow) => number {
  const weak = new Map(themeWeaknesses().map((w) => [w.theme, w.score])), level = getRating('mistakes').rating;
  const top = Math.max(1e-6, ...weak.values());
  return (r: SrsCardRow): number => {
    let themeBoost = 0;
    try {
      const d = JSON.parse(r.data);
      for (const t of d.themes ?? []) themeBoost = Math.max(themeBoost, (weak.get(t) ?? 0) / top);
    } catch {  }
    const young = r.reps > 0 ? Math.max(0, 1 - r.stability / YOUNG_STABILITY_DAYS) : 0;
    const lapsing = r.lapses >= LEECH_LAPSES - 2 ? -0.75 : Math.min(1, r.lapses / 4) * 0.75;
    const overdue = Math.min(1, (now - r.due) / 86400000 / OVERDUE_SATURATION_DAYS);
    const far = r.reps ? 0 : Math.min(4, Math.abs(cardLevel(r) - level) / 100);
    return (r.kept && !r.reps ? 10 : 0) - far + 1.5 * themeBoost + young + lapsing + overdue + Math.random() * 0.15;
  };
}

export function dueCards(limit = 20): SrsCardRow[] {
  const now = Date.now();
  const status = doseStatus();
  const slots = Math.min(limit, status.remainingToday);
  if (slots <= 0) return [];

  const score = utilityScorer();
  const rank = (rows: SrsCardRow[]): SrsCardRow[] =>
    rows.map((r) => [score(r), r] as const).sort((a, b) => b[0] - a[0]).map(([, r]) => r);

  const reviewed = db.prepare(`SELECT * FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ? AND reps > 0`).all(now) as SrsCardRow[];
  const out = rank(reviewed).slice(0, slots);

  const newSlots = Math.min(slots - out.length, Math.max(0, newPerDay() - status.newToday));
  if (newSlots > 0) {
    const fresh = db.prepare(`SELECT * FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ? AND reps = 0`).all(now) as SrsCardRow[];
    out.push(...rank(fresh).slice(0, newSlots));
  }
  return out;
}

export function packCards(horizonDays = 7, cap = 200, now = Date.now()): SrsCardRow[] {
  const until = now + horizonDays * 86400000;
  const score = utilityScorer(now);
  const rank = (rows: SrsCardRow[]): SrsCardRow[] =>
    rows.map((r) => [score(r), r] as const).sort((a, b) => b[0] - a[0]).map(([, r]) => r);

  const byDay = (rows: SrsCardRow[]): SrsCardRow[] => {
    const ranked = rank(rows);
    return [...ranked.filter((r) => r.due <= now), ...ranked.filter((r) => r.due > now)];
  };
  const reviewed = db.prepare(`SELECT * FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ? AND reps > 0`).all(until) as SrsCardRow[];
  const newAllowance = Math.max(0, newPerDay() - newIntroducedToday()) + newPerDay() * horizonDays;
  const freshTake = Math.min(newAllowance, Math.floor(cap / 2));
  const fresh = freshTake > 0
    ? rank(db.prepare(`SELECT * FROM drill_cards WHERE ${DECK} AND retired = 0 AND due <= ? AND reps = 0`).all(now) as SrsCardRow[]).slice(0, freshTake)
    : [];
  const reviewedOut = byDay(reviewed).slice(0, cap - fresh.length);
  return [...reviewedOut, ...fresh];
}

const REVIEW_FAST_MS = 15_000;
const REVIEW_SLOW_MS = 60_000;

export const reviewCard = (id: number, pass: boolean, timeMs?: number, at?: number, clientId?: string): number => answerCard(id, pass, { timeMs, at, clientId }).due;

export function answerCard(id: number, pass: boolean, o: { timeMs?: number; at?: number; clientId?: string; page?: 'mistakes' | 'chances' } = {}): { due: number; moved: Moved[];  repeat: boolean } {
  const { timeMs, at, clientId } = o;
  if (clientId) {
    const had = db.prepare('SELECT id, result FROM card_reviews WHERE client_id = ?').get(clientId) as { id: number; result: string } | undefined;
    if (had) { const moved = movedOf(`c:${had.id}`); return { due: Number(had.result), moved, repeat: !moved.length }; }
  }
  const row = db.prepare('SELECT * FROM srs_cards WHERE id = ?').get(id) as SrsCardRow | undefined;
  if (!row) throw new Error(`no srs card ${id}`);

  const now = at != null && Number.isFinite(at) ? at : Date.now();
  const card: Card = {
    due: new Date(row.due),
    stability: row.stability,
    difficulty: row.difficulty,
    elapsed_days: row.last_review ? Math.max(0, now - row.last_review) / 86400000 : 0,
    scheduled_days: 0,
    learning_steps: 0,
    reps: row.reps,
    lapses: row.lapses,
    state: row.state as State,
    last_review: row.last_review ? new Date(row.last_review) : undefined,
  };
  let grade: Rating;
  if (!pass) grade = Rating.Again;
  else if (timeMs != null && timeMs > REVIEW_SLOW_MS) grade = Rating.Hard;
  else if (timeMs != null && timeMs > 0 && timeMs < REVIEW_FAST_MS) grade = Rating.Easy;
  else grade = Rating.Good;
  const rec = f.next(card, new Date(now), grade);
  const c = rec.card;

  let due = c.due.getTime();
  if (!pass && c.lapses >= LEECH_LAPSES) due = Math.max(due, now + LEECH_PARK_DAYS * 86400000);

  const retire = pass && c.stability > RETIRE_STABILITY_DAYS && (row.kind === 'mistake' || row.kind === 'puzzle') ? 1 : 0;

  let themes: string[] = [];
  try { const d = JSON.parse(row.data || '{}'); themes = (row.kind === 'mistake' && d.gameId ? cardThemes(String(d.gameId), Number(d.ply)) : null) ?? d.themes ?? []; } catch {  }
  let moved: Moved[] = [], repeat = row.reps > 0;
  db.transaction(() => {
    db.prepare(`UPDATE srs_cards SET due=?, stability=?, difficulty=?, reps=?, lapses=?, state=?, last_review=?,
        introduced_at = COALESCE(introduced_at, ?), retired = MAX(CASE retired WHEN 2 THEN 0 ELSE retired END, ?),
        streak = CASE WHEN ? THEN streak + 1 ELSE 0 END WHERE id=?`)
      .run(due, c.stability, c.difficulty, c.reps, c.lapses, c.state, now, row.reps === 0 ? now : null, retire, pass ? 1 : 0, id);
    if (row.retired === 2) db.prepare('DELETE FROM card_parks WHERE card_id = ?').run(id);
    const review = db.prepare('INSERT INTO card_reviews (client_id, card_id, ts, pass, time_ms, first, kind, themes, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(clientId ?? null, id, now, pass ? 1 : 0, timeMs ?? null, row.reps === 0 ? 1 : 0, row.kind, themes.join(' '), String(due)).lastInsertRowid;
    const item = row.reps === 0 ? cardItem(row) : null;

    if (row.kind === 'puzzle' || (item && seenItem(item.name))) repeat = true;
    else if (item) moved = rateItem(item, { src: `c:${review}`, ts: now, score: pass ? 1 : 0, page: [o.page ?? 'mistakes'], themes });
  })();
  if (row.reps === 0 && row.kind === 'mistake') invalidateThemeFit();
  return { due, moved, repeat };
}

export function dueThemes(): string[] {
  const rows = dueCards(50);
  const themes = new Set<string>();
  for (const r of rows) {
    try {
      const d = JSON.parse(r.data);
      for (const t of d.themes ?? []) themes.add(t);
    } catch {  }
  }
  return [...themes];
}
