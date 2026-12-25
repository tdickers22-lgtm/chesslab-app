import type DatabaseT from 'better-sqlite3';

type DB = DatabaseT.Database;

export const OPENING_TABLES = `
  CREATE TABLE IF NOT EXISTS repertoire_moves (
    id INTEGER PRIMARY KEY,
    color TEXT, fen TEXT, move TEXT, san TEXT,
    parent_fen TEXT, source TEXT, created INTEGER
  );
  CREATE INDEX IF NOT EXISTS idx_rep_color ON repertoire_moves(color);
  -- the move he picked himself; a new build keeps to it
  CREATE TABLE IF NOT EXISTS opening_choices (
    color TEXT NOT NULL,
    pos   TEXT NOT NULL,   -- posKey of the position
    move  TEXT NOT NULL,
    san   TEXT NOT NULL,
    ts    INTEGER NOT NULL,
    PRIMARY KEY (color, pos)
  );
  -- the lines and cards before a build
  CREATE TABLE IF NOT EXISTS opening_undo (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    ts     INTEGER NOT NULL,
    reason TEXT    NOT NULL,
    moves  TEXT    NOT NULL,   -- json, the rows of repertoire_moves
    cards  TEXT    NOT NULL    -- json, the rows of srs_cards of kind opening
  );
  -- Stockfish on a position, the score from white's side
  CREATE TABLE IF NOT EXISTS opening_evals (
    pos   TEXT    PRIMARY KEY,
    nodes INTEGER NOT NULL,
    cp    INTEGER NOT NULL,
    best  TEXT,
    ts    INTEGER NOT NULL
  );`;

const COLUMNS: ReadonlyArray<[string, string]> = [
  ['active', 'INTEGER NOT NULL DEFAULT 1'], ['n', 'INTEGER'], ['share', 'REAL'], ['loss', 'REAL'], ['nodes', 'INTEGER'], ['mark', 'TEXT'],
];
const columns = (db: DB): Set<string> => new Set((db.prepare('PRAGMA table_info(repertoire_moves)').all() as Array<{ name: string }>).map((c) => c.name));

export function openingsUp(db: DB): void {
  db.exec(OPENING_TABLES);
  const has = columns(db);
  for (const [name, type] of COLUMNS) if (!has.has(name)) db.exec(`ALTER TABLE repertoire_moves ADD COLUMN ${name} ${type}`);
}

const insertRow = (db: DB, table: string, row: Record<string, unknown>): void => {
  const names = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((n) => `@${n}`).join(', ')})`).run(row);
};

export function putBack(db: DB, id: number): boolean {
  const row = db.prepare('SELECT moves, cards FROM opening_undo WHERE id = ?').get(id) as { moves: string; cards: string } | undefined;
  if (!row) return false;
  const moves = JSON.parse(row.moves) as Array<Record<string, unknown>>, cards = JSON.parse(row.cards) as Array<Record<string, unknown>>;
  db.transaction(() => {
    db.prepare('DELETE FROM repertoire_moves').run();
    for (const m of moves) insertRow(db, 'repertoire_moves', m);
    const old = new Set(cards.map((c) => c.id as number));
    for (const c of db.prepare("SELECT id, reps FROM srs_cards WHERE kind = 'opening'").all() as Array<{ id: number; reps: number }>) {
      if (old.has(c.id) || !c.reps) db.prepare('DELETE FROM srs_cards WHERE id = ?').run(c.id);
      else db.prepare('UPDATE srs_cards SET retired = 2 WHERE id = ?').run(c.id);
    }
    for (const c of cards) insertRow(db, 'srs_cards', c);
    db.prepare('DELETE FROM opening_undo WHERE id >= ?').run(id);
  })();
  return true;
}

export function openingsDown(db: DB): boolean {
  if (Number(db.pragma('user_version', { simple: true })) !== 21) return false;
  db.transaction(() => {
    const first = db.prepare('SELECT MIN(id) FROM opening_undo').pluck().get() as number | null;
    if (first !== null) putBack(db, first);
    const has = columns(db);
    for (const [name] of COLUMNS) if (has.has(name)) db.exec(`ALTER TABLE repertoire_moves DROP COLUMN ${name}`);
    db.exec("DROP TABLE opening_choices; DROP TABLE opening_undo; DROP TABLE opening_evals; DELETE FROM meta WHERE key LIKE 'openings\\_%' ESCAPE '\\'");
    db.pragma('user_version = 20');
  })();
  return true;
}
