import { db } from '../db/index';
import type { Glicko } from '../../shared/types';
import { sectionsWith, type Moved, type SectionRating } from '../../shared/ratings';
import { itemNow, movedBy, rate, readRating, type Item, type Look } from './ratingCore';
import type { Named } from './itemEstimates';

export const getRating = (section: string, asOf?: number): Glicko => readRating(db, section, asOf != null && Number.isFinite(asOf) ? asOf : undefined);

export const rateLook = (look: Look): Moved[] => rate(db, look);

export const rateItem = (what: Named, look: Omit<Look, 'item' | 'name'>): Moved[] => rate(db, { ...look, name: what.name, item: what.item });
export const movedOf = (src: string): Moved[] => movedBy(db, src);

export const seenItem = (name: string): boolean => db.prepare('SELECT 1 FROM rating_items WHERE id = ?').get(name) !== undefined;

export const itemRating = (what: Named): Item => itemNow(db, what.name, what.item);

export function nearest<T>(items: readonly T[], rating: number, of: (x: T) => number, n: number): T[] {
  return items.map((x) => [Math.abs(of(x) - rating), x] as const).sort((a, b) => a[0] - b[0]).slice(0, n).map(([, x]) => x);
}

const DAY = 86_400_000;

function ratingAt(section: string, at: number, now: number): number | null {
  const first = db.prepare('SELECT id, before, n FROM rating_events WHERE section = ? AND ts > ? ORDER BY id LIMIT 1').get(section, at) as { id: number; before: number; n: number } | undefined;
  if (!first) return getRating(section, now).rating;

  return first.n > 1 ? first.before : null;
}

export function sectionRatings(now = Date.now()): SectionRating[] {
  const rows = db.prepare('SELECT track, games FROM ratings WHERE games > 0').all() as Array<{ track: string; games: number }>;
  const last = db.prepare('SELECT MAX(ts) FROM rating_events WHERE section = ?').pluck();
  const order = new Map(sectionsWith(rows.map((r) => r.track)).map((s, i) => [s.id, i]));
  return rows.filter((r) => order.has(r.track)).sort((a, b) => order.get(a.track)! - order.get(b.track)!).map((r) => {
    const g = getRating(r.track, now), was = ratingAt(r.track, now - 30 * DAY, now);
    return { id: r.track, rating: Math.round(g.rating), rd: Math.round(g.rd), n: g.games, change: was === null ? null : Math.round(g.rating) - Math.round(was), last: (last.get(r.track) as number | null) ?? null };
  });
}

export function ratingHistory(section: string): Array<{ ts: number; rating: number }> {
  let at = 0;
  return (db.prepare('SELECT ts, after FROM rating_events WHERE section = ? ORDER BY id').all(section) as Array<{ ts: number; after: number }>)
    .map((r) => ({ ts: (at = Math.max(at, r.ts)), rating: Math.round(r.after) }));
}
