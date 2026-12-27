import { db } from '../db/index';
import { firstSans } from '../repertoire/games';
import { namesByPosition } from '../repertoire/names';
import { posKey } from '../repertoire/tree';
import { Chess } from 'chess.js';

export const BOT = 'Stockfish';

export async function openingOf(sans: readonly string[]): Promise<string | null> {
  const names = await namesByPosition(), c = new Chess();
  let name: string | null = null;
  for (const san of sans.slice(0, 24)) {
    try { c.move(san); } catch { break; }
    name = names.get(posKey(c.fen())) ?? name;
  }
  return name;
}

export async function nameBotGames(): Promise<number> {
  db.prepare("UPDATE games SET opp_name = ? WHERE id LIKE 'coach-%' AND opp_name = 'Coach'").run(BOT);
  const rows = db.prepare("SELECT id, pgn FROM games WHERE opening_name IS NULL AND pgn IS NOT NULL AND (id LIKE 'coach-%' OR id LIKE 'voice-%') -- all kinds: these are the bots").all() as Array<{ id: string; pgn: string }>;
  let n = 0;
  for (const r of rows) {
    if (/^\[FEN /m.test(r.pgn)) continue;
    const name = await openingOf(firstSans(r.pgn));
    if (name) { db.prepare('UPDATE games SET opening_name = ? WHERE id = ?').run(name, r.id); n++; }
  }
  return n;
}
