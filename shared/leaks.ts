export const LEAKS = ['CONVERT', 'DEFENSE', 'DEFENSE_EG', 'ENDGAME_ROOK', 'ATTACK', 'OPENING', 'POSITIONAL'] as const;
export type Leak = (typeof LEAKS)[number];

export const LEAK_LABEL: Record<string, string> = {
  CONVERT: 'converting won positions',
  DEFENSE: "letting your opponent's tactics land",
  DEFENSE_EG: 'tactics allowed in rook endgames',
  ENDGAME_ROOK: 'rook endgames',
  ATTACK: 'missing your own tactics',
  OPENING: 'openings',
  POSITIONAL: 'quiet mistakes, with no tactic in them',
};

export interface PointsLost {

  leaks: Array<{ leak: Leak; L: number; se: number }>;

  untaggedShare: number;

  games: number;
}
