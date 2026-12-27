import { db } from '../db/index';

export const GAME_CLASSES = ['rapid', 'blitz'] as const;
export type GameClass = (typeof GAME_CLASSES)[number];

export interface GameRating { timeClass: GameClass; rating: number; change: number | null; games: number; last: number }
const DAY = 86_400_000;

export function gameRatings(now = Date.now()): GameRating[] {
  const last = db.prepare('SELECT user_rating r, end_time t FROM rated_games WHERE time_class = ? AND user_rating IS NOT NULL AND end_time < ? ORDER BY end_time DESC LIMIT 1');
  const count = db.prepare('SELECT COUNT(*) FROM rated_games WHERE time_class = ?').pluck(), from = Math.floor((now - 30 * DAY) / 1000);
  return GAME_CLASSES.flatMap((timeClass) => {
    const cur = last.get(timeClass, Math.floor(now / 1000) + 1) as { r: number; t: number } | undefined;
    if (!cur) return [];
    const then = last.get(timeClass, from) as { r: number } | undefined;
    return [{ timeClass, rating: cur.r, change: then && cur.t >= from ? cur.r - then.r : null, games: count.get(timeClass) as number, last: cur.t * 1000 }];
  });
}

export const gameRatingHistory = (timeClass: GameClass): Array<{ ts: number; rating: number }> =>
  db.prepare('SELECT end_time * 1000 ts, user_rating rating FROM rated_games WHERE time_class = ? AND user_rating IS NOT NULL ORDER BY end_time').all(timeClass) as Array<{ ts: number; rating: number }>;
