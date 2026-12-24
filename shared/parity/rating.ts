import { MODEL, boosted, straight } from './model';
import { ratingOr } from './expected';
import { accuracyOf, meanLoss, shares, type SideMove } from './accuracy';

export interface GameRating {
  estimate: number;

  known: boolean;

  lessCertain: boolean;
}
export type RatingNote = { code: 'not-analysed' | 'few-moves'; text: string };

export interface RatingInput {
  moves: readonly SideMove[];
  own: number | null | undefined;
  opponent: number | null | undefined;
  timeClass: string | null | undefined;

  theirs?: number | null;
  rated?: boolean;
}

export const MIN_RATED_MOVES = MODEL.rating.minMoves;
const bends = (a: number) => [Math.max(0, a - 65), Math.max(0, a - 80), Math.max(0, a - 90)];
export const roundRating = (x: number) => Math.max(100, Math.min(3200, Math.round(x / 50) * 50));

export function rawRating(i: RatingInput): number {
  const own = ratingOr(i.own), opp = i.opponent != null && i.opponent > 0 ? i.opponent : own, s = shares(i.moves, own);
  if (i.theirs != null) {
    const x = [own, opp, i.theirs, ...bends(i.theirs), ...s];
    return (boosted(MODEL.rating.known.trees, x) + straight(MODEL.rating.known.line, x)) / 2;
  }
  const acc = accuracyOf(i.moves, own)!;
  const x = [own, opp, own - opp, Number(i.timeClass !== 'rapid'), acc, meanLoss(i.moves, own) * 100, ...s, ...bends(acc)];
  return (boosted(MODEL.rating.trees, x) + straight(MODEL.rating.line, x)) / 2;
}

export function gameRating(i: RatingInput): { rating: GameRating | null; note: RatingNote | null } {
  if (i.moves.length < MIN_RATED_MOVES) {
    return { rating: null, note: { code: 'few-moves', text: `No game rating: a side needs at least ${MIN_RATED_MOVES} moves.` } };
  }
  const lessCertain = (i.timeClass !== 'rapid' && i.timeClass !== 'blitz') || i.rated === false || i.own == null || i.own < 1100;
  return { rating: { estimate: roundRating(rawRating(i)), known: i.theirs != null, lessCertain }, note: null };
}

export function ratingBasis(r: Pick<GameRating, 'known' | 'lessCertain'>): string {
  const key = r.known ? 'ratingKnown' : 'rating', t = MODEL.test?.[key] ?? MODEL.crossValidation[key];
  const from = r.known ? "Estimated from the moves and chess.com's own accuracy" : 'Estimated from the moves and both ratings';
  const near = `Within 200 of chess.com's number in ${Math.round(t.within200 * 10)} of 10 games we could compare.`;
  return `${from}. ${near}${r.lessCertain ? ' Less certain for this kind of game.' : ''}`;
}
