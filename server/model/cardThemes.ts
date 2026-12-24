import { classifyMistake } from '../analysis/motifs';
import { THEMES } from '../../shared/chess/detectors';
import { db } from '../db/index';

const TACTIC = new Set<string>(THEMES);
const list = (raw: string | null): string[] => { try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v.map(String) : []; } catch { return []; } };

export function cardThemes(gameId: string, ply: number): string[] | null {
  const m = db.prepare('SELECT fen, move_played, motifs, best_line FROM mistakes WHERE game_id = ? AND ply = ? -- all kinds: one card, by its own game').get(gameId, ply) as { fen: string; move_played: string; motifs: string | null; best_line: string | null } | undefined;
  if (!m) return null;
  const own = [...new Set(list(m.motifs).filter((t) => !t.startsWith('allowed:')))], asks = (t: string) => TACTIC.has(t) && !t.startsWith('mate');
  if (!own.some(asks)) return own;
  const found = new Set(classifyMistake({ fen: m.fen, played: m.move_played, bestLine: list(m.best_line), refuteLine: [] }));
  return own.filter((t) => !asks(t) || found.has(t));
}
