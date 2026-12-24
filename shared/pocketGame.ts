export interface Highlight { ply: number; cls: 'great' | 'brilliant' | 'tricky'; reason: string }

export interface PocketGame {

  highlights?: Array<{ ply: number; cls: 'great' | 'brilliant'; reason: string }>;

  tricky?: Array<{ ply: number; reason: string }>;
  id: string;
  endTime: number;
  timeClass: string;
  color: 'white' | 'black';
  result: string;
  opponent: string;
  opening: string | null;
  start: string;
  moves: string[];
  accuracy: number | null;
  ratings: Array<{ estimate: number; basis: string } | null>;

  players?: { white: number | null; black: number | null };
  positions: Array<{ ply: number; cp: number; bestMove: string | null }>;
  mistakes: Array<{ ply: number; severity: string; bestMove: string | null }>;
}
