import raw from './model.json';

export type Tree = number | [number, number, Tree, Tree];
export interface Booster { start: number; step: number; trees: Tree[] }

export type Line = number[];

export interface ParityModel {
  version: string;
  fitted: string;
  trained: Record<string, number>;
  curve: { k0: number; k1: number; low: number; clip: number };
  lines: { excellent: number; inaccuracy: number; mistake: number; blunder: number; same: number };
  book: { masterGames: number };
  miss: { gift: number; after: number };
  great: Booster & { gap: number; loss: number; cut: number };
  accuracy: { k0: number; k1: number; a: number; c0: number; scale: number; offset: number; free: number; fix: Line | null };
  rating: { minMoves: number; trees: Booster; line: Line; known: { trees: Booster; line: Line } };
  crossValidation: Record<string, Record<string, number>>;

  test?: Record<string, Record<string, number>> | null;
}
export const MODEL = raw as unknown as ParityModel;

const leaf = (t: Tree, x: readonly number[]): number => {
  while (typeof t !== 'number') t = x[t[0]] <= t[1] ? t[2] : t[3];
  return t;
};
export const boosted = (b: Booster, x: readonly number[]): number => b.start + b.step * b.trees.reduce((s: number, t) => s + leaf(t, x), 0);
export const straight = (w: Line, x: readonly number[]): number => x.reduce((s, v, i) => s + v * w[i + 1], w[0]);
