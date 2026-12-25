export type MasterOrder = 'elo' | 'newest' | 'oldest' | 'longest' | 'shortest';
export interface MasterQuery {

  q?: string;

  tag?: string;

  side?: 'white' | 'black';
  result?: '1-0' | '0-1' | '1/2-1/2';
  minElo?: number;

  maxMoves?: number;
  order?: MasterOrder;
  limit?: number; offset?: number;
}
export interface MasterRow {
  id: string; white: string; black: string; result: string; event: string | null; site: string | null;
  date: string | null; year: number | null; eco: string | null; ply: number; whiteElo: number | null; blackElo: number | null;
}

export interface Understood { players: string[]; opening: { name: string | null; moves: string[] } | null; eco: string | null; years: [number, number] | null;  left: string[] }
export interface MasterFound {
  games: MasterRow[];  total: number | null; ms: number;
  understood: Understood;

  other: Array<{ label: string; q: string }>;

  notReady?: boolean;
}
export interface MasterStatus { available: boolean; games: number; from?: number; to?: number; collections?: number;  ready: boolean;  building?: boolean }
export interface MasterCollection { tag: string; n: number; kind: 'player' | 'opening'; label: string }

export interface MasterPlan { n: number; follow: Array<{ san: string; share: number }> }

export interface MasterNext { n: number; moves: Array<{ san: string; n: number;  score: number }> }
