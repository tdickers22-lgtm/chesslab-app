import { Chess } from 'chess.js';
import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../db/index';
import { isMe } from '../../shared/identity';
import { keepTheirAccuracy } from './theirAccuracy';
import { archiveKind, type GameKind } from './kind';
import { keepRated } from './ratedFlag';

const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);

export function resultFor(record: any): { result: string; detail: string } {
  const r = record.result;
  if (r === 'win') return { result: 'win', detail: 'win' };
  if (DRAWS.has(r)) return { result: 'draw', detail: r };
  return { result: 'loss', detail: r };
}

export function openingFromEcoUrl(url: string | undefined): string | null {
  if (!url) return null;
  const seg = url.split('/openings/')[1];
  if (!seg) return null;

  return seg.replace(/-\d+.*$/, '').replace(/\.+.*$/, '').replace(/-/g, ' ').trim() || null;
}

export function header(pgn: string, tag: string): string | undefined {
  return pgn.match(new RegExp(`\\[${tag} "([^"]*)"\\]`))?.[1];
}

export function plyCount(pgn: string): number {
  try {
    const chess = new Chess();
    chess.loadPgn(pgn);
    return chess.history().length;
  } catch {
    return 0;
  }
}

export interface NewGame {
  id: string;
  url: string;
  time_class: string;
  color: 'white' | 'black';
  result: string;
  opening_name: string | null;
  ply_count: number;
  pgn: string;
  kind: GameKind | null;
}

let insertStmt: Statement | null = null;
let adoptStmt: Statement | null = null;
const idKnown = db.prepare('SELECT 1 FROM games WHERE id = ?');
const urlKnown = db.prepare('SELECT id FROM games WHERE url = ? LIMIT 1').pluck();

const EARLY_KEY = 'sync_early_games';
function earlyGames(): Set<string> {
  try { const v = JSON.parse(getMeta(EARLY_KEY) || '[]') as unknown; return new Set(Array.isArray(v) ? v.map(String) : []); }
  catch { return new Set(); }
}
const ratingBefore = db.prepare(`SELECT user_rating FROM games
  WHERE time_class = ? AND end_time < ? AND COALESCE(source, 'chesscom') = 'chesscom' ORDER BY end_time DESC LIMIT 1`).pluck();
let settleStmt: Statement | null = null;

export function ingestRecords(records: any[], { early = false }: { early?: boolean } = {}): NewGame[] {
  const fresh: NewGame[] = [];
  const waiting = earlyGames(), before = waiting.size;
  let settled = false;
  settleStmt ??= db.prepare('UPDATE games SET rated = ?, kind = ?, url = ?, user_rating = ?, opp_rating = ? WHERE id = ?');
  const settle = settleStmt;
  insertStmt ??= db.prepare(`INSERT OR IGNORE INTO games
    (id, url, end_time, time_class, time_control, color, result, result_detail,
     user_rating, opp_rating, opp_name, eco, opening_name, ply_count, pgn, rated, kind)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);

  adoptStmt ??= db.prepare(`UPDATE games SET rated = ?, kind = ?, source = 'chesscom', end_time = ?, time_class = ?,
    user_rating = ?, opp_rating = ? WHERE id = ? AND source = 'pgn'`);
  const insert = insertStmt, adopt = adoptStmt;
  const tx = db.transaction((games: any[]) => {
    for (const g of games) {
      if (g.rules !== 'chess' || !g.pgn) continue;
      const isWhite = isMe(g.white?.username);
      const me = isWhite ? g.white : g.black;
      const opp = isWhite ? g.black : g.white;
      if (!me || !opp) continue;
      if (me.result === 'aborted' || opp.result === 'aborted') continue;
      const id = g.uuid ?? g.url;

      if (!early && waiting.size) {
        const mine = waiting.has(id) ? id : waiting.has(g.url) ? g.url : null;
        const said = mine ? archiveKind(g) : null;
        if (mine && said?.kind) {
          settle.run(said.rated, said.kind, g.url, me.rating, opp.rating, mine);
          waiting.delete(mine);
          settled = true;
        }
      }
      if (idKnown.get(id)) continue;
      const { result, detail } = resultFor(me);
      if (early) {

        const was = ratingBefore.get(g.time_class, g.end_time) as number | undefined;
        g.rated = was === undefined || was !== me.rating || result === 'draw';
      }
      const { rated, kind } = archiveKind(g);
      const pasted = g.url ? urlKnown.get(g.url) : undefined;
      if (pasted && early) continue;
      if (pasted) { adopt.run(rated, kind, g.end_time, g.time_class, me.rating, opp.rating, pasted); continue; }
      const eco = header(g.pgn, 'ECO') ?? null;
      const opening = openingFromEcoUrl(header(g.pgn, 'ECOUrl'));
      const plies = plyCount(g.pgn);
      const info = insert.run(
        id, g.url, g.end_time, g.time_class, g.time_control,
        isWhite ? 'white' : 'black', result, detail,
        me.rating, opp.rating, opp.username, eco, opening, plies, g.pgn, rated, kind,
      );
      if (info.changes > 0) {
        if (early) waiting.add(id);
        fresh.push({
          id, url: g.url, time_class: g.time_class,
          color: isWhite ? 'white' : 'black', result,
          opening_name: opening, ply_count: plies, pgn: g.pgn, kind,
        });
      }
    }
    if (!early) { keepRated(games); keepTheirAccuracy(games); }
    if (settled || waiting.size !== before) setMeta(EARLY_KEY, JSON.stringify([...waiting].slice(-200)));
  });
  tx(records);
  return fresh;
}
