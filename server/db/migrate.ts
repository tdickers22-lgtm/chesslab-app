import type DatabaseT from 'better-sqlite3';
import { endgamesUp } from '../model/oldClassics';
import { rateSections } from '../model/ratingReplay';
import { openingsUp } from '../repertoire/schema';

type DB = DatabaseT.Database;

export interface Migration {
  version: number;
  name: string;
  up: (db: DB) => void;
}

function columnExists(db: DB, table: string, column: string): boolean {
  try {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
    return cols.some((c) => c.name === column);
  } catch {
    return false;
  }
}

function addColumnIfMissing(db: DB, table: string, column: string, decl: string): void {
  try {
    const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name=?`).get(table);
    if (!exists) return;
    if (columnExists(db, table, column)) return;
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${decl}`);
  } catch {

  }
}

function getMetaLocal(db: DB, key: string): string | null {
  try {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key) as { value: string } | undefined;
    return row?.value ?? null;
  } catch {
    return null;
  }
}
function setMetaLocal(db: DB, key: string, value: string): void {
  db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'late-columns',

    up: (db) => {
      addColumnIfMissing(db, 'games', 'accuracy', 'REAL');
      addColumnIfMissing(db, 'evals', 'eval2', 'INTEGER');
      addColumnIfMissing(db, 'games', 'analyze_attempts', 'INTEGER DEFAULT 0');
      addColumnIfMissing(db, 'games', 'source', "TEXT DEFAULT 'chesscom'");
    },
  },
  {
    version: 2,
    name: 'skills-reset-v2',

    up: (db) => {
      if (getMetaLocal(db, 'skills_reset_v2')) return;
      try {
        db.exec('DELETE FROM skills');
        db.exec("DELETE FROM srs_cards WHERE kind = 'mistake'");
      } catch {

      }
      setMetaLocal(db, 'skills_seeded_until', '0');
      setMetaLocal(db, 'skills_reset_v2', '1');
    },
  },
  {
    version: 3,
    name: 'late-columns-2',

    up: (db) => {
      addColumnIfMissing(db, 'games', 'analyze_depth', 'INTEGER DEFAULT 0');
    },
  },
  {
    version: 4,
    name: 'puzzles-vision-index',

    up: (db) => {
      db.exec('CREATE INDEX IF NOT EXISTS idx_puzzles_vision ON puzzles(piece_count) WHERE popularity >= 80');
    },
  },
  {
    version: 5,
    name: 'attempt-pipeline',

    up: (db) => {
      addColumnIfMissing(db, 'attempts', 'client_id', 'TEXT');
      addColumnIfMissing(db, 'attempts', 'verified', 'INTEGER');
      addColumnIfMissing(db, 'attempts', 'probe', 'INTEGER');
      addColumnIfMissing(db, 'attempts', 'run_id', 'INTEGER');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_attempts_client ON attempts(client_id) WHERE client_id IS NOT NULL');
      db.exec('CREATE INDEX IF NOT EXISTS idx_attempts_run ON attempts(run_id) WHERE run_id IS NOT NULL');
      db.exec(`CREATE TABLE IF NOT EXISTS rush_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        mode TEXT NOT NULL,
        score INTEGER NOT NULL,
        misses INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        ts INTEGER NOT NULL,
        started_ts INTEGER,
        finalized INTEGER DEFAULT 1
      )`);
      addColumnIfMissing(db, 'rush_runs', 'started_ts', 'INTEGER');
      addColumnIfMissing(db, 'rush_runs', 'finalized', 'INTEGER DEFAULT 1');
      db.exec('CREATE INDEX IF NOT EXISTS idx_games_class_time ON games(time_class, end_time)');
    },
  },
  {
    version: 6,
    name: 'srs-triage',

    up: (db) => {
      addColumnIfMissing(db, 'srs_cards', 'retired', 'INTEGER DEFAULT 0');
      addColumnIfMissing(db, 'srs_cards', 'introduced_at', 'INTEGER');
      db.exec('CREATE INDEX IF NOT EXISTS idx_srs_active_due ON srs_cards(retired, due)');
    },
  },
  {
    version: 7,
    name: 'course-exams',

    up: (db) => {
      db.exec(`CREATE TABLE IF NOT EXISTS course_exam_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        course_id TEXT NOT NULL,
        started_ts INTEGER NOT NULL,
        finished_ts INTEGER,
        total INTEGER NOT NULL,
        correct INTEGER DEFAULT 0,
        passed INTEGER DEFAULT 0
      )`);
      db.exec(`CREATE TABLE IF NOT EXISTS course_exam_answers (
        run_id INTEGER NOT NULL,
        idx INTEGER NOT NULL,
        correct INTEGER NOT NULL,
        moves TEXT,
        ts INTEGER NOT NULL,
        PRIMARY KEY (run_id, idx)
      )`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_exam_runs_course ON course_exam_runs(course_id, finished_ts)');
    },
  },
  {
    version: 8,
    name: 'session-allocator',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS sessions (
          id                          TEXT PRIMARY KEY,
          date                        TEXT    NOT NULL,
          arm                         TEXT    NOT NULL DEFAULT 'TRAINING_HEAVY',
          started_ts                  INTEGER NOT NULL,
          finished_ts                 INTEGER,
          asked_minutes               INTEGER NOT NULL,
          plan_json                   TEXT    NOT NULL,
          params_json                 TEXT    NOT NULL,
          plan_hash                   TEXT    NOT NULL,
          parent_id                   TEXT,
          realized_minutes            REAL,
          credited_elo                REAL,
          one_rule                    TEXT,
          data_tier                   TEXT    NOT NULL DEFAULT 'assumed',
          window_games                INTEGER NOT NULL DEFAULT 0,
          quantisation_loss           REAL    NOT NULL DEFAULT 0,
          shared_headroom_correction  REAL    NOT NULL DEFAULT 0,
          unallocated_minutes         INTEGER NOT NULL DEFAULT 0,
          escalated                   INTEGER NOT NULL DEFAULT 0,
          note                        TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_sessions_date    ON sessions(date, started_ts);
        CREATE INDEX IF NOT EXISTS idx_sessions_parent  ON sessions(parent_id);
        CREATE INDEX IF NOT EXISTS idx_sessions_started ON sessions(started_ts);

        CREATE TABLE IF NOT EXISTS session_blocks (
          id               TEXT PRIMARY KEY,
          session_id       TEXT    NOT NULL,
          pos              INTEGER NOT NULL,
          kind             TEXT    NOT NULL,
          leak             TEXT,
          target_json      TEXT    NOT NULL,
          deep_link        TEXT    NOT NULL,
          reason           TEXT    NOT NULL,
          provenance       TEXT    NOT NULL,
          planned_minutes  REAL    NOT NULL,
          planned_units    REAL,
          target_p         REAL,
          expected_elo     REAL    NOT NULL,
          explore          INTEGER NOT NULL DEFAULT 0,
          droppable        INTEGER NOT NULL DEFAULT 0,
          started_ts       INTEGER,
          ended_ts         INTEGER,
          realized_minutes REAL,
          units_done       REAL,
          status           TEXT,
          outcome_json     TEXT
        );
        CREATE INDEX IF NOT EXISTS idx_session_blocks_session ON session_blocks(session_id, pos);
        CREATE INDEX IF NOT EXISTS idx_session_blocks_time    ON session_blocks(started_ts);
        CREATE INDEX IF NOT EXISTS idx_session_blocks_kind    ON session_blocks(kind, ended_ts);

        CREATE TABLE IF NOT EXISTS session_debrief (
          session_id TEXT PRIMARY KEY,
          one_rule   TEXT    NOT NULL,
          answer     TEXT    NOT NULL,
          note       TEXT,
          ts         INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS leak_state (
          leak                TEXT PRIMARY KEY,
          wp_per_game         REAL    NOT NULL,
          wp_se               REAL    NOT NULL DEFAULT 0,
          x_stock             REAL    NOT NULL DEFAULT 0,
          cum_effective_min   REAL    NOT NULL DEFAULT 0,
          state               TEXT    NOT NULL DEFAULT 'binding',
          graduated_at        INTEGER,
          relapsed_at         INTEGER,
          sessions_since_move INTEGER NOT NULL DEFAULT 0,
          games_since_move    INTEGER NOT NULL DEFAULT 0,
          measured_at         INTEGER NOT NULL,
          window_games        INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS activity_calib (
          activity          TEXT PRIMARY KEY,
          mu_minutes        REAL    NOT NULL,
          mu_prior          REAL    NOT NULL,
          mu_n              REAL    NOT NULL DEFAULT 5,
          complete_alpha    REAL    NOT NULL DEFAULT 1,
          complete_beta     REAL    NOT NULL DEFAULT 1,
          alpha_prior_w     REAL    NOT NULL DEFAULT 5,
          p70_block_minutes REAL,
          n_blocks          INTEGER NOT NULL DEFAULT 0,
          updated           INTEGER
        );

        CREATE TABLE IF NOT EXISTS activity_bucket_calib (
          activity  TEXT    NOT NULL,
          bucket    INTEGER NOT NULL,
          done      INTEGER NOT NULL DEFAULT 0,
          abandoned INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (activity, bucket)
        );

        CREATE TABLE IF NOT EXISTS transfer_posterior (
          activity        TEXT    NOT NULL,
          leak            TEXT    NOT NULL,
          rho_mean        REAL    NOT NULL,
          rho_sigma_log   REAL    NOT NULL DEFAULT 0.90,
          n_checkpoints   INTEGER NOT NULL DEFAULT 0,
          last_checkpoint INTEGER,
          basis           TEXT    NOT NULL DEFAULT 'assumed',
          PRIMARY KEY (activity, leak)
        );

        CREATE TABLE IF NOT EXISTS transfer_checkpoints (
          id                 INTEGER PRIMARY KEY AUTOINCREMENT,
          ts                 INTEGER NOT NULL,
          leak               TEXT    NOT NULL,
          wp_per_game        REAL    NOT NULL,
          games              INTEGER NOT NULL,
          effective_min_json TEXT    NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_transfer_checkpoints_leak ON transfer_checkpoints(leak, ts);
      `);
      addColumnIfMissing(db, 'attempts', 'block_id', 'TEXT');
      db.exec('CREATE INDEX IF NOT EXISTS idx_attempts_block ON attempts(block_id)');
    },
  },
  {
    version: 9,
    name: 'pocket-packs',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS pocket_packs (
          id            TEXT PRIMARY KEY,
          issued_ts     INTEGER NOT NULL,
          device        TEXT    NOT NULL,
          n             INTEGER NOT NULL,
          superseded_ts INTEGER
        );
        CREATE INDEX IF NOT EXISTS idx_pocket_packs_device ON pocket_packs(device, issued_ts);
        CREATE INDEX IF NOT EXISTS idx_pocket_packs_live ON pocket_packs(superseded_ts);

        CREATE TABLE IF NOT EXISTS pocket_items (
          pack_id      TEXT    NOT NULL,
          puzzle_id    TEXT    NOT NULL,
          target_theme TEXT,
          probe        INTEGER NOT NULL DEFAULT 0,
          issued_ts    INTEGER NOT NULL,
          PRIMARY KEY (pack_id, puzzle_id)
        );
        CREATE INDEX IF NOT EXISTS idx_pocket_items_puzzle ON pocket_items(puzzle_id);

        CREATE TABLE IF NOT EXISTS pocket_reviews (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id   TEXT    NOT NULL UNIQUE,
          card_id     INTEGER,
          ts          INTEGER NOT NULL,
          pass        INTEGER NOT NULL,
          time_ms     INTEGER,
          result      TEXT    NOT NULL,
          received_ts INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_pocket_reviews_card ON pocket_reviews(card_id, ts);
      `);
    },
  },
  {
    version: 10,
    name: 'attempts-rated-ts',

    up: (db) => {
      addColumnIfMissing(db, 'attempts', 'rated_ts', 'INTEGER');
    },
  },
  {
    version: 11,
    name: 'study-time',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS study_segments (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id   TEXT    NOT NULL UNIQUE,
          device      TEXT    NOT NULL,
          mode        TEXT    NOT NULL,
          route       TEXT,
          origin      TEXT    NOT NULL,
          start_ts    INTEGER NOT NULL,
          end_ts      INTEGER NOT NULL,
          flags       INTEGER NOT NULL DEFAULT 0,
          received_ts INTEGER NOT NULL,
          updated_ts  INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_study_segments_start ON study_segments(start_ts);
        CREATE INDEX IF NOT EXISTS idx_study_segments_end ON study_segments(end_ts);

        CREATE TABLE IF NOT EXISTS study_estimates (
          id            INTEGER PRIMARY KEY AUTOINCREMENT,
          start_ts      INTEGER NOT NULL,
          end_ts        INTEGER NOT NULL,
          ms            INTEGER NOT NULL,
          modes_json    TEXT    NOT NULL,
          evidence_json TEXT    NOT NULL,
          device        TEXT,
          method        TEXT    NOT NULL,
          computed_ts   INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_study_estimates_start ON study_estimates(start_ts);
      `);
      if (!getMetaLocal(db, 'study_tracking_since')) setMetaLocal(db, 'study_tracking_since', String(Date.now()));
    },
  },
  {
    version: 12,
    name: 'campaign-truth',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS engine_cache (
          key        TEXT    PRIMARY KEY,
          payload    TEXT    NOT NULL,
          created_ts INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_engine_cache_created ON engine_cache(created_ts);

        CREATE TABLE IF NOT EXISTS review_turns (
          id          INTEGER PRIMARY KEY AUTOINCREMENT,
          game_id     TEXT    NOT NULL,
          ply         INTEGER,
          question    TEXT    NOT NULL,
          answer_json TEXT,
          gate_json   TEXT,
          trace_json  TEXT,
          backend     TEXT,
          model       TEXT,
          latency_ms  INTEGER,
          created_ts  INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_review_turns_game ON review_turns(game_id, created_ts);
      `);
      addColumnIfMissing(db, 'mistakes', 'refute_line', 'TEXT');
    },
  },
  {
    version: 13,
    name: 'analysis-node-budget',

    up: (db) => {
      addColumnIfMissing(db, 'games', 'analyze_nodes', 'INTEGER');
    },
  },
  {
    version: 14,
    name: 'analysis-plan',

    up: (db) => {
      addColumnIfMissing(db, 'games', 'analyze_plan', 'TEXT');
      addColumnIfMissing(db, 'evals', 'nodes', 'INTEGER');
      addColumnIfMissing(db, 'evals', 'eval2_rough', 'INTEGER');
    },
  },
  {
    version: 15,
    name: 'move-labels',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS move_labels (
          game_id TEXT    NOT NULL,
          ply     INTEGER NOT NULL,
          label   TEXT    NOT NULL,
          loss    REAL    NOT NULL,
          gift    REAL,
          gap     REAL,
          reason  TEXT,
          model   TEXT    NOT NULL,
          PRIMARY KEY (game_id, ply)
        ) WITHOUT ROWID;
        CREATE INDEX IF NOT EXISTS idx_move_labels_special ON move_labels(label, game_id) WHERE label IN ('brilliant', 'great', 'tricky');
        CREATE TABLE IF NOT EXISTS move_probes (
          game_id TEXT    NOT NULL,
          ply     INTEGER NOT NULL,
          facts   TEXT    NOT NULL,
          PRIMARY KEY (game_id, ply)
        ) WITHOUT ROWID;
        CREATE VIEW IF NOT EXISTS counted_mistakes AS SELECT * FROM mistakes WHERE severity IS NOT 'none';
      `);
      addColumnIfMissing(db, 'games', 'cc_acc_white', 'REAL');
      addColumnIfMissing(db, 'games', 'cc_acc_black', 'REAL');
    },
  },
  {
    version: 16,
    name: 'rated-games',

    up: (db) => {
      addColumnIfMissing(db, 'games', 'rated', 'INTEGER');
      addColumnIfMissing(db, 'games', 'kind', 'TEXT');
      db.exec(`
        CREATE INDEX IF NOT EXISTS idx_games_kind_time ON games(kind, end_time);
        CREATE VIEW IF NOT EXISTS rated_games AS SELECT * FROM games WHERE kind = 'rated';
        CREATE VIEW IF NOT EXISTS rated_mistakes AS SELECT * FROM counted_mistakes m
          WHERE EXISTS (SELECT 1 FROM games g WHERE g.id = m.game_id AND g.kind = 'rated');
        CREATE VIEW IF NOT EXISTS drill_cards AS SELECT * FROM srs_cards s
          WHERE s.kind NOT IN ('mistake', 'opening_line') OR NOT EXISTS (
            SELECT 1 FROM games g
             WHERE g.id = CASE s.kind WHEN 'mistake' THEN substr(s.ref, 1, instr(s.ref, ':') - 1) ELSE s.ref END
               AND (g.kind IS NULL OR g.kind = 'bot'
                 OR (g.kind = 'friend' AND NOT EXISTS (SELECT 1 FROM meta WHERE key = 'drill_friend_games' AND value = '1'))));
      `);
    },
  },
  {
    version: 17,
    name: 'puzzle-core',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS puzzle_sets (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          name       TEXT    NOT NULL UNIQUE,
          spec       TEXT    NOT NULL,
          created_ts INTEGER NOT NULL,
          used_ts    INTEGER
        );
        CREATE TABLE IF NOT EXISTS card_parks (
          card_id INTEGER PRIMARY KEY,
          ts      INTEGER NOT NULL,
          was     INTEGER NOT NULL,
          why     TEXT    NOT NULL
        );
        CREATE TABLE IF NOT EXISTS card_reviews (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id TEXT    UNIQUE,
          card_id   INTEGER NOT NULL,
          ts        INTEGER NOT NULL,
          pass      INTEGER NOT NULL,
          time_ms   INTEGER,
          first     INTEGER NOT NULL,
          kind      TEXT    NOT NULL,
          themes    TEXT,
          result    TEXT    NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_card_reviews_card ON card_reviews(card_id, ts);
      `);
      addColumnIfMissing(db, 'srs_cards', 'streak', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'srs_cards', 'kept', 'INTEGER NOT NULL DEFAULT 0');
      addColumnIfMissing(db, 'attempts', 'rated', 'INTEGER');
      addColumnIfMissing(db, 'attempts', 'repeat', 'INTEGER');
      addColumnIfMissing(db, 'rush_runs', 'client_key', 'TEXT');
      db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_rush_runs_key ON rush_runs(client_key) WHERE client_key IS NOT NULL');
      db.exec('CREATE INDEX IF NOT EXISTS idx_attempts_puzzle ON attempts(puzzle_id)');
    },
  },
  {
    version: 18,
    name: 'puzzle-modes',

    up: (db) => {
      db.exec(`
        CREATE TABLE IF NOT EXISTS mode_answers (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id TEXT    UNIQUE,
          ts        INTEGER NOT NULL,
          mode      TEXT    NOT NULL,
          item      TEXT    NOT NULL,
          kind      TEXT,
          choice    TEXT,
          ok        INTEGER NOT NULL,
          time_ms   INTEGER,
          loss      REAL,
          ref       REAL,
          first     INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_mode_answers ON mode_answers(mode, item);
        CREATE TABLE IF NOT EXISTS repeat_sets (
          id         INTEGER PRIMARY KEY AUTOINCREMENT,
          name       TEXT    NOT NULL,
          spec       TEXT    NOT NULL,
          ids        TEXT    NOT NULL,
          tests      TEXT,
          created_ts INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS repeat_answers (
          id        INTEGER PRIMARY KEY AUTOINCREMENT,
          client_id TEXT    UNIQUE,
          set_id    INTEGER NOT NULL,
          cycle     INTEGER NOT NULL,
          test      INTEGER NOT NULL,
          puzzle_id TEXT    NOT NULL,
          ok        INTEGER NOT NULL,
          time_ms   INTEGER NOT NULL,
          ts        INTEGER NOT NULL
        );
        CREATE UNIQUE INDEX IF NOT EXISTS idx_repeat_answers ON repeat_answers(set_id, cycle, test, puzzle_id);
      `);
      addColumnIfMissing(db, 'attempts', 'peek', 'INTEGER');

      db.exec(`CREATE TABLE IF NOT EXISTS safecheck_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          game_id TEXT,
          ply INTEGER,
          fen TEXT NOT NULL,            -- position BEFORE the candidate move
          move_uci TEXT NOT NULL,       -- the candidate move (one he actually played)
          move_san TEXT,
          is_safe INTEGER NOT NULL,     -- 1 = held up, 0 = got punished
          refutation TEXT,              -- json uci[], the engine's punishing line (unsafe only)
          refutation_san TEXT,          -- json san[]
          exploited_square TEXT,        -- his piece the refutation wins (bonus-click answer)
          motifs TEXT,                  -- json, from the mistakes row (unsafe only)
          severity TEXT,
          cp_loss INTEGER,
          phase TEXT,
          created INTEGER,
          UNIQUE(game_id, ply)
        )`);
      db.exec(`CREATE TABLE IF NOT EXISTS safecheck_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          item_id INTEGER NOT NULL,
          answered_safe INTEGER NOT NULL,
          correct INTEGER NOT NULL,
          bonus_correct INTEGER,        -- NULL = bonus not offered/attempted
          time_ms INTEGER,
          session TEXT,
          ts INTEGER
        )`);
      db.exec('CREATE INDEX IF NOT EXISTS idx_safecheck_attempts_item ON safecheck_attempts(item_id)');
      db.exec('CREATE INDEX IF NOT EXISTS idx_safecheck_attempts_ts ON safecheck_attempts(ts)');
      db.exec(`CREATE TABLE IF NOT EXISTS deepcalc_attempts (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          puzzle_id TEXT NOT NULL,
          ts INTEGER NOT NULL,
          solve_plies INTEGER NOT NULL,      -- solver moves the line demanded (calc depth)
          puzzle_rating INTEGER,
          line_correct INTEGER NOT NULL,     -- 1 = every ply matched (final-move mate tolerance applies)
          user_correct INTEGER NOT NULL, user_total INTEGER NOT NULL,
          opp_correct INTEGER NOT NULL, opp_total INTEGER NOT NULL,   -- predicted defenses
          first_wrong INTEGER,               -- 0-based ply index of the first miss; NULL if clean
          blindfold INTEGER NOT NULL DEFAULT 0,
          time_ms INTEGER NOT NULL DEFAULT 0,
          line TEXT                          -- submitted ucis, space-joined (diagnostics)
        )`);

      if (db.prepare("SELECT 1 FROM meta WHERE key = 'blind_before'").get()) return;
      const old = db.prepare("SELECT rating, rd, vol, games FROM ratings WHERE track = 'blind'").get();
      const std = db.prepare("SELECT rating FROM ratings WHERE track = 'standard'").get() as { rating: number } | undefined;
      const get = (k: string) => (db.prepare('SELECT value FROM meta WHERE key = ?').get(k) as { value: string } | undefined)?.value ?? null;
      db.prepare("INSERT OR IGNORE INTO meta (key, value) VALUES ('blind_before', ?)").run(JSON.stringify({ ts: Date.now(), rating: old ?? null, tax: get('blind_tax'), updated: get('rating_updated_blind') }));
      db.exec("DELETE FROM meta WHERE key IN ('blind_tax', 'rating_updated_blind')");

      if (std) db.prepare("INSERT INTO ratings (track, rating, rd, vol, games) VALUES ('blind', ?, 250, 0.06, 0) ON CONFLICT(track) DO UPDATE SET rating = excluded.rating, rd = excluded.rd, vol = excluded.vol, games = 0").run(Math.max(400, std.rating - 700));
      else db.exec("DELETE FROM ratings WHERE track = 'blind'");
    },
  },
  {
    version: 19,
    name: 'section-ratings',

    up: rateSections,
  },
  {
    version: 20,
    name: 'endgame-bank',

    up: endgamesUp,
  },
  {
    version: 21,
    name: 'openings-from-games',

    up: openingsUp,
  },
];

