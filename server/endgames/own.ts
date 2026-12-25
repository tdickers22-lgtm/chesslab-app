import { Chess } from 'chess.js';
import { db } from '../db/index';

const side = (fen: string): 'white' | 'black' => (fen.split(' ')[1] === 'b' ? 'black' : 'white');

export interface ResolvedRef {
  gameId: string;

  ply: number;

  startPly: number;
  fen: string;
  side: 'white' | 'black';
  gameUrl: string | null;
  oppName: string | null;

  ts: number | null;

  movePlayed: string | null;
  severity: string | null;

  evalBefore: number | null;
}

export function ownRef(raw: unknown): { gameId: string; ply: number } | null {
  if (typeof raw !== 'string') return null;
  const at = raw.lastIndexOf(':');
  if (at <= 0) return null;
  const gameId = raw.slice(0, at).trim();
  const ply = Number(raw.slice(at + 1));
  if (!gameId || !Number.isInteger(ply) || ply < 1) return null;
  return { gameId, ply };
}

const REF_CACHE_CAP = 256;
const refCache = new Map<string, ResolvedRef>();

export function resolveRef(ref: string): ResolvedRef | null {
  const hit = refCache.get(ref);
  if (hit) { refCache.delete(ref); refCache.set(ref, hit); return hit; }
  const parsed = ownRef(ref);
  const value = parsed ? resolveUncached(parsed.gameId, parsed.ply) : null;

  if (!value) return null;
  refCache.set(ref, value);
  if (refCache.size > REF_CACHE_CAP) {
    const oldest = refCache.keys().next().value;
    if (oldest !== undefined) refCache.delete(oldest);
  }
  return value;
}

function resolveUncached(gameId: string, ply: number): ResolvedRef | null {
  const game = db.prepare('SELECT id, color, pgn, url, opp_name, end_time FROM games WHERE id = ?').get(gameId) as
    { id: string; color: string | null; pgn: string | null; url: string | null; opp_name: string | null; end_time: number | null } | undefined;
  if (!game || !game.pgn) return null;
  const his: 'white' | 'black' = game.color === 'black' ? 'black' : 'white';
  const mistake = db.prepare("SELECT fen, move_played, NULLIF(severity, 'none') severity, eval_before FROM mistakes WHERE game_id = ? AND ply = ?").get(gameId, ply) as
    { fen: string | null; move_played: string | null; severity: string | null; eval_before: number | null } | undefined;

  let fen: string;
  let startPly = ply;

  if (mistake?.fen && side(mistake.fen) === his) {
    fen = mistake.fen;
  } else {
    let hist: Array<{ before: string; after: string }>;
    try { const c = new Chess(); c.loadPgn(game.pgn); hist = c.history({ verbose: true }); }
    catch { return null; }
    if (ply > hist.length) return null;
    fen = hist[ply - 1].before;
    if (side(fen) !== his) { fen = hist[ply - 1].after; startPly = ply + 1; }

    try { if (new Chess(fen).isGameOver()) return null; } catch { return null; }
  }

  let evalBefore: number | null = mistake?.eval_before ?? null;
  if (evalBefore == null) {
    const row = db.prepare('SELECT cp FROM evals WHERE game_id = ? AND ply = ?').get(gameId, startPly) as { cp: number | null } | undefined;

    if (row?.cp != null) evalBefore = his === 'white' ? row.cp : -row.cp;
  }

  return {
    gameId, ply, startPly, fen, side: his,
    gameUrl: game.url,
    oppName: game.opp_name,
    ts: game.end_time,
    movePlayed: mistake?.move_played ?? null,
    severity: mistake?.severity ?? null,
    evalBefore,
  };
}
