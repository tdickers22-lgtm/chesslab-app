export interface GuessScore {
  hit: number;
  tried: number;

  seen: number;
}

export const startGuess = (ply: number): GuessScore => ({ hit: 0, tried: 0, seen: Math.max(0, ply) });

export function stepTo(s: GuessScore, ply: number): GuessScore {
  return ply > s.seen ? { ...s, tried: s.tried + (ply - s.seen), seen: ply } : s;
}

export function guessAt(s: GuessScore, ply: number, found: boolean): GuessScore {
  if (ply < s.seen) return s;
  return found ? { hit: s.hit + 1, tried: s.tried + 1, seen: ply + 1 } : { ...s, tried: s.tried + 1 };
}
