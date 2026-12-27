import { Chess } from 'chess.js';
import { db, getMeta, setMeta } from '../db/index';
import type { Color } from '../../shared/types';

export const BOOK_DEPTH = 12;
const MIN_COUNT = 3;

type PositionBook = Map<string, Map<string, number>>;

const cache = new Map<Color, { book: PositionBook; fp: number }>();

const QUALIFYING = "color = ? AND pgn IS NOT NULL AND time_class IN ('rapid','blitz','daily')";

function openingSans(pgn: string): string[] {
  const body = pgn.replace(/^\[[^\n]*\]\s*$/gm, ' ')
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/\([^()]*\)/g, ' ')
    .replace(/\$\d+/g, ' ');
  const sans: string[] = [];
  for (const tok of body.split(/\s+/)) {
    if (!tok) continue;
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(tok)) break;
    const san = tok.replace(/^\d+\.+/, '').replace(/[?!]+$/, '');
    if (!san || /^\.+$/.test(san)) continue;
    sans.push(san);
    if (sans.length >= BOOK_DEPTH) break;
  }
  return sans;
}

function fenKey(fen: string): string { return fen.split(' ').slice(0, 4).join(' '); }

function buildBook(color: Color): PositionBook {
  const book: PositionBook = new Map();
  const rows = db.prepare(`SELECT pgn FROM rated_games WHERE ${QUALIFYING}`).all(color) as { pgn: string }[];

  interface Node { count: number; children: Map<string, Node> }
  const root: Node = { count: 0, children: new Map() };
  for (const { pgn } of rows) {
    let node = root;
    for (const san of openingSans(pgn)) {
      let child = node.children.get(san);
      if (!child) { child = { count: 0, children: new Map() }; node.children.set(san, child); }
      child.count++;
      node = child;
    }
  }

  const scratch = new Chess();
  const walk = (node: Node) => {
    const key = fenKey(scratch.fen());
    for (const [token, child] of node.children) {
      if (child.count < 2) continue;
      let san: string;
      try { san = scratch.move(token).san; }
      catch { continue;  }
      let moves = book.get(key);
      if (!moves) { moves = new Map(); book.set(key, moves); }
      moves.set(san, (moves.get(san) ?? 0) + child.count);
      walk(child);
      scratch.undo();
    }
  };
  walk(root);
  return book;
}

function getBook(color: Color): PositionBook {

  const fp = (db.prepare(`SELECT COUNT(*) c FROM rated_games WHERE ${QUALIFYING}`).get(color) as { c: number }).c;
  const hit = cache.get(color);
  if (hit && hit.fp === fp) return hit.book;
  const book = buildBook(color);
  cache.set(color, { book, fp });
  return book;
}

export function bookMove(userColor: Color, fen: string, plyCount: number): string | null {
  if (plyCount >= BOOK_DEPTH) return null;
  const moves = getBook(userColor).get(fenKey(fen));
  if (!moves) return null;
  let best: string | null = null;
  let bestN = 0;
  for (const [san, n] of moves) {
    if (n > bestN) { bestN = n; best = san; }
  }
  return bestN >= MIN_COUNT ? best : null;
}

export const SPAR_META_KEY = 'nemesis_spar_opening';

interface ForcedBook { coachColor: Color; system: string; moves: Map<string, string>; lines: string[][] }
let forcedBook: ForcedBook | null = null;

export function setForcedOpening(coachColor: Color, sanLines: string[][], system = 'custom'): void {
  const moves = new Map<string, string>();
  const coachChar = coachColor === 'white' ? 'w' : 'b';
  const scratch = new Chess();
  for (const line of sanLines) {
    scratch.reset();
    for (const token of line) {
      const before = scratch.fen();
      let san: string;
      try { san = scratch.move(token).san; } catch { break; }
      if (before.split(' ')[1] === coachChar) {
        const key = fenKey(before);
        if (!moves.has(key)) moves.set(key, san);
      }
    }
  }
  forcedBook = { coachColor, system, moves, lines: sanLines };
}

export function clearForcedOpening(): void { forcedBook = null; }

export const forcedLines = (): string[][] => forcedBook?.lines ?? [];

export function forcedBookMove(userColor: Color, fen: string): string | null {
  if (!forcedBook || forcedBook.coachColor === userColor) return null;
  return forcedBook.moves.get(fenKey(fen)) ?? null;
}

export function consumeSparOpening(): { userColor: Color; system: string } | null {
  clearForcedOpening();
  const raw = getMeta(SPAR_META_KEY);
  if (!raw) return null;
  setMeta(SPAR_META_KEY, '');
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return null; }
  if (!Array.isArray(payload?.lines) || payload.lines.length === 0) return null;
  const coachColor: Color = payload.coachColor === 'black' ? 'black' : 'white';
  const system = typeof payload.system === 'string' ? payload.system : 'custom';
  setForcedOpening(coachColor, payload.lines, system);
  return { userColor: coachColor === 'white' ? 'black' : 'white', system };
}
