import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { Chess } from 'chess.js';
import { readFileSync, existsSync, readdirSync } from 'fs';
import path from 'path';

import { DATA_DIR } from '../db/paths';
import { MOVE_LABELS, type MoveLabel } from '../../shared/parity/labels';

export { winPct, expectedScore, esLoss } from '../../shared/winprob';

export type MoveClass = MoveLabel;

export const MOVE_CLASSES = MOVE_LABELS;

export function emptyCounts(): Record<MoveClass, number> {
  const out = {} as Record<MoveClass, number>;
  for (const k of MOVE_CLASSES) out[k] = 0;
  return out;
}

let BOOK: Set<string> | null = null;
function posKey(fen: string): string {

  return fen.split(' ').slice(0, 4).join(' ');
}

export function bookSources(dir: string) {
  const files = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.tsv')).sort() : [];
  const texts = files.map(f => readFileSync(path.join(dir, f), 'utf8'));
  const digest = createHash('sha256').update(texts.join('\0')).digest('hex');
  return { texts, digest };
}

export function buildBook(texts: string[]): Set<string> {
  const set = new Set<string>();
  for (const text of texts) {
    for (const line of text.split('\n')) {
      const cols = line.split('\t');
      if (cols.length < 3 || cols[0] === 'eco') continue;
      const chess = new Chess();
      try {

        for (const tok of cols[2].trim().split(/\s+/)) {
          const san = tok.replace(/^\d+\.(\.\.)?/, '');
          if (!san) continue;
          chess.move(san);
          set.add(posKey(chess.fen()));
        }
      } catch {  }
    }
  }
  return set;
}

function masterPositions(): string[] {
  try { return gunzipSync(readFileSync(new URL('./master_positions.gz', import.meta.url))).toString('utf8').split('\n').filter(Boolean); } catch { return []; }
}
export function openingBook(): Set<string> {
  if (!BOOK) { BOOK = namedBook(); for (const p of masterPositions()) BOOK.add(p); }
  return BOOK;
}
function namedBook(): Set<string> {
  const { texts, digest } = bookSources(path.join(DATA_DIR, 'openings'));
  try {
    const packed = readFileSync(new URL('./opening_positions.gz', import.meta.url));
    const [source, ...positions] = gunzipSync(packed).toString('utf8').split('\n');
    if (source === digest) return new Set(positions);
  } catch {  }
  return buildBook(texts);
}

export const inOpeningBook = (fen: string) => openingBook().has(posKey(fen));

export function bookMoves(after: readonly string[]): boolean[] {
  let on = true;
  return after.map((fen) => (on = on && inOpeningBook(fen)));
}
