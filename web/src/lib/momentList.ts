export interface MomentAt { ply: number }

export interface Remapped {

  index: number;

  kept: boolean;
}

export function holdTried<T extends MomentAt>(after: readonly T[], trying: T | null): readonly T[] {
  if (!trying || after.some((m) => m.ply === trying.ply)) return after;
  return [...after, trying].sort((a, b) => a.ply - b.ply);
}

export function remapCurrent(before: readonly MomentAt[], current: number, after: readonly MomentAt[]): Remapped {
  if (!after.length) return { index: 0, kept: false };
  const was = before.length ? before[Math.max(0, Math.min(current, before.length - 1))] : null;
  if (!was) return { index: 0, kept: false };
  const same = after.findIndex((m) => m.ply === was.ply);
  if (same >= 0) return { index: same, kept: true };
  const later = after.findIndex((m) => m.ply > was.ply);
  return { index: later >= 0 ? later : after.length - 1, kept: false };
}
