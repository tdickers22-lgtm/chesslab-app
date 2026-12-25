import { Chess } from 'chess.js';
import { db } from '../db/index';

export type Color = 'white' | 'black';

export const START_FEN = new Chess().fen();

export function posKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

export function colorChar(color: Color): 'w' | 'b' {
  return color === 'white' ? 'w' : 'b';
}

export interface Applied { uci: string; san: string; fen: string; }

export function applyUci(fen: string, uci: string): Applied | null {
  try {
    const c = new Chess(fen);
    const m = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
    return { uci, san: m.san, fen: c.fen() };
  } catch {
    return null;
  }
}

export function importLine(color: Color, pgn: string): { sans: string[] } {
  const c = new Chess();
  try { c.loadPgn(pgn); } catch { throw new Error('These moves cannot be read. Write them like 1. e4 c5 2. Nf3.'); }
  const history = c.history({ verbose: true });
  if (!history.length) throw new Error('There are no moves in it.');
  if (history[0].before !== START_FEN) throw new Error('A line has to start from the first move.');
  const mine = colorChar(color), now = Date.now();
  const rows = db.prepare("SELECT id, fen, move FROM repertoire_moves WHERE color = ? AND source = 'import'").all(color) as Array<{ id: number; fen: string; move: string }>;
  const insert = db.prepare("INSERT INTO repertoire_moves (color, fen, move, san, parent_fen, source, created) VALUES (?, ?, ?, ?, ?, 'import', ?)");
  const drop = db.prepare('DELETE FROM repertoire_moves WHERE id = ?'), unchoose = db.prepare('DELETE FROM opening_choices WHERE color = ? AND pos = ? AND move <> ?');
  db.transaction(() => {
    let parent = '';
    for (const m of history) {
      const key = posKey(m.before), uci = m.from + m.to + (m.promotion || ''), here = rows.filter((r) => posKey(r.fen) === key);
      if (m.before.split(' ')[1] === mine) {
        for (const r of here) if (r.move !== uci) drop.run(r.id);
        unchoose.run(color, key, uci);
      }
      if (!here.some((r) => r.move === uci)) insert.run(color, m.before, uci, m.san, parent, now);
      parent = m.before;
    }
  })();
  return { sans: history.map((m) => m.san) };
}
