import type DatabaseT from 'better-sqlite3';
import type { Glicko } from '../../shared/types';
import { SQUARE_DRILLS, visionLevels, type VisionDrill } from '../../shared/vision';
import { classics } from '../tablebase/classics';
import { glickoUpdate } from './glicko2';
import { classicItem, ownPosition, visionItem } from './itemEstimates';
import { rate, RATING_TABLES, readRating, START_RD, VOL_NEW } from './ratingCore';

type DB = DatabaseT.Database;

const KEPT = ['standard', 'rush', 'blind'] as const;
const BACKUP = 'ratings_before_v19', STAMPS = 'rating_stamps_before_v19';
const has = (db: DB, table: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(table) !== undefined;
const columns = (db: DB, table: string): Set<string> => new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map((c) => c.name));

interface Step { ts: number; id: number; run: () => void }

interface AttemptRow {
  id: number; track: string; puzzle_id: string; success: number; ts: number; rating_before: number | null; rating_after: number | null;
  puzzle_rating: number; effective_rating: number | null; themes: string | null; piece_count: number | null; peek: number | null; mode: string | null; rd: number | null; repeat: number | null;
}

function attempts(db: DB): Step[] {
  const cols = columns(db, 'attempts'), rows = db.prepare(`SELECT a.id, a.track, a.puzzle_id, a.success, COALESCE(a.rated_ts, a.ts) ts, a.rating_before, a.rating_after, a.puzzle_rating, a.effective_rating,
      a.themes, a.piece_count, ${cols.has('peek') ? 'a.peek' : 'NULL peek'}, ${cols.has('repeat') ? 'a.repeat' : 'NULL "repeat"'}, r.mode, p.rd
    FROM attempts a LEFT JOIN puzzles p ON p.id = a.puzzle_id LEFT JOIN rush_runs r ON r.id = a.run_id WHERE a.puzzle_rating IS NOT NULL ORDER BY a.id`).all() as AttemptRow[];
  const seen = new Set<string>();
  return rows.flatMap((a): Step[] => {
    const first = !seen.has(a.puzzle_id) && a.repeat !== 1;
    seen.add(a.puzzle_id);
    const src = `a:${a.id}`, item = { rating: a.puzzle_rating, rd: a.rd ?? 90 }, themes = first ? (a.themes ?? '').split(' ').filter(Boolean) : [], score = a.success ? 1 : 0;
    const at = (run: () => void): Step[] => [{ ts: a.ts, id: a.id, run }];
    const look = { src, ts: a.ts, score };
    if (a.track === 'standard') return at(() => { rate(db, { ...look, page: [], themes, item }); if (a.rating_after !== null) keep(db, 'standard', a); });
    if (a.track === 'rush' && a.rating_after !== null) return at(() => { if (a.mode) rateOnly(db, `rush.${a.mode}`, { ...look, item }); keep(db, 'rush', a); });

    if (a.track === 'blind' && a.peek !== null && a.rating_after !== null && first) {
      const hard = { rating: a.effective_rating ?? a.puzzle_rating, rd: item.rd }, s = a.success ? (a.peek ? 0.5 : 1) : 0;
      return at(() => { rateOnly(db, a.piece_count === null ? 'blind.diagram' : 'blind.empty', { ...look, score: s, item: hard }); keep(db, 'blind', { ...a, puzzle_rating: hard.rating }, s); });
    }
    if (['calc', 'chances', 'defend', 'tactic'].includes(a.track) && first) return at(() => { rate(db, { ...look, page: [a.track], themes, item, otherWay: a.track === 'calc' || a.track === 'tactic' }); });
    return [];
  });
}

