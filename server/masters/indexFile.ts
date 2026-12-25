import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA_DIR, REPO_DATA_DIR } from '../db/paths';

export const INDEX_VERSION = 2;

export const ORDERED = 130;
export const plainSan = (san: string): string => san.replace(/[+#]/g, '');

export interface Columns { row: Uint32Array; white: Uint32Array; black: Uint32Array; elo: Uint16Array; year: Uint16Array; ply: Uint16Array; eco: Uint16Array; what: Uint8Array }
export const KINDS = { row: Uint32Array, white: Uint32Array, black: Uint32Array, elo: Uint16Array, year: Uint16Array, ply: Uint16Array, eco: Uint16Array, what: Uint8Array } as const;
export const ENGINES = 8;
export const ecoNumber = (eco: string | null): number => (eco && /^[A-E]\d\d$/.test(eco) ? 'ABCDE'.indexOf(eco[0]) * 100 + Number(eco.slice(1)) + 1 : 0);
export const RESULT: Readonly<Record<string, number>> = { '1-0': 1, '0-1': 2, '1/2-1/2': 3 };

export const SIGN = 256;

export function firstFrom(signs: readonly string[], n: number, san: (i: number) => string, text: string, from = 0): number {
  let lo = 0, hi = signs.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (signs[mid] < text) lo = mid + 1; else hi = mid; }

  let a = Math.max(from, lo === 0 ? 0 : (lo - 1) * SIGN), b = Math.max(a, Math.min(n, lo * SIGN));
  while (a < b) { const mid = (a + b) >> 1; if (san(mid).slice(0, ORDERED) < text) a = mid + 1; else b = mid; }
  return a;
}

export const indexPaths = (): string[] => [path.join(DATA_DIR, 'masters-index.db'), path.join(REPO_DATA_DIR, 'masters-index.db')];
export const newIndexPath = (): string => indexPaths()[0];

export function stampOf(m: Database.Database): string {
  const last = m.prepare('SELECT MAX(rowid) FROM games').pluck().get() as number, one = m.prepare('SELECT id FROM games WHERE rowid = ?').pluck();
  const some = Array.from({ length: 100 }, (_, i) => String(one.get(1 + Math.floor((i * last) / 100)) ?? '-'));
  let h = 0;
  for (const c of some.join()) h = (h * 31 + c.charCodeAt(0)) | 0;
  return `${INDEX_VERSION}:${last}:${h >>> 0}`;
}

export function findIndex(m: Database.Database): { file: string } | { why: string } {
  const stamp = stampOf(m);
  let why = 'it is not there yet';
  for (const file of new Set(indexPaths())) {
    if (!fs.existsSync(file)) continue;
    try {
      const d = new Database(file, { readonly: true, fileMustExist: true });
      const has = d.prepare("SELECT value FROM meta WHERE key = 'stamp'").pluck().get();
      d.close();
      if (has === stamp) return { file };
      why = 'it belongs to other master games';
    } catch { why = 'it cannot be read'; }
  }
  return { why };
}
