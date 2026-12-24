import './uri-env';
import Database from 'better-sqlite3';
import { readFileSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { DATA_DIR, DB_PATH, assertDbAllowed } from './paths';
import '../player';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export { DATA_DIR, DB_PATH };

assertDbAllowed();
export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');

db.pragma('synchronous = NORMAL');

db.exec(readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

for (const mig of [
  'ALTER TABLE games ADD COLUMN accuracy REAL',
  'ALTER TABLE evals ADD COLUMN eval2 INTEGER',
  'ALTER TABLE games ADD COLUMN analyze_attempts INTEGER DEFAULT 0',
  "ALTER TABLE games ADD COLUMN source TEXT DEFAULT 'chesscom'",
  'ALTER TABLE games ADD COLUMN analyze_depth INTEGER DEFAULT 0',
]) {
  try { db.exec(mig); } catch (e) {

    if (!/duplicate column name/i.test((e as Error).message)) throw e;
  }
}

export function getMeta(key: string): string | null {
  const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}
export function setMeta(key: string, value: string) {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

if (!getMeta('skills_reset_v2')) {

  db.exec('DELETE FROM skills');

  db.exec("DELETE FROM srs_cards WHERE kind = 'mistake'");
  setMeta('skills_seeded_until', '0');
  setMeta('skills_reset_v2', '1');
}
