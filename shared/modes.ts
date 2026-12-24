export interface TacticItem {
  id: string;
  kind: 'tactic' | 'quiet';
  fen: string; setup: string;

  line: string[];
  puzzleId?: string; rating?: number; gameUrl?: string;

  good?: string[];
}
export interface TwoMove { uci: string;  after: string[]; loses: boolean;  cp: number }
export interface TwoQuestion {
  id: string; fen: string; from: 'own' | 'puzzle' | 'master';
  moves: [TwoMove, TwoMove];

  played: string;
  game?: string; ply?: number;
}
export interface DefendOwn { id: string; fen: string; setup: string; best: string;  level: boolean; his: string; game: string; ply: number }
export interface BlindOwn { id: string; fen: string; ahead: string[]; best: string; game: string; ply: number }

export interface Guessed { ply: number; his: number | null; master: number | null; same: boolean }
export interface GuessGame {
  id: string; white: string; black: string; result: '1-0' | '0-1'; event: string | null; year: number | null;
  whiteElo: number | null; blackElo: number | null; san: string[];

  done: Guessed[];
}

export interface Share { n: number; right: number }
export interface ModeNumbers {
  tactic: { there: Share; quiet: Share };
  two: { loses: Share; fine: Share };

  guess: { moves: number; loss: number | null; master: number | null };
  repeat: { set: number; round: number } | null;
}

export const SHARE_NEEDED = 5;
export const shareText = (s: Share): string => (s.n >= SHARE_NEEDED ? `${Math.round((100 * s.right) / s.n)}%` : 'not yet');

export function evenShare(a: Share, b: Share): number | null {
  return a.n >= SHARE_NEEDED && b.n >= SHARE_NEEDED ? (a.right / a.n + b.right / b.n) / 2 : null;
}

export interface RepeatItem { id: string; fen: string; moves: string[]; rating: number }
export interface RepeatStage { round: number;  test: boolean; size: number; done: number; right: number; ms: number }
export interface RepeatView {
  id: number; name: string; spec: string; size: number;
  stages: RepeatStage[];

  now: RepeatStage | null;
  rounds: number;

  tested: boolean;
  canTest: boolean;
}
