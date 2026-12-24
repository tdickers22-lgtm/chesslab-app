PRAGMA journal_mode=WAL;

CREATE TABLE IF NOT EXISTS puzzles (
  id TEXT PRIMARY KEY,
  fen TEXT NOT NULL,
  moves TEXT NOT NULL,
  rating INTEGER NOT NULL,
  rd INTEGER,
  popularity INTEGER,
  nb_plays INTEGER,
  themes TEXT,
  game_url TEXT,
  opening_tags TEXT,
  piece_count INTEGER,
  solve_plies INTEGER       
);
CREATE INDEX IF NOT EXISTS idx_puzzles_rating ON puzzles(rating);
CREATE INDEX IF NOT EXISTS idx_puzzles_pieces ON puzzles(piece_count, solve_plies, rating);

CREATE TABLE IF NOT EXISTS games (
  id TEXT PRIMARY KEY,
  url TEXT,
  end_time INTEGER,
  time_class TEXT,
  time_control TEXT,
  color TEXT,
  result TEXT,
  result_detail TEXT,
  user_rating INTEGER,
  opp_rating INTEGER,
  opp_name TEXT,
  eco TEXT,
  opening_name TEXT,
  ply_count INTEGER,
  pgn TEXT,
  analyzed INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_games_time ON games(end_time);

CREATE TABLE IF NOT EXISTS mistakes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT REFERENCES games(id),
  ply INTEGER,
  fen TEXT,
  move_played TEXT,
  best_move TEXT,
  eval_before INTEGER,
  eval_after INTEGER,
  cp_loss INTEGER,
  severity TEXT,
  phase TEXT,
  motifs TEXT,
  best_line TEXT
);
CREATE INDEX IF NOT EXISTS idx_mistakes_game ON mistakes(game_id);

CREATE TABLE IF NOT EXISTS evals (
  game_id TEXT,
  ply INTEGER,
  cp INTEGER,            
  best_move TEXT,
  PRIMARY KEY (game_id, ply)
);

CREATE TABLE IF NOT EXISTS attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  track TEXT NOT NULL,
  puzzle_id TEXT,
  success INTEGER,
  time_ms INTEGER,
  ts INTEGER,
  rating_before REAL,
  rating_after REAL,
  puzzle_rating INTEGER,
  themes TEXT,
  piece_count INTEGER,      
  solve_plies INTEGER,
  effective_rating REAL,    
  client_id TEXT,           
  verified INTEGER,         
  probe INTEGER,            
  run_id INTEGER            
);
CREATE INDEX IF NOT EXISTS idx_attempts_track ON attempts(track, ts);

CREATE TABLE IF NOT EXISTS ratings (
  track TEXT PRIMARY KEY,
  rating REAL,
  rd REAL,
  vol REAL,
  games INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS skills (
  theme TEXT PRIMARY KEY,
  alpha REAL DEFAULT 1,
  beta REAL DEFAULT 1,
  elo REAL DEFAULT 1500,
  elo_rd REAL DEFAULT 350,
  attempts INTEGER DEFAULT 0,
  updated INTEGER
);

CREATE TABLE IF NOT EXISTS srs_cards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT,             
  ref TEXT,
  fen TEXT,
  data TEXT,             
  due INTEGER,
  stability REAL,
  difficulty REAL,
  reps INTEGER DEFAULT 0,
  lapses INTEGER DEFAULT 0,
  state INTEGER DEFAULT 0,
  last_review INTEGER,
  retired INTEGER DEFAULT 0,   
  introduced_at INTEGER        
);
CREATE INDEX IF NOT EXISTS idx_srs_due ON srs_cards(due);

CREATE UNIQUE INDEX IF NOT EXISTS idx_srs_ref ON srs_cards(kind, ref);

CREATE TABLE IF NOT EXISTS coach_games (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER,
  color TEXT,            
  result TEXT,           
  pgn TEXT,
  moves TEXT,            
  target_themes TEXT,
  engine_elo INTEGER,
  analyzed INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS explanations (
  game_id TEXT,
  ply INTEGER,
  model TEXT,
  text TEXT,
  created INTEGER,
  PRIMARY KEY (game_id, ply, model)
);
