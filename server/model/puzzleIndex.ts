import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR, db } from '../db/index';
import { DEFAULT_POPULARITY, MEN, type PuzzleSet } from '../../shared/puzzleSet';
import { CHUNK, INDEX_VERSION, RATINGS } from './puzzleIndexBuild';

export const INDEX_PATH = path.join(DATA_DIR, 'puzzle-index.db');

export const MIN_PLAYS = 60;

const POCKET_RESERVED_MS = 30 * 86_400_000;
const LIVE_PACKS = `SELECT id FROM pocket_packs WHERE superseded_ts IS NULL AND issued_ts > CAST(strftime('%s','now') AS INTEGER) * 1000 - ${POCKET_RESERVED_MS}`;
export const NOT_IN_POCKET = `id NOT IN (SELECT puzzle_id FROM pocket_items WHERE pack_id IN (${LIVE_PACKS}))`;
export const NOT_SEEN = `id NOT IN (SELECT puzzle_id FROM attempts WHERE puzzle_id IS NOT NULL) AND ${NOT_IN_POCKET}`;

const FAILED = `SELECT puzzle_id FROM (SELECT puzzle_id, success, ROW_NUMBER() OVER (PARTITION BY puzzle_id ORDER BY ts DESC, id DESC) k FROM attempts WHERE puzzle_id IS NOT NULL) WHERE k = 1 AND success = 0`;

export function setWhere(s: PuzzleSet): { where: string; params: unknown[] } {
  const w: string[] = [`popularity >= ${s.popularity ?? DEFAULT_POPULARITY}`, `nb_plays >= ${MIN_PLAYS}`], params: unknown[] = [];
  const has = (col: string, v: string) => { params.push(v); return `instr(' ' || ${col} || ' ', ' ' || ? || ' ') > 0`; };
  if (s.themes.length) w.push(`(${s.themes.map((t) => `(${t.split('~').map((x) => has('themes', x)).join(' AND ')})`).join(' OR ')})`);
  if (s.openings.length) w.push(`(${s.openings.map((t) => has('opening_tags', t)).join(' OR ')})`);
  if (s.phase) w.push(has('themes', s.phase));
  if (s.color) w.push(`fen LIKE '% ${s.color === 'white' ? 'b' : 'w'} %'`);
  if (s.moves.length) w.push(`(${s.moves.map((m) => (m === 1 ? 'solve_plies <= 1' : m === 4 ? 'solve_plies >= 4' : `solve_plies = ${m}`)).join(' OR ')})`);
  if (s.men.length) w.push(`(${s.men.map((m) => { const b = MEN[m - 1]; return `piece_count BETWEEN ${m === 1 ? 0 : b.from} AND ${b.to}`; }).join(' OR ')})`);
  const pool = s.pool ?? 'new';
  if (pool === 'new') w.push(NOT_SEEN);
  if (pool === 'failed') w.push(`id IN (${FAILED})`);
  return { where: w.join(' AND '), params };
}

const u32 = (b: Buffer): Uint32Array => { const a = new Uint32Array(b.length >>> 2); Buffer.from(a.buffer).set(b.subarray(0, a.length * 4)); return a; };
const pop = (v: number): number => { v -= (v >>> 1) & 0x55555555; v = (v & 0x33333333) + ((v >>> 2) & 0x33333333); return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24; };

class PuzzleIndex {
  readonly n: number;
  readonly maxRowid: number;
  private words: number;
  private starts: Uint32Array;

  private cache = new Map<string, Uint32Array>();
  private chunks = new Map<number, Uint32Array>();
  private none: Uint32Array;
  private work: Uint32Array;
  private file: Database.Database;

  constructor(at: string) {
    this.file = new Database(at, { readonly: true, fileMustExist: true });
    const meta = new Map((this.file.prepare('SELECT k, v FROM meta').raw().all() as Array<[string, unknown]>));
    if (Number(meta.get('version')) !== INDEX_VERSION) throw new Error(`version ${String(meta.get('version'))}`);
    this.n = Number(meta.get('n')); this.maxRowid = Number(meta.get('maxRowid'));
    this.starts = u32(meta.get('starts') as Buffer);
    this.words = (this.n + 31) >>> 5;
    this.none = new Uint32Array(this.words); this.work = new Uint32Array(this.words);
    this.check();
  }
  close(): void { this.file.close(); }

