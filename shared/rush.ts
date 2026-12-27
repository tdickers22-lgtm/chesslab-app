export const RUSH_CLIMB = { near: { from: -250, step: 35 }, easy: { from: -600, step: 40 }, top: 400 } as const;

export function rushTarget(solved: number, level: number, start: 'near' | 'easy' = 'near'): number {
  const { from, step } = RUSH_CLIMB[start];
  return Math.max(500, Math.round(level + Math.min(RUSH_CLIMB.top, from + step * Math.max(0, solved))));
}
