import { MODEL } from './model';

export const UNKNOWN_RATING = 1500;

export const ratingOr = (r: number | null | undefined): number => (r != null && Number.isFinite(r) && r > 0 ? r : UNKNOWN_RATING);

export type Rating = number | null | undefined;
export function slope(rating: Rating): number {
  const { k0, k1, low } = MODEL.curve, r = (ratingOr(rating) - 1500) / 1000;
  return Math.exp(k0 + k1 * r + low * Math.min(0, r + 0.4));
}

export function expectedPoints(cp: number, rating: Rating): number {
  if (Math.abs(cp) >= 9_000) return cp > 0 ? 1 : 0;
  const x = Math.max(-MODEL.curve.clip, Math.min(MODEL.curve.clip, cp));
  return 1 / (1 + Math.exp(-slope(rating) * x));
}

export const pointsLost = (before: number, after: number, rating: Rating): number =>
  Math.max(0, expectedPoints(before, rating) - expectedPoints(after, rating));

export type Severity = 'inaccuracy' | 'mistake' | 'blunder';

export function severityOf(loss: number): Severity | null {
  const { inaccuracy, mistake, blunder } = MODEL.lines;
  return loss >= blunder ? 'blunder' : loss >= mistake ? 'mistake' : loss >= inaccuracy ? 'inaccuracy' : null;
}
export type Ladder = 'best' | 'excellent' | 'good' | Severity;
export function ladder(loss: number, isBest: boolean): Ladder {
  if (isBest || loss <= 0) return isBest ? 'best' : 'excellent';
  return severityOf(loss) ?? (loss < MODEL.lines.excellent ? 'excellent' : 'good');
}