  private check(): void {
    const max = (db.prepare('SELECT MAX(rowid) m FROM puzzles').get() as { m: number | null }).m ?? 0;
    if (max !== this.maxRowid) throw new Error('the puzzles have changed');
    const one = db.prepare('SELECT id, rating FROM puzzles WHERE rowid = ?').raw();
    for (const [rowid, id, rating] of this.file.prepare('SELECT rowid_, id, rating FROM sample').raw().iterate() as IterableIterator<[number, string, number]>) {
      const r = one.get(rowid) as [string, number] | undefined;
      if (!r || r[0] !== id || r[1] !== rating) throw new Error('the puzzles have moved');
    }
  }

  private keep(key: string, make: () => Uint32Array): Uint32Array {
    const hit = this.cache.get(key);
    if (hit) { this.cache.delete(key); this.cache.set(key, hit); return hit; }
    const made = make();
    this.cache.set(key, made);
    if (this.cache.size > 48) this.cache.delete(this.cache.keys().next().value!);
    return made;
  }
  private bit(key: string): Uint32Array {
    return this.keep(key, () => {
      const r = this.file.prepare('SELECT data FROM bits WHERE key = ?').pluck().get(key) as Buffer | undefined;
      return r ? u32(r) : this.none;
    });
  }
  private opening(tag: string): Uint32Array {
    return this.keep(`o:${tag}`, () => {
      const r = this.file.prepare('SELECT data FROM openings WHERE tag = ?').pluck().get(tag) as Buffer | undefined;
      return r ? this.mark(u32(r)) : this.none;
    });
  }
  private mark(positions: Iterable<number>): Uint32Array {
    const b = new Uint32Array(this.words);
    for (const p of positions) b[p >>> 5] |= 1 << (p & 31);
    return b;
  }

  rowidAt(pos: number): number {
    const c = Math.floor(pos / CHUNK);
    let a = this.chunks.get(c);
    if (!a) {
      a = u32(this.file.prepare('SELECT data FROM rowids WHERE chunk = ?').pluck().get(c) as Buffer);
      this.chunks.set(c, a);
    }
    return a[pos - c * CHUNK];
  }

  private placeOf(rating: number, rowid: number): number | null {
    let lo = this.starts[Math.max(0, Math.min(RATINGS - 1, rating))], hi = this.starts[Math.max(0, Math.min(RATINGS - 1, rating)) + 1] - 1;
    while (lo <= hi) { const mid = (lo + hi) >>> 1, r = this.rowidAt(mid); if (r === rowid) return mid; if (r < rowid) lo = mid + 1; else hi = mid - 1; }
    return null;
  }
  private places(sql: string): number[] {
    const out: number[] = [];
    for (const [rating, rowid] of db.prepare(`SELECT p.rating, p.rowid FROM (${sql}) x JOIN puzzles p ON p.id = x.puzzle_id`).raw().iterate() as IterableIterator<[number, number]>) {
      const at = this.placeOf(rating, rowid);
      if (at !== null) out.push(at);
    }
    return out;
  }

  private seen: Uint32Array | null = null;
  private seenUpTo = 0;
  private seenBits(): Uint32Array {
    const max = (db.prepare('SELECT MAX(id) m FROM attempts').get() as { m: number | null }).m ?? 0;
    if (!this.seen || max < this.seenUpTo) { this.seen = new Uint32Array(this.words); this.seenUpTo = 0; }
    if (max > this.seenUpTo) {
      for (const p of this.places(`SELECT DISTINCT puzzle_id FROM attempts WHERE id > ${this.seenUpTo} AND puzzle_id IS NOT NULL`)) this.seen[p >>> 5] |= 1 << (p & 31);
      this.seenUpTo = max;
    }
    return this.seen;
  }
  private pocketKey = '';
  private pocket: number[] = [];
  private pocketPlaces(): number[] {
    const key = (db.prepare(`SELECT COALESCE(group_concat(id), '') k FROM (${LIVE_PACKS})`).get() as { k: string }).k;
    if (key !== this.pocketKey) {
      this.pocketKey = key;
      this.pocket = key ? this.places(`SELECT DISTINCT puzzle_id FROM pocket_items WHERE pack_id IN (${LIVE_PACKS})`) : [];
    }
    return this.pocket;
  }