function keep(db: DB, section: string, a: AttemptRow, score = a.success ? 1 : 0): void {
  const item = { rating: a.puzzle_rating, rd: a.rd ?? 90 }, row = db.prepare('SELECT rating, rd, vol, games FROM ratings WHERE track = ?').get(section) as Glicko | undefined;
  const before = row ? readRating(db, section, a.ts) : { rating: a.rating_before ?? a.rating_after!, rd: section === 'rush' ? 350 : section === 'blind' ? START_RD : 300, vol: 0.06, games: 0 };
  const g = { ...glickoUpdate(before, item.rating, item.rd, score), rating: a.rating_after! };
  store(db, section, g, a.ts);
  event(db, section, { ts: a.ts, src: `a:${a.id}`, item: null, against: item, score, before: a.rating_before ?? before.rating, g });
}
function store(db: DB, section: string, g: Glicko, ts: number): void {
  db.prepare('INSERT OR REPLACE INTO ratings (track, rating, rd, vol, games) VALUES (?, ?, ?, ?, ?)').run(section, g.rating, g.rd, g.vol, g.games);
  db.prepare('INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)').run(`rating_updated_${section}`, String(ts));
}
const event = (db: DB, section: string, e: { ts: number; src: string; item: string | null; against: { rating: number; rd: number }; score: number; before: number; g: Glicko }): void => {
  db.prepare('INSERT INTO rating_events (section, ts, src, item, item_rating, item_rd, score, before, after, rd, n) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(section, e.ts, e.src, e.item, e.against.rating, e.against.rd, e.score, e.before, e.g.rating, e.g.rd, e.g.games);
};

function rateOnly(db: DB, section: string, o: { src: string; ts: number; score: number; item: { rating: number; rd: number } }): void {
  const before = readRating(db, section, o.ts), g = glickoUpdate(before, o.item.rating, o.item.rd, o.score);
  store(db, section, g, o.ts);
  event(db, section, { ts: o.ts, src: o.src, item: null, against: o.item, score: o.score, before: before.rating, g });
}

function cards(db: DB): Step[] {
  if (!has(db, 'card_reviews')) return [];
  const rows = db.prepare(`SELECT r.id, r.ts, r.pass, r.themes, c.fen, c.data FROM card_reviews r JOIN srs_cards c ON c.id = r.card_id WHERE r.first = 1 AND r.kind = 'mistake' ORDER BY r.id`).all() as Array<{ id: number; ts: number; pass: number; themes: string | null; fen: string; data: string }>;
  return rows.flatMap((r) => {
    let d: { gameId?: string; ply?: number; bestLine?: string[] } = {};
    try { d = JSON.parse(r.data || '{}') ?? {}; } catch { return []; }
    if (!d.gameId || !d.ply || !d.bestLine?.length) return [];
    const it = ownPosition(String(d.gameId), Number(d.ply), r.fen, d.bestLine.slice(0, 1));
    return [{ ts: r.ts, id: r.id, run: () => { rate(db, { src: `c:${r.id}`, ts: r.ts, score: r.pass ? 1 : 0, page: ['mistakes'], themes: (r.themes ?? '').split(' ').filter(Boolean), name: it.name, item: it.item }); } }];
  });
}

function endings(db: DB): Step[] {
  if (!has(db, 'tb_attempts')) return [];
  const rows = db.prepare('SELECT id, ts, fen, quality, result FROM tb_attempts ORDER BY id').all() as Array<{ id: number; ts: number; fen: string; quality: string | null; result: string | null }>;
  const at = new Map(classics.flatMap((c) => [...c.starters, ...c.variants].map((v) => [v.fen, { family: c.id, seed: v.seed, goal: c.goal }] as const)));
  const groups: Array<typeof rows> = [], no = (f: string) => Number(f.split(' ')[5]), side = (f: string) => f.split(' ')[1];
  for (const r of rows) {
    const g = groups[groups.length - 1], prev = g?.[g.length - 1];
    if (prev && !prev.result && side(prev.fen) === side(r.fen) && no(r.fen) === no(prev.fen) + 1) g.push(r);

    else if (prev && prev.fen === r.fen) g.push(r);
    else groups.push([r]);
  }
  const seen = new Set<string>();
  return groups.flatMap((g) => {
    const what = at.get(g[0].fen), last = g[g.length - 1], missed = g.some((r) => r.quality === 'blunder');
    if (!what || seen.has(what.seed) || (!last.result && !missed)) return [];
    seen.add(what.seed);
    const it = classicItem(what.seed), good = !missed && (last.result === 'won' || (what.goal === 'draw' && last.result === 'drawn'));
    return [{ ts: last.ts, id: g[0].id, run: () => { rate(db, { src: `e:${g[0].id}`, ts: last.ts, score: good ? 1 : 0, page: [`endgame.${what.family}`], name: it.name, item: it.item }); } }];
  });
}

function vision(db: DB): void {
  let state: Record<string, { level?: number; plays?: number; extra?: Record<string, number> }> = {};
  try { state = JSON.parse((db.prepare("SELECT value FROM meta WHERE key = 'vision_state'").pluck().get() as string | undefined) || '{}') ?? {}; } catch { return; }
  const seeds = SQUARE_DRILLS.flatMap((d: VisionDrill) => {
    const s = state[d], plays = Math.max(0, Math.round(Number(s?.plays) || 0));
    if (!plays) return [];

    const best = Number(s?.extra?.white) || 0, level = d === 'coordinates' ? Math.max(1, Math.min(10, Math.floor((best - 6) / 3))) : Math.max(1, Math.round(Number(s?.level) || 1));
    return [{ d, plays, rating: visionItem(d, Math.min(level, visionLevels(d).length)).item.rating + 120 }];
  });
  const rd = Math.round(START_RD * 0.8);
  for (const x of seeds) db.prepare('INSERT OR REPLACE INTO ratings (track, rating, rd, vol, games) VALUES (?, ?, ?, ?, ?)').run(`vision.${x.d}`, x.rating, rd, VOL_NEW, x.plays);
  const n = seeds.reduce((a, x) => a + x.plays, 0);
  if (n) db.prepare('INSERT OR REPLACE INTO ratings (track, rating, rd, vol, games) VALUES (?, ?, ?, ?, ?)').run('vision', seeds.reduce((a, x) => a + x.rating * x.plays, 0) / n, rd, VOL_NEW, n);
}

const STAMP_SQL = "SELECT key, value FROM meta WHERE key LIKE 'rating\\_updated\\_%' ESCAPE '\\'";

export function rateSections(db: DB): void {
  if (has(db, BACKUP)) return;
  db.exec(`CREATE TABLE ${BACKUP} AS SELECT * FROM ratings; CREATE TABLE ${STAMPS} AS ${STAMP_SQL};`);
  db.exec(RATING_TABLES);
  db.exec(`DELETE FROM ratings; DELETE FROM meta WHERE key LIKE 'rating\\_updated\\_%' ESCAPE '\\';`);
  const steps = [...attempts(db), ...cards(db), ...endings(db)].map((s, i) => ({ ...s, i }));

  steps.sort((a, b) => a.ts - b.ts || a.i - b.i);
  for (const s of steps) s.run();
  vision(db);

  for (const t of KEPT) {
    const old = db.prepare(`SELECT * FROM ${BACKUP} WHERE track = ?`).get(t) as (Glicko & { track: string }) | undefined;
    db.prepare('DELETE FROM ratings WHERE track = ?').run(t);
    db.prepare('DELETE FROM meta WHERE key = ?').run(`rating_updated_${t}`);
    if (!old) continue;
    db.prepare('INSERT INTO ratings (track, rating, rd, vol, games) VALUES (?, ?, ?, ?, ?)').run(t, old.rating, old.rd, old.vol, old.games);
    const stamp = db.prepare(`SELECT value FROM ${STAMPS} WHERE key = ?`).pluck().get(`rating_updated_${t}`) as string | undefined;
    if (stamp) db.prepare('INSERT INTO meta (key, value) VALUES (?, ?)').run(`rating_updated_${t}`, stamp);
  }

  db.exec(`INSERT INTO ratings SELECT * FROM ${BACKUP} WHERE track NOT IN (SELECT track FROM ratings)`);
}

const OLDER = "('standard', 'rush', 'blind', 'calc', 'chances', 'defend')";

export function undoSectionRatings(db: DB): boolean {
  if (!has(db, BACKUP)) return false;
  db.transaction(() => {
    db.exec(`DELETE FROM ratings WHERE track NOT IN ${OLDER} OR games <= COALESCE((SELECT b.games FROM ${BACKUP} b WHERE b.track = ratings.track), 0);
      DELETE FROM meta WHERE key LIKE 'rating\\_updated\\_%' ESCAPE '\\' AND substr(key, 16) NOT IN (SELECT track FROM ratings);
      INSERT OR IGNORE INTO ratings SELECT * FROM ${BACKUP}; INSERT OR IGNORE INTO meta (key, value) SELECT key, value FROM ${STAMPS};
      DROP TABLE ${BACKUP}; DROP TABLE ${STAMPS}; DROP TABLE rating_events; DROP TABLE rating_items;`);
    db.pragma('user_version = 18');
  })();
  return true;
}
