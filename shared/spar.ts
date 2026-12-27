import type { Color } from './types';

export type SparLevel = 'near' | number;
export const SPAR_LEVELS: readonly number[] = [800, 1000, 1200, 1400, 1600, 1800, 2000, 2200, 2500, 2800];
export type SparColor = 'turn' | Color;

export type SparFrom = 'normal' | 'opening' | 'endgame' | 'board';

export interface SparStart {
  tc?: string;
  level?: SparLevel;
  color?: SparColor;
  from?: SparFrom;

  path?: string[];

  family?: string;

  fen?: string;

  name?: string;
}

export interface OpenSpar { gameId: number; ts: number; color: Color; engineElo: number; plies: number; fen: string; name: string | null; clock: { white: number; black: number }; tc: string }

export function sparLink(fen: string, color: Color, name?: string): string {
  const q = new URLSearchParams({ fen, color });
  if (name) q.set('name', name);
  return `/play/spar?${q}`;
}
