import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BookFacts, BookGame, BookPlace, BookPlaces } from '../../shared/books';
import { tick, withPage } from '../../shared/books';
import { db, setMeta } from '../db/index';
import { breather, gamesStamp, Moves, openingGames } from '../repertoire/games';
import { namesByPosition } from '../repertoire/names';
import { problemLines } from '../repertoire/problems';
import { posKey, START_FEN, type Color } from '../repertoire/tree';
import { linesView } from '../repertoire/view';
import { sectionRatings } from './ratings';

const KEY = 'books.';
export const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;
const MAX_PAGE = 5_000;
export const isPage = (v: unknown): v is number => Number.isInteger(v) && (v as number) > 0 && (v as number) <= MAX_PAGE;

function placeFrom(text: string): BookPlace | null {
  try {
    const p = JSON.parse(text) as Partial<BookPlace>;
    if (!isPage(p.page)) return null;
    return {
      page: p.page, at: Number.isFinite(p.at) ? Number(p.at) : 0,
      seen: (Array.isArray(p.seen) ? p.seen : []).filter((r) => Array.isArray(r) && isPage(r[0]) && isPage(r[1]) && r[0] <= r[1]),
      read: (Array.isArray(p.read) ? p.read : []).filter((n) => Number.isInteger(n) && isPage(Math.abs(n))),
    };
  } catch { return null; }
}
export function bookPlaces(): BookPlaces {
  const rows = db.prepare("SELECT key, value FROM meta WHERE key GLOB 'books.*'").all() as Array<{ key: string; value: string }>;
  return Object.fromEntries(rows.flatMap((r) => { const p = placeFrom(r.value); return p ? [[r.key.slice(KEY.length), p]] : []; }));
}
export interface Change {  page?: number;  seen?: boolean;  chapter?: number; read?: boolean;  at?: number }
export function moveBook(slug: string, c: Change, now = Date.now()): BookPlace {
  const had = bookPlaces()[slug], p: BookPlace = had ?? { page: c.page ?? c.chapter ?? 1, at: 0, seen: [], read: [] };
  const at = Math.min(c.at ?? now, now);
  if (c.page !== undefined && at >= p.at) { p.page = c.page; p.at = at; }
  if (c.page !== undefined && c.seen) p.seen = withPage(p.seen, c.page);
  if (c.chapter !== undefined && c.read !== undefined) { p.read = tick(p.read, c.chapter, c.read); if (!p.at) p.at = at; }
  setMeta(KEY + slug, JSON.stringify(p));
  return p;
}

const HERE = path.dirname(fileURLToPath(import.meta.url));

export const booksDir = (): string | null => ['../../web/dist/books', '../../web/public/books'].map((d) => path.resolve(HERE, d)).find((d) => fs.existsSync(d)) ?? null;

interface Listed { slug: string; games: Array<{ n: number; title: string; page: number; moves: string; fen?: string }> }
function booksOnBoard(dir: string): Listed[] {
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json') && !f.endsWith('.licence.json')).sort().flatMap((f) => {
    try { return [{ slug: f.slice(0, -5), games: (JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) as { games: Listed['games'] }).games }]; } catch { return []; }
  });
}

const MIN_PLIES = 5, MAX_PLIES = 18, MIN_TIMES = 5, KEEP = 60;

export async function gamesLikeHis(dir = booksDir()): Promise<BookGame[]> {
  if (!dir) return [];
  const [his, names] = await Promise.all([openingGames(), namesByPosition()]), moves = new Moves(), rest = breather(), out: BookGame[] = [];
  for (const book of booksOnBoard(dir)) {
    for (const g of book.games) {
      if (g.fen || !g.moves) continue;
      let fen = START_FEN, opening: string | null = null, missed = 0;
      let best: { color: Color; plies: number; times: number; opening: string } | null = null;
      for (const [i, san] of g.moves.split(' ', MAX_PLIES).entries()) {
        const next = moves.play(fen, san);
        if (!next) break;
        fen = next.fen;
        const key = posKey(fen);
        opening = names.get(key) ?? opening;
        const [w, b] = [his.white.get(key)?.n ?? 0, his.black.get(key)?.n ?? 0], times = Math.max(w, b);
        if (times < MIN_TIMES) { if (++missed > 2) break; continue; }
        missed = 0;
        if (i + 1 >= MIN_PLIES && opening) best = { color: w >= b ? 'white' : 'black', plies: i + 1, times, opening };
      }
      if (best) out.push({ slug: book.slug, n: g.n, title: g.title, page: g.page, ...best });
      const pause = rest();
      if (pause) await pause;
    }
  }
  return out.sort((a, b) => b.plies - a.plies || b.times - a.times || a.slug.localeCompare(b.slug) || a.n - b.n).slice(0, KEEP);
}
let kept: { stamp: string; games: Promise<BookGame[]> } | null = null;
function likeHis(): Promise<BookGame[]> {
  const stamp = gamesStamp();
  if (kept?.stamp !== stamp) {
    const games = gamesLikeHis();
    kept = { stamp, games };
    games.catch(() => { if (kept?.games === games) kept = null; });
  }
  return kept!.games;
}

export async function bookFacts(): Promise<BookFacts> {
  const none = <T>(e: unknown): T[] => { console.error('[books]', e); return []; };

  const problems = await problemLines().catch(none<Awaited<ReturnType<typeof problemLines>>[number]>);
  const white = await linesView('white').then((v) => v.openings, none<Awaited<ReturnType<typeof linesView>>['openings'][number]>);
  const black = await linesView('black').then((v) => v.openings, none<Awaited<ReturnType<typeof linesView>>['openings'][number]>);
  const games = await likeHis().catch(none<BookGame>);
  const flat = (color: Color, list: typeof white) => list.flatMap((o) => [o, ...o.parts.map((p) => ({ ...p, name: `${o.name}: ${p.name}` }))]).map((o) => ({ color, name: o.name, path: o.path, n: o.n, score: o.score }));
  return {
    ratings: sectionRatings().filter((r) => /^(endgame|theme)\./.test(r.id)).map(({ id, rating, n }) => ({ id, rating, n })),
    problems: problems.map(({ color, name, path: p, n, score, expected }) => ({ color, name, path: p, n, score, expected })),
    openings: [...flat('white', white), ...flat('black', black)].sort((a, b) => b.n - a.n),
    games,
  };
}
