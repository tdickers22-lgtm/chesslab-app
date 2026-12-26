import { dbFiles, opened } from './shims/sqlite';
import fs from './shims/fs';

declare const __PUZZLES__: { id: string; db: string; index: string; bytes: number } | null;
const DB = '/data/chesslab.db', PACK = '/data/pack.db', INDEX = '/data/puzzle-index.db';
const ASKS = /^\/api\/(puzzles|rush|blind|transfer|plan|session|today|modes|train|vision|pocket)\b/;

let done: () => void = () => {};
let come: Promise<void> | null = __PUZZLES__ ? new Promise((r) => { done = r; }) : null;

export const needsPuzzles = (url: string): Promise<void> | null => (come && ASKS.test(url) ? come : null);
const over = () => { come = null; done(); };

async function get(url: string, onBytes: (n: number) => void): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  const parts: Uint8Array[] = []; let n = 0;
  for (const r = res.body!.getReader(); ;) { const { done: end, value } = await r.read(); if (end) break; parts.push(value); n += value.length; onBytes(n); }
  const all = new Blob(parts as BlobPart[]);
  const head = new Uint8Array(await all.slice(0, 2).arrayBuffer());

  const body = head[0] === 0x1f && head[1] === 0x8b ? all.stream().pipeThrough(new DecompressionStream('gzip')) : all.stream();
  return new Uint8Array(await new Response(body).arrayBuffer());
}
const pause = () => new Promise((r) => setTimeout(r));

export async function puzzlesIn(tell: (left: number) => void): Promise<void> {
  if (!__PUZZLES__) return;
  const P = __PUZZLES__, db = opened.get(DB)!, meta = db.prepare("SELECT value FROM meta WHERE key = 'site_puzzles'").pluck();
  if (meta.get() === P.id) { over(); tell(0); return; }

  if (Number(db.prepare('SELECT COUNT(*) FROM (SELECT 1 FROM puzzles LIMIT 1000)').pluck().get()) >= 1000) over();
  for (let i = 0; ; i++) {
    try {
      const base = self.location.origin;
      tell(1);
      const [bytes, index] = await Promise.all([get(base + P.db, (n) => tell(Math.max(0.02, 1 - n / P.bytes))), get(base + P.index, () => {})]);
      if (dbFiles.has(PACK)) dbFiles.remove(PACK);
      dbFiles.write(PACK, bytes);
      db.prepare('ATTACH ? AS pack').run(PACK);
      try {
        const cols = (db.prepare('PRAGMA pack.table_info(puzzles)').all() as Array<{ name: string }>).map((c) => c.name).join(', '), max = Number(db.prepare('SELECT MAX(rowid) FROM pack.puzzles').pluck().get());
        const add = db.prepare(`INSERT OR IGNORE INTO main.puzzles (rowid, ${cols}) SELECT rowid, ${cols} FROM pack.puzzles WHERE rowid > ? AND rowid <= ?`);

        for (let at = 0, k = Math.ceil(max / 48); at < max; at += k) { add.run(at, at + k); await pause(); }
      } finally { db.exec('DETACH pack'); }
      dbFiles.remove(PACK);
      fs.writeFileSync(INDEX, index);
      db.prepare("INSERT INTO meta (key, value) VALUES ('site_puzzles', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(P.id);
      tell(0); over();
      return;
    } catch (e) {
      console.warn('[site] the puzzles did not come:', e);

      if (i === 1) over();
      if (i >= 6) { tell(0); return; }
      await new Promise((r) => setTimeout(r, 3000 * 2 ** i));
    }
  }
}