  private match(s: PuzzleSet, from: number, to: number): { bits: Uint32Array; a: number; z: number } {
    const w = this.work, a = from >>> 5, z = (to + 31) >>> 5;
    const first = this.bit(`pop:${s.popularity ?? DEFAULT_POPULARITY}`), plays = this.bit('plays');
    for (let i = a; i < z; i++) w[i] = first[i] & plays[i];
    const and = (b: Uint32Array) => { for (let i = a; i < z; i++) w[i] &= b[i]; };
    const any = (list: Uint32Array[]) => {
      if (list.length === 1) { and(list[0]); return; }
      const sum = new Uint32Array(z - a);
      for (const b of list) for (let i = a; i < z; i++) sum[i - a] |= b[i];
      for (let i = a; i < z; i++) w[i] &= sum[i - a];
    };
    if (s.themes.length) {
      any(s.themes.map((t) => {
        const parts = t.split('~').map((x) => this.bit(`t:${x}`));
        if (parts.length === 1) return parts[0];
        const all = new Uint32Array(this.words);
        for (let i = a; i < z; i++) { let v = parts[0][i]; for (let k = 1; k < parts.length; k++) v &= parts[k][i]; all[i] = v; }
        return all;
      }));
    }
    if (s.openings.length) any(s.openings.map((t) => this.opening(t)));
    if (s.phase) and(this.bit(`t:${s.phase}`));
    if (s.color) and(this.bit(`c:${s.color}`));
    if (s.moves.length) any(s.moves.map((m) => this.bit(`m:${m}`)));
    if (s.men.length) any(s.men.map((m) => this.bit(`p:${m}`)));
    const poolOf = s.pool ?? 'new';
    if (poolOf === 'new') {
      const seen = this.seenBits();
      for (let i = a; i < z; i++) w[i] &= ~seen[i];
      for (const p of this.pocketPlaces()) if (p >= from && p < to) w[p >>> 5] &= ~(1 << (p & 31));
    } else if (poolOf === 'failed') and(this.mark(this.places(FAILED)));

    if (z > a) {
      if (from & 31) w[a] &= 0xffffffff << (from & 31);
      if (to & 31) w[z - 1] &= 0xffffffff >>> (32 - (to & 31));
    }
    return { bits: w, a, z };
  }
  private slice(lo: number, hi: number): [number, number] {
    const l = Math.max(0, Math.min(RATINGS, Math.ceil(lo))), h = Math.max(-1, Math.min(RATINGS - 1, Math.floor(hi)));
    return h < l ? [0, 0] : [this.starts[l], this.starts[h + 1]];
  }

  count(s: PuzzleSet, lo = 0, hi = RATINGS): number {
    const [from, to] = this.slice(lo, hi);
    if (to <= from) return 0;
    const { bits, a, z } = this.match(s, from, to);
    let c = 0;
    for (let i = a; i < z; i++) if (bits[i]) c += pop(bits[i]);
    return c;
  }

  pick(s: PuzzleSet, lo: number, hi: number, k = 1, not: ReadonlySet<string> = new Set()): any[] {
    const [from, to] = this.slice(lo, hi);
    if (to <= from) return [];
    const { bits, a, z } = this.match(s, from, to);
    let left = 0;
    for (let i = a; i < z; i++) if (bits[i]) left += pop(bits[i]);
    const out: any[] = [], one = db.prepare('SELECT * FROM puzzles WHERE rowid = ?');
    while (left > 0 && out.length < k) {
      let at = Math.floor(Math.random() * left), i = a;
      for (; i < z; i++) { const c = bits[i] ? pop(bits[i]) : 0; if (at < c) break; at -= c; }
      let v = bits[i];
      while (at-- > 0) v &= v - 1;
      const bit = v & -v;
      bits[i] &= ~bit; left--;
      const row = one.get(this.rowidAt(i * 32 + (31 - Math.clz32(bit)))) as { id: string } | undefined;
      if (row && !not.has(row.id)) out.push(row);
    }
    return out;
  }

  openingNames(): Array<{ tag: string; n: number }> {
    return this.file.prepare('SELECT tag, n FROM openings ORDER BY n DESC').all() as Array<{ tag: string; n: number }>;
  }
}

let open: PuzzleIndex | null = null;
let openedMtime = -1;
let refused = '';

export function puzzleIndex(): PuzzleIndex | null {
  let mtime = 0;
  try { mtime = fs.statSync(INDEX_PATH).mtimeMs; } catch { mtime = 0; }
  if (mtime !== openedMtime) {
    openedMtime = mtime; open?.close(); open = null; refused = mtime ? '' : 'missing';
    if (mtime) {
      try { open = new PuzzleIndex(INDEX_PATH); } catch (e) { refused = (e as Error).message; console.warn(`[puzzle index] not used: ${refused}`); }
    }
  }
  return open;
}

export const indexRefused = (): string => { puzzleIndex(); return refused; };
export function closePuzzleIndex(): void { open?.close(); open = null; openedMtime = -1; }
