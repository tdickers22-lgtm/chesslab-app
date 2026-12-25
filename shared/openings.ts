import type { Color } from './types';

export interface OpeningMove { move: string; san: string }

export interface PlaceMove extends OpeningMove {
  kind: 'line' | 'better' | 'also' | 'reply' | 'masters';
  n: number;

  share: number | null;

  score: number | null;

  loss: number | null;
  costly?: boolean;

  own?: 'choice' | 'import';

  name?: string;

  answer?: string[];
}
export interface Place {
  color: Color; key: string; fen: string; path: string[]; mine: boolean;
  name: string | null; n: number; score: number | null; expected: number | null;
  moves: PlaceMove[];

  pick: 'costly' | 'several' | null;

  other?: { fen: string; move: string; san: string; line: string[] };

  plan?: string | null;

  masters?: { n: number; moves: Array<{ san: string; share: number }> } | null;
}
export interface Named { id: string; name: string; path: string[]; n: number; score: number; expected: number; due: number; reply: { san: string; share: number } | null; parts: Named[] }
export interface ToPick { key: string; path: string[]; name: string | null; n: number; san: string; loss: number | null; better: string | null }
export interface LinesView { color: Color; games: number; openings: Named[]; pick: ToPick[]; positions: number; learned: number; added: number }

export interface OpeningsStatus {

  games: Record<Color, number>; need: number;
  built: { ts: number; games: number } | null;

  hold: boolean;
  undo: { ts: number } | null;

  looked: { done: number; of: number };
  lines: Record<Color, number>;
  due: Record<Color, number>; pick: Record<Color, number>;
}

export interface DrillCard {
  ref: string; color: Color; fen: string; path: string[];

  setup: { fen: string; move: string } | null;

  moves: OpeningMove[];
  name: string | null; section: string;
  n: number; stats: Array<{ san: string; n: number; score: number | null; costly?: boolean }>;
  masters: { n: number; share: Record<string, number> } | null;

  after: Array<{ san: string; share: number; answer: string[] }>;

  plan: string | null;

  last: boolean;

  extra: boolean;
  left: number;
}

export interface NoDrill { empty: true; due: number; soon: number | null }

export interface ProblemLine {
  id: string; color: Color; name: string; path: string[]; fen: string; last: [string, string] | null;
  n: number; score: number; expected: number;

  instead: { path: string[]; fen: string; san: string; move: string; n: number; loss: number; better: string; betterMove: string; chosen: boolean } | null;

  worth: number | null;
  armed: boolean;
}
export interface LeftLine { color: Color; fen: string; path: string[]; name: string | null; played: OpeningMove; line: string[]; n: number; last: { id: string; url: string | null; ts: number }; loss: number | null }
