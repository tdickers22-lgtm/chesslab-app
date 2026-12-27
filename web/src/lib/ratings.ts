import { useEffect, useSyncExternalStore } from 'react';
import type { Moved, SectionRating } from '../../../shared/ratings';
import type { GameRating } from '../../../server/model/gameRatings';
import { api } from './api';

export type Ratings = ReadonlyMap<string, SectionRating>;

let games: readonly GameRating[] = [];
let all: Ratings | null = null, at = 0, asking: Promise<void> | null = null, failed = false, tries = 0, again: ReturnType<typeof setTimeout> | null = null;

let early: Moved[] = [];
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

const FRESH_MS = 20_000;
const RETRY_MS = [2_000, 5_000, 15_000, 60_000];

export function withMoved(had: Ratings, moved: readonly Moved[], now = Date.now()): Ratings {
  const next = new Map(had);
  for (const m of moved) {
    const old = next.get(m.section), rating = Math.round(m.after);
    if (old && old.n > m.n) continue;
    next.set(m.section, { id: m.section, rating, rd: Math.round(m.rd), n: m.n, change: old?.change != null ? old.change + rating - old.rating : null, last: now });
  }
  return next;
}
export function withList(had: Ratings | null, list: readonly SectionRating[]): Ratings {
  return new Map(list.map((x) => { const old = had?.get(x.id); return [x.id, old && old.n > x.n ? old : x]; }));
}

export function loadRatings(force = false): Promise<void> {
  if (asking) return asking;
  if (!force && all && Date.now() - at < FRESH_MS) return Promise.resolve();
  if (again) { clearTimeout(again); again = null; }
  asking = api<{ ratings: SectionRating[]; games?: GameRating[] }>('/ratings', { signal: AbortSignal.timeout(15_000) })
    .then((r) => { all = withMoved(withList(all, r.ratings), early); early = []; games = r.games ?? []; at = Date.now(); failed = false; tries = 0; tell(); })
    .catch(() => {
      failed = true; tell();

      if (subs.size) again = setTimeout(() => { again = null; if (subs.size) void loadRatings(true); }, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
    }).finally(() => { asking = null; });
  return asking;
}

export function takeMoved(answer: unknown): void {
  const moved = (answer as { moved?: Moved[] } | null)?.moved;
  if (!Array.isArray(moved) || !moved.length) return;

  if (!all) { early = [...early, ...moved]; void loadRatings(true); return; }
  all = withMoved(all, moved);
  tell();
}

if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && subs.size) void loadRatings(true); });

export function useRatings(): Ratings | null {
  useEffect(() => { void loadRatings(); }, []);
  return useSyncExternalStore(subscribe, () => all, () => null);
}
export const useGameRatings = (): readonly GameRating[] => useSyncExternalStore(subscribe, () => games, () => games);

export const useRatingsFailed = (): boolean => useSyncExternalStore(subscribe, () => failed && !all, () => false);
