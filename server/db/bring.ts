import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { db, DATA_DIR } from './index';
import { headVersion } from './migrate';
import { BACKUP_DIR, backupName, restoreBackup } from './backup';
import { CARRIED, type Carried } from './restore';

function usedPuzzles(d: Database.Database, schema: string): string {
  const tables = d.prepare(`SELECT name FROM ${schema}.sqlite_master WHERE type = 'table'`).pluck().all() as string[];
  const with_ = tables.filter((t) => t !== 'puzzles' && (d.prepare(`PRAGMA ${schema}.table_info("${t}")`).all() as Array<{ name: string }>).some((c) => c.name === 'puzzle_id'));
  const parts = with_.map((t) => `SELECT puzzle_id id FROM ${schema}."${t}" WHERE puzzle_id IS NOT NULL`);
  if (tables.includes('srs_cards')) parts.push(`SELECT CASE WHEN instr(ref, ':') THEN substr(ref, instr(ref, ':') + 1) ELSE ref END id FROM ${schema}.srs_cards WHERE kind = 'puzzle'`);
  return parts.join(' UNION ') || 'SELECT NULL id';
}

export function packFile(file: string): void {
  const d = new Database(file);
  try {
    d.pragma('journal_mode = DELETE');
    d.exec(`DELETE FROM puzzles WHERE id NOT IN (${usedPuzzles(d, 'main')})`);
    const carried: Carried = {};
    for (const name of CARRIED) { try { carried[name] = fs.readFileSync(path.join(DATA_DIR, name), 'utf8'); } catch {  } }
    d.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run('carried', JSON.stringify(carried));
    d.exec('VACUUM');
  } finally { d.close(); }
}

export class NotAChessLabFile extends Error {}
export interface Brought { games: number; answers: number }

export async function bringFile(bytes: Uint8Array): Promise<Brought> {
  const name = backupName(), at = path.join(BACKUP_DIR, name);
  if (Buffer.from(bytes.subarray(0, 15)).toString('latin1') !== 'SQLite format 3') throw new NotAChessLabFile('That is not a ChessLab file.');
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  fs.writeFileSync(at, bytes);
  try {
    const d = new Database(at);
    let carried: Carried = {}, out: Brought;
    try {
      const v = Number(d.pragma('user_version', { simple: true })) || 0;
      const there = new Set(d.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]);
      if (v < 1 || !['games', 'attempts', 'meta', 'puzzles', 'srs_cards'].every((t) => there.has(t))) throw new NotAChessLabFile('That is not a ChessLab file.');
      if (v > headVersion()) throw new NotAChessLabFile('That file comes from a newer ChessLab. Update this one first.');
      if (d.pragma('quick_check(1)', { simple: true }) !== 'ok') throw new NotAChessLabFile('That file is damaged.');
      d.pragma('journal_mode = DELETE');
      const c = JSON.parse((d.prepare("SELECT value FROM meta WHERE key = 'carried'").pluck().get() as string | undefined) ?? '{}') as Record<string, unknown>;
      carried = Object.fromEntries(CARRIED.filter((k) => typeof c[k] === 'string').map((k) => [k, c[k] as string]));
      out = { games: Number(d.prepare('SELECT COUNT(*) FROM games').pluck().get()), answers: Number(d.prepare('SELECT COUNT(*) FROM attempts').pluck().get()) };
    } finally { d.close(); }
    db.prepare('ATTACH ? AS inc').run(at);
    try {
      const cols = (s: string) => (db.prepare(`PRAGMA ${s}.table_info(puzzles)`).all() as Array<{ name: string }>).map((x) => x.name);
      const both = cols('inc').filter((x) => cols('main').includes(x)).join(', ');

      db.transaction(() => {
        db.exec(`DELETE FROM inc.puzzles WHERE id NOT IN (${usedPuzzles(db, 'inc')}) OR id IN (SELECT id FROM main.puzzles)`);
        db.exec(`INSERT OR IGNORE INTO inc.puzzles (rowid, ${both}) SELECT rowid, ${both} FROM main.puzzles`);
      })();
    } finally { db.exec('DETACH inc'); }
    await restoreBackup(name, carried);
    return out;
  } catch (e) {
    fs.rmSync(at, { force: true });
    if (e instanceof NotAChessLabFile) throw e;
    if (/not a database|malformed/i.test((e as Error).message)) throw new NotAChessLabFile('That is not a ChessLab file.');
    throw e;
  }
}
