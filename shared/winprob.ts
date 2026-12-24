export function winPct(cp: number): number {
  const c = Math.max(-1200, Math.min(1200, cp));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * c)) - 1);
}

export function expectedScore(cp: number): number {
  return winPct(cp) / 100;
}

export function esLoss(before: number, after: number): number {
  return Math.max(0, expectedScore(before) - expectedScore(after));
}

export const ES_LOSS_MAX = expectedScore(1200) - expectedScore(-1200);

export function severityFromWinDrop(drop: number): 'inaccuracy' | 'mistake' | 'blunder' | null {
  if (drop >= 18) return 'blunder';
  if (drop >= 10) return 'mistake';
  if (drop >= 5) return 'inaccuracy';
  return null;
}

export const SEVERITY_DROP = { inaccuracy: 5, mistake: 10, blunder: 18 } as const;
