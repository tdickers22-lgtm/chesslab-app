import type { Phase } from '../../shared/types';

export function minorMajorCount(fen: string): number {
  const board = fen.split(' ')[0];
  let n = 0;
  for (const ch of board) if (/[nbrq]/i.test(ch)) n++;
  return n;
}

export function phaseOf(fen: string, ply: number): Phase {
  const mm = minorMajorCount(fen);
  if (mm <= 6) return 'endgame';
  if (ply <= 20 && mm >= 10) return 'opening';
  return 'middlegame';
}

export interface PhaseSpan { phase: Phase; fromPly: number; toPly: number }

export function gamePhases(fensBefore: string[]): PhaseSpan[] {
  const n = fensBefore.length;
  if (n === 0) return [];
  let mid = n + 1;
  for (let ply = 1; ply <= n; ply++) {
    if (phaseOf(fensBefore[ply - 1], ply) !== 'opening') { mid = ply; break; }
  }
  let end = n + 1;
  for (let ply = mid; ply <= n; ply++) {
    if (phaseOf(fensBefore[ply - 1], ply) === 'endgame') { end = ply; break; }
  }
  const spans: PhaseSpan[] = [
    { phase: 'opening', fromPly: 1, toPly: mid - 1 },
    { phase: 'middlegame', fromPly: mid, toPly: end - 1 },
    { phase: 'endgame', fromPly: end, toPly: n },
  ];
  return spans.filter((s) => s.toPly >= s.fromPly);
}

export function phaseAt(spans: PhaseSpan[], ply: number): Phase | null {
  for (const s of spans) if (ply >= s.fromPly && ply <= s.toPly) return s.phase;
  return null;
}

export function endgameTheme(fen: string): string | null {
  const board = fen.split(' ')[0];
  const n = { q: 0, r: 0, b: 0, n: 0 };
  for (const ch of board.toLowerCase()) {
    if (ch === 'q' || ch === 'r' || ch === 'b' || ch === 'n') n[ch]++;
  }
  if (n.q + n.r + n.b + n.n > 6) return null;
  const only = (k: keyof typeof n) => n[k] > 0 && (Object.keys(n) as (keyof typeof n)[]).every((o) => o === k || n[o] === 0);
  if (n.q === 1 && n.r > 0 && n.b === 0 && n.n === 0) return 'queenRookEndgame';
  if (only('q')) return 'queenEndgame';
  if (only('r')) return 'rookEndgame';
  if (only('b')) return 'bishopEndgame';
  if (only('n')) return 'knightEndgame';
  if (n.q + n.r + n.b + n.n === 0) return 'pawnEndgame';
  return 'endgame';
}
