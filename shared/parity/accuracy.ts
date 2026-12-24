import { MODEL, straight } from './model';
import { expectedPoints, pointsLost, ratingOr, slope } from './expected';

export interface SideMove { before: number; after: number; best: boolean }

const curve = (cp: number, rating: number) => {
  const { k0, k1 } = MODEL.accuracy;
  return 1 / (1 + Math.exp(-Math.exp(k0 + (k1 * (rating - 1500)) / 1000) * Math.max(-2500, Math.min(2500, cp))));
};

const grade = (m: SideMove, rating: number) => {
  const { a, c0 } = MODEL.accuracy;
  return m.best ? 1 : c0 + (1 - c0) * Math.exp(-a * Math.max(0, curve(m.before, rating) - curve(m.after, rating)));
};
const clamp = (x: number) => Math.max(0, Math.min(100, x));

export function shares(moves: readonly SideMove[], rating: number): number[] {
  const n = moves.length, { inaccuracy, mistake, blunder } = MODEL.lines;
  const l = moves.map((m) => (m.best ? 0 : pointsLost(m.before, m.after, rating)));
  const stand = moves.map((m) => expectedPoints(m.before, rating));
  const mean = (f: (x: number, i: number) => number) => l.reduce((s, x, i) => s + f(x, i), 0) / n;
  return [mean((x) => Number(x >= inaccuracy)), mean((x) => Number(x >= mistake)), mean((x) => Number(x >= blunder)), mean((x) => Number(x < 0.005)),
    mean(Math.sqrt), Math.log(n), mean((_, i) => stand[i]),
    mean((x) => Number(x >= 0.02)), mean((x) => Number(x >= 0.12)), mean((x) => Number(x >= 0.35)), mean((_, i) => Number(moves[i].best)),
    mean((_, i) => Number(Math.abs(stand[i] - 0.5) < 0.2)), mean((x) => Math.max(0, x - 0.1)), mean((x) => x * x), mean((_, i) => Number(stand[i] > 0.9 || stand[i] < 0.1))];
}
export const meanLoss = (moves: readonly SideMove[], rating: number): number =>
  moves.reduce((s, m) => s + (m.best ? 0 : pointsLost(m.before, m.after, rating)), 0) / moves.length;

export function accuracyOf(moves: readonly SideMove[], rating: number | null | undefined, pick?: (i: number) => boolean): number | null {
  const r = ratingOr(rating), { free, scale, offset, fix } = MODEL.accuracy;
  const some = moves.flatMap((m, i) => (!pick || pick(i) ? [i < free ? 1 : grade(m, r)] : []));
  if (!some.length) return null;
  const plain = offset + (scale * some.reduce((a, b) => a + b, 0)) / some.length;
  return clamp(fix && !pick ? straight(fix, [plain, ...shares(moves, r)]) : plain);
}

export function accuracyAtLoss(loss: number, rating?: number | null): number {
  const r = ratingOr(rating), left = Math.max(1e-6, 0.5 - loss), { scale, offset } = MODEL.accuracy;
  const cp = Math.log(left / (1 - left)) / slope(r);
  return clamp(offset + scale * grade({ before: 0, after: cp, best: false }, r));
}
