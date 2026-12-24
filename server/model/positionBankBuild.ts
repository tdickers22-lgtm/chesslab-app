import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import type { Engine } from '../engine/uci';
import type { EngineEval } from '../../shared/types';
import { materialAfterLine } from '../../shared/chess/material';
import { BUILD, RULE, isDefence, isQuiet, twoClass, type BankItem, type DefendItem, type Limits, type QuietItem, type Scored, type TwoItem } from './positionBank';

type DB = Database.Database;
export const NODES = { quiet: 400_000, two: 200_000, defend: 400_000 } as const;

export const LAST = { quiet: 1_600_000, two: 400_000, defend: 800_000 } as const;
const LINES = { quiet: 5, defend: 4 } as const;

const LOOK: Limits = { ...BUILD, many: 4, near: 0.05, even: [0.22, 0.82] };

const AFTER = 6;

export interface Sources { player?: DB; puzzles: DB; masters?: DB | null }
export type Search = (fen: string, o: { nodes: number; multipv?: number; searchmoves?: string[] }) => Promise<EngineEval[]>;
export const searchOf = (e: Engine): Search => (fen, o) => e.evaluate(fen, { ...o, fresh: true });

export function rngOf(seed: number, i: number): () => number {
  let a = (Math.imul(seed, 0x9e3779b1) ^ Math.imul(i + 1, 0x85ebca6b)) >>> 0;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const idOf = (...x: string[]) => createHash('sha1').update(x.join('|')).digest('hex').slice(0, 12);
const mv = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
export const menOf = (fen: string) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
const noOf = (fen: string) => Number(fen.split(' ')[5]) || 1;
const cpOf = (e: Pick<EngineEval, 'cp' | 'mate'>) => (e.mate !== null ? (e.mate > 0 ? 20_000 - e.mate : -20_000 - e.mate) : e.cp ?? 0);

const distinct = (l: EngineEval[]): EngineEval[] => l.filter((x, k) => l.findIndex((y) => y.bestMove === x.bestMove) === k);
const scored = (l: EngineEval[]): Scored[] => distinct(l).map((x) => [x.bestMove, cpOf(x)]);

const five = async (search: Search, fen: string, nodes: number): Promise<EngineEval[]> => distinct(await search(fen, { nodes, multipv: LINES.quiet + 1 })).slice(0, LINES.quiet);
const step = (fen: string, u: string): string | null => { try { const c = new Chess(fen); c.move(mv(u)); return c.isGameOver() ? null : c.fen(); } catch { return null; } };

const dead = (s: readonly Scored[]): boolean => s.every(([, cp]) => Math.abs(cp) <= 5);

interface PuzzleRow { id: string; fen: string; moves: string }

function drawPuzzle(db: DB, rnd: () => number): PuzzleRow | null {
  const max = (db.prepare('SELECT MAX(rowid) m FROM puzzles').get() as { m: number | null }).m ?? 0;
  const one = db.prepare('SELECT id, fen, moves, rating, popularity, nb_plays FROM puzzles WHERE rowid = ?');
  for (let k = 0; k < 200; k++) {
    const r = one.get(1 + Math.floor(rnd() * max)) as (PuzzleRow & { rating: number; popularity: number; nb_plays: number }) | undefined;
    if (r && r.rating >= 1200 && r.rating <= 2400 && r.popularity >= 80 && r.nb_plays >= 60) return r;
  }
  return null;
}

export interface Look { no: number; men: number; up: number; takes: boolean }
const WORTH: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function aheadOf(fen: string): number {
  const [men, side] = fen.split(' ');
  let w = 0;
  for (const c of men) { const v = WORTH[c.toLowerCase()]; if (v) w += c === c.toLowerCase() ? -v : v; }
  return side === 'b' ? -w : w;
}
export const lookOf = (fen: string, uci: string): Look => ({ no: noOf(fen), men: menOf(fen), up: aheadOf(fen), takes: !!new Chess(fen).move(mv(uci)).captured });

export function lookAfter(before: string, last: string): Look & { check: boolean } {
  const c = new Chess(before), m = c.move(mv(last)), fen = c.fen();
  return { no: noOf(fen), men: menOf(fen), up: aheadOf(fen), takes: !!m.captured, check: c.inCheck() };
}

export const alike = (a: Look, b: Look, wide = false): boolean => a.takes === b.takes && Math.abs(a.no - b.no) <= (wide ? 4 : 2) && Math.abs(a.men - b.men) <= (wide ? 4 : 2) && Math.abs(a.up - b.up) <= 1 && Math.sign(a.up) === Math.sign(b.up);

interface Seen { game: string; prev: string; last: string; fen: string; played: string }

function drawMaster(db: DB, rnd: () => number, like: string, fits: (g: Seen) => boolean = () => true): Seen | null {
  const max = (db.prepare('SELECT MAX(rowid) m FROM games -- all kinds: the master games, not his').get() as { m: number }).m;
  const one = db.prepare('SELECT id, white_elo w, black_elo b, ply, engine FROM games WHERE rowid = ? -- all kinds: the master games, not his'), text = db.prepare('SELECT san FROM moves WHERE game_id = ?').pluck();
  const at = (noOf(like) - 1) * 2 + (like.split(' ')[1] === 'b' ? 1 : 0), men = menOf(like);
  if (at < 8) return null;
  for (let k = 0, tried = 0; k < 600 && tried < 30; k++) {
    const g = one.get(1 + Math.floor(rnd() * max)) as { id: string; w: number | null; b: number | null; ply: number; engine: number } | undefined;
    if (!g || g.engine || !g.w || !g.b || g.w < 2000 || g.b < 2000 || g.ply < at + 1) continue;
    tried++;
    const san = String(text.get(g.id) ?? '').split(' ');
    try {
      const c = new Chess();
      for (let i = 0; i < at - 1; i++) c.move(san[i]);
      const prev = c.fen(), last = c.move(san[at - 1]).lan, fen = c.fen();
      if (Math.abs(menOf(fen) - men) > 1) continue;
      const x: Seen = { game: g.id, prev, last, fen, played: c.move(san[at]).lan };
      if (fits(x)) return x;
    } catch {  }
  }
  return null;
}

export function gameAt(pgn: string, ply: number): { prev: string; last: string; fen: string } | null {
  try {
    const c = new Chess();
    if (/\[FEN |\(/.test(pgn)) {
      c.loadPgn(pgn);
      const h = c.history({ verbose: true }), m = h[ply - 2];
      return m && h[ply - 1] ? { prev: m.before, last: m.lan, fen: h[ply - 1].before } : null;
    }
    const san = pgn.replace(/^\s*\[.*\]\s*$/gm, ' ').replace(/\{[^}]*\}/g, ' ').replace(/\$\d+/g, ' ').split(/\s+/).map((x) => x.replace(/^\d+\.+/, '')).filter((x) => x && !/^(1-0|0-1|1\/2-1\/2|\*)$/.test(x));
    if (ply < 2 || !san[ply - 1]) return null;
    for (let i = 0; i < ply - 2; i++) c.move(san[i]);
    const m = c.move(san[ply - 2]);
    return { prev: m.before, last: m.lan, fen: m.after };
  } catch { return null; }
}

export async function makeQuiet(s: Sources, search: Search, seed: number, i: number, l: Limits = BUILD): Promise<QuietItem | null> {
  const rnd = rngOf(seed, i), p = drawPuzzle(s.puzzles, rnd);
  const like = p && step(p.fen, p.moves.split(' ')[0]);
  const g = like && s.masters ? drawMaster(s.masters, rnd, like) : null;
  if (!g || new Chess(g.fen).isGameOver()) return null;

  const look = scored(await five(search, g.fen, NODES.quiet / 10));
  if (dead(look) || !isQuiet(look, [], LOOK)) return null;
  const lines = await five(search, g.fen, NODES.quiet);
  if (!isQuiet(scored(lines), swings(g.fen, lines), l)) return null;
  return confirm({ kind: 'quiet', id: `q${idOf(g.fen)}`, i, men: menOf(g.fen), no: noOf(g.fen), fen: g.prev, last: g.last, lines: scored(lines), game: g.game }, search);
}

export const swings = (fen: string, lines: EngineEval[], cut = 10): number[] => lines.map((x) => { const m = materialAfterLine(fen, (x.pv ?? []).slice(0, cut)); return Math.min(m.swing, Math.max(m.delta, m.swing - 1)); });

function forcing(fen: string, uci: string): boolean {
  const c = new Chess(fen), m = c.move(mv(uci));
  return !!m.captured || !!m.promotion || c.inCheck();
}

async function two(search: Search, fen: string, played: string, other: string | null, want: 'bad' | 'fine', l: Limits): Promise<Pick<TwoItem, 'a' | 'b' | 'bad' | 'after'> | null> {
  const root = await search(fen, { nodes: NODES.two, multipv: want === 'fine' ? 3 : 1 });

  const a = other && other !== played ? other : root.find((x) => x.bestMove !== played)?.bestMove;
  if (!a || a.slice(0, 4) === played.slice(0, 4)) return null;
  const [x] = await search(fen, { nodes: NODES.two, searchmoves: [a] }), [y] = await search(fen, { nodes: NODES.two, searchmoves: [played] });
  const best = Math.max(cpOf(root[0]), cpOf(x), cpOf(y));
  if (twoClass(best, cpOf(x), cpOf(y), l) !== want) return null;
  const after = (e: EngineEval) => (e.pv ?? []).slice(1, 1 + AFTER);
  return { a: [a, cpOf(x)], b: [played, cpOf(y)], bad: want === 'bad', after: { a: after(x), b: after(y) } };
}

export function isTense(fen: string): boolean {
  let c: Chess;
  try { c = new Chess(fen); } catch { return false; }
  const opp = c.turn() === 'w' ? 'b' : 'w', near = new Set<string>();
  let pieces = 0;
  for (const row of c.board()) for (const p of row) if (p && p.color === opp && p.type !== 'p' && p.type !== 'k') pieces++;
  if (pieces < 3) return false;
  for (const r of opp === 'b' ? [1, 2, 3, 4] : [5, 6, 7, 8]) for (const f of 'abcdefgh') for (const a of c.attackers(`${f}${r}` as any, opp)) {
    const t = c.get(a)?.type;
    if (t && t !== 'p' && t !== 'k') near.add(a);
  }
  return near.size >= 2;
}

export async function makeTwo(s: Sources, search: Search, seed: number, i: number, l: Limits = BUILD): Promise<TwoItem | null> {
  const p = drawPuzzle(s.puzzles, rngOf(seed, i));
  if (!p || noOf(p.fen) < 6 || !isTense(p.fen)) return null;
  const played = p.moves.split(' ')[0], t = await two(search, p.fen, played, null, 'bad', l);
  return t && confirm<TwoItem>({ kind: 'two', id: `t${idOf(p.fen, played)}`, i, men: menOf(p.fen), no: noOf(p.fen), fen: p.fen, src: 'puzzle', ...t }, search);
}

export async function makeSafe(s: Sources, search: Search, seed: number, like: TwoItem, l: Limits = BUILD): Promise<TwoItem | null> {
  const rnd = rngOf(seed + 1, like.i), look = lookOf(like.fen, like.b[0]);
  for (let k = 0; k < 16 && s.masters; k++) {
    const g = drawMaster(s.masters, rnd, like.fen, (x) => isTense(x.fen) && alike(look, lookOf(x.fen, x.played), k > 7));
    const t = g && await two(search, g.fen, g.played, null, 'fine', l);
    const x = t && await confirm<TwoItem>({ kind: 'two', id: `t${idOf(g.fen, g.played)}`, i: like.i, men: menOf(g.fen), no: noOf(g.fen), fen: g.fen, src: 'master', ...t, game: g.game, like: like.id }, search);
    if (x) return x;
  }
  return null;
}

interface OwnMove { game: string; ply: number; fen: string; played: string }

export function ownMistakes(player: DB, limit: number): OwnMove[] {
  return player.prepare(`SELECT m.game_id game, m.ply, m.fen, m.move_played played FROM rated_mistakes m JOIN games g ON g.id = m.game_id
    WHERE g.time_class IS NOT 'bullet' AND m.severity IN ('blunder', 'mistake') AND m.ply BETWEEN 11 AND 80 AND m.fen IS NOT NULL AND m.move_played IS NOT NULL
      AND m.eval_before > -150 AND m.eval_after < 100 ORDER BY g.end_time DESC, m.ply LIMIT ?`).all(limit) as OwnMove[];
}

export function ownGoodMoves(player: DB, games: number): Array<OwnMove & { look: Look }> {
  const good = player.prepare("SELECT ply FROM move_labels WHERE game_id = ? AND label IN ('best', 'excellent', 'good', 'great') AND ply BETWEEN 11 AND 80");
  const out: Array<OwnMove & { look: Look }> = [];
  for (const g of player.prepare("SELECT id, pgn, color FROM rated_games WHERE time_class IS NOT 'bullet' AND pgn IS NOT NULL ORDER BY end_time DESC LIMIT ?").all(games) as Array<{ id: string; pgn: string; color: string }>) {
    let h: Array<{ before: string; lan: string }> = [];
    try { const c = new Chess(); c.loadPgn(g.pgn); h = c.history({ verbose: true }); } catch { continue; }
    for (const { ply } of good.all(g.id) as Array<{ ply: number }>) {
      const m = h[ply - 1];
      if (m && (ply % 2 === 1) === (g.color === 'white') && isTense(m.before)) out.push({ game: g.id, ply, fen: m.before, played: m.lan, look: lookOf(m.before, m.lan) });
    }
  }
  return out;
}
export async function makeOwnTwo(m: OwnMove, search: Search, i: number, l: Limits = BUILD): Promise<TwoItem | null> {
  return isTense(m.fen) ? ownPair(m, search, i, 'bad', l) : null;
}
async function ownPair(m: OwnMove, search: Search, i: number, want: 'bad' | 'fine', l: Limits, like?: string): Promise<TwoItem | null> {
  const t = await two(search, m.fen, m.played, null, want, l);
  return t && confirm<TwoItem>({ kind: 'two', id: `o${idOf(m.fen, m.played)}`, i, men: menOf(m.fen), no: noOf(m.fen), fen: m.fen, src: 'own', ...t, game: m.game, ply: m.ply, ...(like ? { like } : {}) }, search);
}

export async function makeOwnSafe(pool: ReadonlyArray<OwnMove & { look: Look }>, take: (m: OwnMove) => boolean, search: Search, seed: number, like: TwoItem, l: Limits = BUILD): Promise<TwoItem | null> {
  const rnd = rngOf(seed + 1, like.i), look = lookOf(like.fen, like.b[0]);
  for (const wide of [false, true]) {
    const near = pool.filter((m) => m.game !== like.game && alike(look, m.look, wide)).map((m) => ({ m, k: rnd() })).sort((a, b) => a.k - b.k).slice(0, 10);
    for (const { m } of near) { const x = take(m) ? await ownPair(m, search, like.i, 'fine', l, like.id) : null; if (x) return x; }
  }
  return null;
}

export function ownDefences(player: DB, limit: number): Array<{ game: string; ply: number; played: string; pgn: string }> {
  return player.prepare(`SELECT m.game_id game, m.ply, m.move_played played, g.pgn FROM rated_mistakes m JOIN games g ON g.id = m.game_id
    WHERE g.time_class IS NOT 'bullet' AND m.severity IN ('blunder', 'mistake') AND m.ply > 12 AND m.eval_before BETWEEN -400 AND 10 AND g.pgn IS NOT NULL
    ORDER BY g.end_time DESC, m.ply LIMIT ?`).all(limit) as Array<{ game: string; ply: number; played: string; pgn: string }>;
}
export async function makeDefend(m: { game: string; ply: number; played: string; pgn: string }, search: Search, i: number, l: Limits = BUILD): Promise<DefendItem | null> {
  const g = gameAt(m.pgn, m.ply);
  if (!g) return null;
  const lines = scored(await search(g.fen, { nodes: NODES.defend, multipv: LINES.defend }));
  if (!isDefence(lines, l) || lines[0][0] === m.played) return null;
  return confirm({ kind: 'defend', id: `d${idOf(g.fen)}`, i, men: menOf(g.fen), no: noOf(g.fen), fen: g.prev, last: g.last, his: m.played, lines, game: m.game, ply: m.ply }, search);
}

async function again<T extends BankItem>(x: T, search: Search, n: number, l: Limits, cuts: readonly number[], strict = false): Promise<{ item: T | null; now: string; anyLine: boolean }> {
  if (x.kind === 'two') {
    const [root] = await search(x.fen, { nodes: n }), [a] = await search(x.fen, { nodes: n, searchmoves: [x.a[0]] }), [b] = await search(x.fen, { nodes: n, searchmoves: [x.b[0]] });
    const c = twoClass(Math.max(cpOf(root), cpOf(a), cpOf(b)), cpOf(a), cpOf(b), l), after = (e: EngineEval) => (e.pv ?? []).slice(1, 1 + AFTER);
    return { item: c === (x.bad ? 'bad' : 'fine') ? { ...x, n, a: [x.a[0], cpOf(a)], b: [x.b[0], cpOf(b)], after: { a: after(a), b: after(b) } } : null, now: `${c} ${cpOf(root)} ${cpOf(a)} ${cpOf(b)}`, anyLine: true };
  }
  const fen = step(x.fen, x.last)!, lines = x.kind === 'quiet' ? await five(search, fen, n) : await search(fen, { nodes: n, multipv: LINES[x.kind] }), s = scored(lines);
  const calm = (ls: EngineEval[]) => cuts.every((cut) => isQuiet(s, swings(fen, ls, cut), l)), anyLine = x.kind !== 'quiet' || calm(lines);
  const ok = x.kind === 'quiet' ? !(strict && dead(s)) && (strict ? anyLine : calm(lines.filter((y) => forcing(fen, y.bestMove)))) : isDefence(s, l) && s[0][0] !== x.his;
  return { item: ok ? { ...x, n, lines: s } : null, now: `${s.map((y) => y.join(' ')).join(', ')} | ${swings(fen, lines).join(' ')}`, anyLine };
}

const PLAIN = 1_600_000;

export async function confirm<T extends BankItem>(x: T, search: Search): Promise<T | null> {
  let y: T | null = x;
  for (let n = 2 * (x.n ?? NODES[x.kind]); y && n <= LAST[x.kind]; n *= 2) y = (await (n < PLAIN ? again<T>(y, search, n, BUILD, [6, 8, 10, 14], true) : again<T>(y, search, n, RULE, [10]))).item;
  return y;
}

export async function recheck(x: BankItem, search: Search): Promise<{ same: boolean; calm: boolean; now: string }> {
  const r = await again(x, search, 2 * (x.n ?? NODES[x.kind]), RULE, [10]);
  return { same: r.item !== null, calm: r.item !== null && r.anyLine, now: r.now };
}
