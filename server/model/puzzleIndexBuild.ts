import '../db/uri-env';
import Database from 'better-sqlite3';
import fs from 'node:fs';

export const INDEX_VERSION = 1;
export const CHUNK = 65_536;
export const RATINGS = 4_096;
const SAMPLES = 1_000;

export function keysOf(r: { white: boolean; plies: number | null; men: number | null; popularity: number | null; plays: number | null }): string[] {
  const out = [r.white ? 'c:white' : 'c:black', `m:${Math.max(1, Math.min(4, r.plies ?? 1))}`];
  const n = r.men ?? 0;
  out.push(`p:${n < 8 ? 1 : n < 16 ? 2 : n < 24 ? 3 : 4}`);
  for (const p of [80, 90, 95]) if ((r.popularity ?? -100) >= p) out.push(`pop:${p}`);
  if ((r.plays ?? 0) >= 60) out.push('plays');
  return out;
}

export interface BuildReport { puzzles: number; themes: number; openings: number; ms: number; bytes: number }

export function buildPuzzleIndex(mainDb: string, out: string, say: (s: string) => void = () => {}): BuildReport {
  const t0 = Date.now(), tmp = `${out}.new`;
  for (const f of [tmp, `${tmp}-journal`]) fs.rmSync(f, { force: true });
  const db = new Database(mainDb, { readonly: true });
  db.pragma('query_only = 1');

  db.exec('BEGIN');
  try {
    const maxRowid = (db.prepare('SELECT MAX(rowid) m FROM puzzles').get() as { m: number | null }).m ?? 0;
    const place = new Uint32Array(maxRowid + 1).fill(0xffffffff);
    const rowids = new Uint32Array(maxRowid);
    const starts = new Uint32Array(RATINGS + 1);
    let n = 0;
    for (const [rowid, rating] of db.prepare('SELECT rowid, rating FROM puzzles ORDER BY rating, rowid').raw().iterate() as IterableIterator<[number, number]>) {
      place[rowid] = n; rowids[n] = rowid; n++;
      starts[Math.max(0, Math.min(RATINGS - 1, rating)) + 1] = n;
    }
    for (let r = 1; r <= RATINGS; r++) if (starts[r] < starts[r - 1]) starts[r] = starts[r - 1];
    say(`${n} puzzles in order, ${Date.now() - t0} ms`);
    const words = (n + 31) >>> 5;
    const bits = new Map<string, Uint32Array>();
    const set = (key: string, at: number) => {
      let b = bits.get(key);
      if (!b) bits.set(key, b = new Uint32Array(words));
      b[at >>> 5] |= 1 << (at & 31);
    };
    const openings = new Map<string, number[]>();
    const rows = db.prepare(`SELECT rowid, instr(fen, ' b ') > 0, solve_plies, piece_count, popularity, nb_plays, themes, opening_tags FROM puzzles`).raw()
      .iterate() as IterableIterator<[number, number, number | null, number | null, number | null, number | null, string | null, string | null]>;
    for (const [rowid, blackFirst, plies, men, popularity, plays, themes, tags] of rows) {
      const at = place[rowid];

      for (const k of keysOf({ white: blackFirst === 1, plies, men, popularity, plays })) set(k, at);
      if (themes) for (const t of themes.split(' ')) if (t) set(`t:${t}`, at);
      if (tags) for (const t of tags.split(' ')) if (t) { const l = openings.get(t); if (l) l.push(at); else openings.set(t, [at]); }
    }
    say(`${bits.size} tags, ${openings.size} openings, ${Date.now() - t0} ms`);
    const ix = new Database(tmp);
    ix.pragma('journal_mode = OFF');
    ix.pragma('synchronous = OFF');
    ix.exec(`CREATE TABLE bits(key TEXT PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE openings(tag TEXT PRIMARY KEY, n INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE TABLE rowids(chunk INTEGER PRIMARY KEY, data BLOB NOT NULL);
      CREATE TABLE meta(k TEXT PRIMARY KEY, v);
      CREATE TABLE sample(rowid_ INTEGER, id TEXT, rating INTEGER);`);
    const blob = (a: Uint32Array) => Buffer.from(a.buffer, a.byteOffset, a.byteLength);
    ix.transaction(() => {
      const addBits = ix.prepare('INSERT INTO bits VALUES (?, ?)');
      for (const [k, b] of bits) addBits.run(k, blob(b));
      const addOpening = ix.prepare('INSERT INTO openings VALUES (?, ?, ?)');
      for (const [t, l] of openings) addOpening.run(t, l.length, blob(Uint32Array.from(l).sort()));
      const addRows = ix.prepare('INSERT INTO rowids VALUES (?, ?)');
      for (let c = 0; c * CHUNK < n; c++) addRows.run(c, blob(rowids.slice(c * CHUNK, Math.min(n, (c + 1) * CHUNK))));
      const addSample = ix.prepare('INSERT INTO sample VALUES (?, ?, ?)'), one = db.prepare('SELECT id, rating FROM puzzles WHERE rowid = ?');
      for (let i = 0; i < Math.min(SAMPLES, n); i++) {
        const rowid = rowids[Math.floor((i + Math.random()) * (n / Math.min(SAMPLES, n)))];
        const r = one.get(rowid) as { id: string; rating: number };
        addSample.run(rowid, r.id, r.rating);
      }
      const meta = ix.prepare('INSERT INTO meta VALUES (?, ?)');
      meta.run('version', INDEX_VERSION); meta.run('n', n); meta.run('maxRowid', maxRowid); meta.run('starts', blob(starts)); meta.run('built', Date.now());
    })();
    ix.close();
    const fd = fs.openSync(tmp, 'r');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, out);
    return { puzzles: n, themes: [...bits.keys()].filter((k) => k.startsWith('t:')).length, openings: openings.size, ms: Date.now() - t0, bytes: fs.statSync(out).size };
  } finally {
    try { db.exec('COMMIT'); } catch {  }
    db.close();
  }
}
