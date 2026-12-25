import { Chess } from 'chess.js';
import { db } from '../db/index';
import { posKey, START_FEN, type Color } from './tree';

export const GAMES = 1_500, RECENT = 200, PLIES = 24;

export interface Step { key: string; uci: string; san: string }
export interface Past {
  id: string; url: string | null; ts: number; color: Color; opening: string | null; timeClass: string;

  points: number; expected: number;

  recent: boolean;
  steps: Step[];
}
export interface Played { uci: string; san: string;  next: string; n: number; recent: number; points: number; expected: number; last: number }
export interface Pos { key: string; fen: string;  ply: number; mine: boolean; n: number; recent: number; points: number; expected: number; moves: Played[] }
export interface OpeningGames { stamp: string; games: Past[]; white: Map<string, Pos>; black: Map<string, Pos> }

interface Row { id: string; url: string | null; end_time: number; time_class: string; color: Color; result: string; user_rating: number | null; opp_rating: number | null; opening_name: string | null; pgn: string }

export function firstSans(pgn: string, plies = PLIES): string[] {
  const body = pgn.replace(/^\[[^\n]*\]\s*$/gm, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\([^()]*\)/g, ' ').replace(/\$\d+/g, ' ');
  const out: string[] = [];
  for (const t of body.split(/\s+/)) {
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(t)) break;
    const san = t.replace(/^\d+\.+/, '').replace(/[?!]+$/, '');
    if (!san || /^\.+$/.test(san)) continue;
    out.push(san);
    if (out.length >= plies) break;
  }
  return out;
}

export function breather(ms = 12): () => Promise<void> | undefined {
  let from = Date.now();
  return () => (Date.now() - from < ms ? undefined : new Promise<void>((r) => setImmediate(() => { from = Date.now(); r(); })));
}

export interface Next { fen: string; san: string; uci: string }

export class Moves {
  private seen = new Map<string, Next | null>();
  play(fen: string, san: string): Next | null {
    const k = `${fen}|${san}`;
    let v = this.seen.get(k);
    if (v === undefined) {
      try { const c = new Chess(fen), m = c.move(san); v = { fen: c.fen(), san: m.san, uci: m.from + m.to + (m.promotion ?? '') }; } catch { v = null; }
      this.seen.set(k, v);
    }
    return v;
  }
}

export const elo = (me: number | null, other: number | null): number => (me && other ? 1 / (1 + 10 ** ((other - me) / 400)) : 0.5);
const KINDS = "time_class IN ('rapid','blitz') AND pgn IS NOT NULL";
export function gamesStamp(): string {
  const r = db.prepare(`SELECT COUNT(*) n, MAX(end_time) t FROM rated_games WHERE ${KINDS}`).get() as { n: number; t: number | null };
  return `${r.n}:${r.t ?? 0}`;
}
export const gamesCount = (): number => Number(gamesStamp().split(':')[0]);

export interface CountOptions {  skip?: number; games?: number }
export async function countGames(o: CountOptions = {}): Promise<OpeningGames> {
  const stamp = gamesStamp(), rest = breather(), moves = new Moves();
  const rows = db.prepare(`SELECT id, url, end_time, time_class, color, result, user_rating, opp_rating, opening_name, pgn FROM rated_games
    WHERE ${KINDS} ORDER BY end_time DESC, id LIMIT ? OFFSET ?`).all(o.games ?? GAMES, o.skip ?? 0) as Row[];
  const out: OpeningGames = { stamp, games: [], white: new Map(), black: new Map() };
  for (const [i, r] of rows.entries()) {
    const book = out[r.color], points = r.result === 'win' ? 1 : r.result === 'draw' ? 0.5 : 0, expected = elo(r.user_rating, r.opp_rating), recent = i < RECENT;
    if (!book) continue;
    const steps: Step[] = [], seen = new Set<string>();
    let fen = START_FEN;
    for (const san of firstSans(r.pgn)) {
      const next = moves.play(fen, san);
      if (!next) break;
      const key = posKey(fen), ply = steps.length;
      steps.push({ key, uci: next.uci, san: next.san });
      let pos = book.get(key);
      if (!pos) book.set(key, (pos = { key, fen, ply, mine: (fen.split(' ')[1] === 'w') === (r.color === 'white'), n: 0, recent: 0, points: 0, expected: 0, moves: [] }));
      else if (ply < pos.ply) { pos.ply = ply; pos.fen = fen; }
      if (!seen.has(key)) {
        seen.add(key);
        let m = pos.moves.find((x) => x.uci === next.uci);
        if (!m) pos.moves.push((m = { uci: next.uci, san: next.san, next: posKey(next.fen), n: 0, recent: 0, points: 0, expected: 0, last: 0 }));
        for (const x of [pos, m]) { x.n++; x.points += points; x.expected += expected; if (recent) x.recent++; }
        m.last = Math.max(m.last, r.end_time);
      }
      fen = next.fen;
    }
    out.games.push({ id: r.id, url: r.url, ts: r.end_time, color: r.color, opening: r.opening_name, timeClass: r.time_class, points, expected, recent, steps });
    const pause = rest();
    if (pause) await pause;
  }
  for (const book of [out.white, out.black]) for (const p of book.values()) p.moves.sort((a, b) => b.n - a.n || b.last - a.last);
  return out;
}

let kept: Promise<OpeningGames> | null = null, keptStamp = '';

export function openingGames(): Promise<OpeningGames> {
  const stamp = gamesStamp();
  if (!kept || keptStamp !== stamp) {
    keptStamp = stamp;
    const mine = (kept = countGames());
    mine.catch(() => { if (kept === mine) kept = null; });
  }
  return kept;
}
