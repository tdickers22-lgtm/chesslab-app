import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';
import { plyCount, type NewGame } from '../sync/ingest';
import type { GameKind } from '../sync/kind';
import { markNetOk, markNetFail } from '../net/reachability';
import { CLIENT_NAME as USER_AGENT } from '../net/client';

const FETCH_TIMEOUT_MS = 45 * 1000;

function timeClassFor(speed: string | undefined): string {
  switch (speed) {
    case 'ultraBullet':
    case 'bullet':
      return 'bullet';
    case 'blitz':
      return 'blitz';
    case 'rapid':
      return 'rapid';
    case 'classical':
      return 'classical';
    case 'correspondence':
      return 'daily';
    default:
      return speed || 'unknown';
  }
}

const WINNERLESS_DRAW_STATUSES = new Set(['draw', 'stalemate', 'outoftime', 'timeout']);

function playerName(p: any): string | null {
  if (p?.user?.name) return p.user.name;
  if (p?.aiLevel != null) return `Stockfish level ${p.aiLevel}`;
  return null;
}
function playerId(p: any): string | null {
  return (p?.user?.id ?? p?.user?.name)?.toLowerCase() ?? null;
}

let insertStmt: Statement | null = null;

function kindOf(g: any): GameKind {
  if ([g.players?.white, g.players?.black].some((p) => p?.aiLevel != null || p?.user?.title === 'BOT')) return 'bot';
  return g.rated === false ? 'friend' : 'other';
}

export function mapLichessGame(g: any, username: string): (NewGame & { row: any[] }) | null {
  if (!g || g.variant && g.variant !== 'standard') return null;
  if (!g.pgn && !g.moves) return null;
  const uid = username.toLowerCase();
  const whiteId = playerId(g.players?.white);
  const blackId = playerId(g.players?.black);
  let color: 'white' | 'black';
  if (whiteId === uid) color = 'white';
  else if (blackId === uid) color = 'black';
  else return null;

  const me = color === 'white' ? g.players?.white : g.players?.black;
  const opp = color === 'white' ? g.players?.black : g.players?.white;

  const status: string = g.status || '';

  if (status === 'aborted' || status === 'noStart') return null;
  let result: string;
  if (g.winner === color) result = 'win';
  else if (g.winner && g.winner !== color) result = 'loss';

  else if (WINNERLESS_DRAW_STATUSES.has(status)) result = 'draw';

  else return null;

  const pgn: string = g.pgn || '';
  const plies = pgn ? plyCount(pgn) : (typeof g.moves === 'string' ? g.moves.trim().split(/\s+/).filter(Boolean).length : 0);
  const endMs = g.lastMoveAt ?? g.createdAt ?? Date.now();
  const endSec = Math.floor(endMs / 1000);
  const speed: string = g.speed;
  const timeClass = timeClassFor(speed);
  const timeControl = g.clock ? `${g.clock.initial}+${g.clock.increment}` : (speed === 'correspondence' ? 'correspondence' : null);
  const url = `https://lichess.org/${g.id}`;
  const eco = g.opening?.eco ?? null;
  const opening = g.opening?.name ?? null;

  const row = [
    'li_' + g.id, url, endSec, timeClass, timeControl,
    color, result, status || result,
    me?.rating ?? null, opp?.rating ?? null, playerName(opp),
    eco, opening, plies, pgn, typeof g.rated === 'boolean' ? Number(g.rated) : null, kindOf(g),
  ];
  return { id: 'li_' + g.id, url, time_class: timeClass, color, result, opening_name: opening, ply_count: plies, pgn, kind: kindOf(g), row };
}

export async function fetchLichessGames(username: string, max = 100): Promise<NewGame[]> {
  const u = username.trim();
  if (!u) throw new Error('username is required');
  const bounded = Math.max(1, Math.min(max, 300));
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(u)}` +
    `?max=${bounded}&pgnInJson=true&clocks=false&opening=true&moves=true`;

  let res: Response;
  try {
    res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/x-ndjson' },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    markNetOk('lichess.org');
  } catch (err) {
    markNetFail(err, 'lichess.org');
    const e: any = new Error(`Can't reach lichess.org, you appear to be offline. Everything else in ChessLab works without the internet; retry the import when you're back on.`);
    e.offline = true;
    throw e;
  }
  if (res.status === 404) throw new Error(`Lichess user "${u}" not found`);
  if (res.status === 429) throw new Error('Lichess rate limit hit (429), wait a minute and retry');
  if (!res.ok) throw new Error(`Lichess API HTTP ${res.status}`);

  let text: string;
  try { text = await res.text(); }
  catch (err) { markNetFail(err, 'lichess.org'); throw err; }
  const games: any[] = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try { games.push(JSON.parse(t)); } catch {  }
  }

  const fresh: NewGame[] = [];
  insertStmt ??= db.prepare(`INSERT OR IGNORE INTO games
    (id, url, end_time, time_class, time_control, color, result, result_detail,
     user_rating, opp_rating, opp_name, eco, opening_name, ply_count, pgn, rated, kind, analyzed, source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'lichess')`);
  const insert = insertStmt;
  const tx = db.transaction((objs: any[]) => {
    for (const g of objs) {
      const mapped = mapLichessGame(g, u);
      if (!mapped) continue;
      const info = insert.run(...mapped.row);
      if (info.changes > 0) {
        const { row, ...ng } = mapped;
        fresh.push(ng);
      }
    }
  });
  tx(games);
  return fresh;
}
