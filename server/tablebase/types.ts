export type Category =
  | 'win' | 'cursed-win' | 'maybe-win' | 'draw'
  | 'blessed-loss' | 'maybe-loss' | 'loss' | 'unknown';

export interface TbMove { uci: string; san: string; category: Category; dtz: number | null; dtm: number | null; zeroing?: boolean;  mate?: boolean; }

export interface TbResult {
  category: Category;
  dtz: number | null;
  dtm: number | null;
  checkmate: boolean;
  stalemate: boolean;
  insufficient_material: boolean;
  moves: TbMove[];
}
