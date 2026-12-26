import Database from 'better-sqlite3';
import { spawnSync } from 'node:child_process';
import { gzipSync } from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';

const [from, out, many = '80000'] = process.argv.slice(2), WANT = Number(many), EACH = 40;
if (!from || !out) { console.error('content folder? out folder?'); process.exit(2); }
fs.mkdirSync(out, { recursive: true });
const all = new Database(path.join(from, 'chesslab.db'), { readonly: true });
const rows = all.prepare('SELECT rowid r, rating, popularity * 1000 + min(nb_plays, 900) good, themes, solve_plies FROM puzzles WHERE popularity >= 80 AND nb_plays >= 60 ORDER BY good DESC, rowid').all();
const take = new Set(), cells = new Map();
for (const p of rows) {
  const band = Math.floor(p.rating / 200);
  for (const t of p.themes.split(' ')) { const k = `${t} ${band}`, n = cells.get(k) ?? 0; if (n < EACH) { cells.set(k, n + 1); take.add(p.r); } }
}
const first = take.size;

const byBand = new Map();
for (const p of rows) if (!take.has(p.r)) { const b = Math.floor(p.rating / 100); (byBand.get(b) ?? byBand.set(b, []).get(b)).push(p.r); }
for (let i = 0; take.size < WANT && byBand.size; i++) for (const [b, l] of byBand) { if (i >= l.length) { byBand.delete(b); continue; } if (take.size < WANT) take.add(l[i]); }

const file = path.join(out, 'chesslab.db');
for (const f of [file, path.join(out, 'puzzle-index.db')]) fs.rmSync(f, { force: true });
const db = new Database(file);
db.pragma('journal_mode = DELETE'); db.pragma('page_size = 4096');
db.exec(all.prepare("SELECT sql FROM sqlite_master WHERE name = 'puzzles'").pluck().get());
const cols = all.prepare('PRAGMA table_info(puzzles)').all().map((c) => c.name), get = all.prepare(`SELECT rowid, ${cols.join(', ')} FROM puzzles WHERE rowid = ?`).raw();
const put = db.prepare(`INSERT INTO puzzles (rowid, ${cols.join(', ')}) VALUES (${['rowid', ...cols].map(() => '?').join(', ')})`);
db.transaction(() => { for (const r of [...take].sort((a, b) => a - b)) put.run(...get.get(r)); })();
db.close();
const root = path.resolve(import.meta.dirname, '..');
const made = spawnSync(process.execPath, ['--import', 'tsx', path.join(root, 'scripts/build_puzzle_index.ts')], { cwd: root, encoding: 'utf8', env: { ...process.env, CHESSLAB_DATA_DIR: path.resolve(out) } });
if (made.status !== 0) throw new Error(made.stderr || made.stdout);
for (const [a, b] of [['chesslab.db', 'puzzles.db.gz'], ['puzzle-index.db', 'puzzle-index.db.gz']]) fs.writeFileSync(path.join(out, b), gzipSync(fs.readFileSync(path.join(out, a)), { level: 9 }));
console.log(`${take.size} puzzles (${first} for the themes), ${fs.readdirSync(out).map((f) => `${f} ${(fs.statSync(path.join(out, f)).size / 1e6).toFixed(1)} MB`).join(', ')}`);