export const ENGINE_CACHE_KEEP = 50_000;

export function pruneEngineCache(db: DB, keep: number = ENGINE_CACHE_KEEP): number {
  const exists = db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='engine_cache'`).get();
  if (!exists) return 0;
  const n = (db.prepare('SELECT COUNT(*) n FROM engine_cache').get() as { n: number }).n;
  if (n <= keep) return 0;
  return db.prepare(
    `DELETE FROM engine_cache WHERE rowid IN (
       SELECT rowid FROM engine_cache ORDER BY created_ts DESC, rowid DESC LIMIT -1 OFFSET ?
     )`,
  ).run(Math.max(0, Math.floor(keep))).changes;
}

export interface MigrateResult {
  from: number;
  to: number;
  applied: Array<{ version: number; name: string }>;
}

export function headVersion(): number {
  return MIGRATIONS.reduce((m, x) => Math.max(m, x.version), 0);
}

export function runMigrations(db: DB): MigrateResult {
  const from = Number(db.pragma('user_version', { simple: true })) || 0;
  const target = headVersion();
  const applied: Array<{ version: number; name: string }> = [];

  if (from >= target) {
    return { from, to: from, applied };
  }

  const pending = MIGRATIONS
    .filter((m) => m.version > from)
    .sort((a, b) => a.version - b.version);

  let current = from;
  for (const m of pending) {
    try {
      const tx = db.transaction(() => {
        m.up(db);

        db.pragma(`user_version = ${m.version}`);
      });
      tx();
      current = m.version;
      applied.push({ version: m.version, name: m.name });
      console.log(`[migrate] applied v${m.version} (${m.name})`);
    } catch (e) {
      console.error(`[migrate] FAILED at v${m.version} (${m.name}); halting at v${current}`, e);
      throw e;
    }
  }

  console.log(`[migrate] user_version ${from} -> ${current}`);
  return { from, to: current, applied };
}

export default runMigrations;
