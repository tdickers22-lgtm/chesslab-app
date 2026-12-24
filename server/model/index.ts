import { Chess } from 'chess.js';
import type { Statement } from 'better-sqlite3';
import type { Moved } from '../../shared/ratings';
import { db, getMeta, setMeta } from '../db/index';
import type { Puzzle } from '../../shared/types';
import { glickoExpectedScore } from './glicko2';
import { getRating, movedOf, rateLook } from './ratings';
import { updateThemesOnAttempt, themeWeaknesses, sampleTargetTheme, baselineRating, invalidateGameEvidence } from './bayes';
import { diagramRating, getBlindTax, effectiveRating, refitBlindTax, blindCaps } from './blindtax';
import { wp } from './session/value';
import { refreshDeck } from './deck';
import { addCard, dueCards, countDue, reviewCard, dueThemes, remainingDose, doseStatus, packCards, REVIEW_DOSE, newPerDay } from './srs';

export { getRating, themeWeaknesses, sampleTargetTheme, baselineRating, getBlindTax, effectiveRating, blindCaps, addCard, dueCards, countDue, reviewCard, dueThemes, remainingDose, doseStatus, packCards, REVIEW_DOSE, newPerDay, invalidateGameEvidence };

export type Track = 'standard' | 'blind' | 'rush' | 'calc' | 'chances' | 'defend' | 'tactic';

export interface AttemptResult {

  ratingBefore: number; ratingAfter: number; rd: number; section: string; effective?: number; duplicate?: boolean;

  moved: Moved[];

  rated: boolean;

  repeat?: boolean;
}

const puzzleRdStmt = db.prepare('SELECT rd FROM puzzles WHERE id = ?');

let insertAttemptStmtCached: Statement | null = null;
const insertAttemptStmt = (): Statement => (insertAttemptStmtCached ??= db.prepare(
  `INSERT INTO attempts (track, puzzle_id, success, time_ms, ts, rating_before, rating_after, puzzle_rating, themes, piece_count, solve_plies, effective_rating, client_id, verified, probe, run_id, block_id, rated_ts, rated, repeat, peek)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`));

export function loadPuzzle(id: unknown): { puzzle: Puzzle; solvePlies?: number } | null {
  if (typeof id !== 'string' || !id) return null;
  const row = db.prepare('SELECT * FROM puzzles WHERE id = ?').get(id) as any;
  if (!row) return null;
  return {
    puzzle: {
      id: row.id, fen: row.fen, moves: String(row.moves).split(' '), rating: row.rating,
      themes: (row.themes || '').split(' ').filter(Boolean), pieceCount: row.piece_count, gameUrl: row.game_url,
    },
    solvePlies: row.solve_plies ?? undefined,
  };
}

export function clampMs(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.round(n), 3_600_000) : 0;
}

const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function parseUciMoves(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > 40) return null;
  const moves: string[] = [];
  for (const m of raw) {
    if (typeof m !== 'string') return null;
    const s = m.trim().toLowerCase();
    if (!UCI_RE.test(s)) return null;
    moves.push(s);
  }
  return moves;
}

const uciObj = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] as 'q' | 'r' | 'b' | 'n' | undefined });

export function fenAfter(fen: string, moves: readonly string[]): string {
  const g = new Chess(fen);
  for (const u of moves) g.move(uciObj(u));
  return g.fen();
}

export function verifySolution(puzzle: Pick<Puzzle, 'fen' | 'moves'>, userMoves: string[]): boolean {
  if (puzzle.moves.length < 2) return false;
  const game = (() => {
    try {
      const g = new Chess(puzzle.fen);
      g.move(uciObj(puzzle.moves[0]));
      return g;
    } catch { return null; }
  })();
  if (!game) return false;
  let idx = 1;
  for (const u of userMoves) {
    if (idx >= puzzle.moves.length) return false;
    const expected = puzzle.moves[idx];
    const matches = u === expected || (u.length === 4 && expected.length === 5 && expected.startsWith(u));
    if (!matches) {

      try { game.move(uciObj(u)); } catch { return false; }
      return game.isCheckmate();
    }
    try { game.move(uciObj(expected)); } catch { return false; }
    idx += 1;
    if (idx >= puzzle.moves.length) return true;
    try { game.move(uciObj(puzzle.moves[idx])); } catch { return false; }
    idx += 1;
  }
  return false;
}

export function deviation(puzzle: Pick<Puzzle, 'fen' | 'moves'>, userMoves: string[]): { fen: string; uci: string } | null {
  try {
    const g = new Chess(puzzle.fen);
    g.move(uciObj(puzzle.moves[0]));
    for (let i = 0, idx = 1; i < userMoves.length && idx < puzzle.moves.length; i++, idx += 2) {
      const u = userMoves[i], want = puzzle.moves[idx];
      if (u !== want && !(u.length === 4 && want.startsWith(u))) return i === userMoves.length - 1 ? { fen: g.fen(), uci: u } : null;
      g.move(uciObj(want));
      if (idx + 1 < puzzle.moves.length) g.move(uciObj(puzzle.moves[idx + 1]));
    }
  } catch {  }
  return null;
}

export const mateTask = (themes: readonly string[]): 'mate' | null => (themes.some((t) => /^mate(In\d)?$|Mate$/.test(t)) ? 'mate' : null);

function validateAttempt(puzzle: Puzzle, track: string): void {
  if (!puzzle || typeof puzzle !== 'object') throw new Error('attempt: puzzle required');
  if (typeof puzzle.id !== 'string' || !puzzle.id) throw new Error('attempt: puzzle.id required');
  if (typeof puzzle.fen !== 'string' || !puzzle.fen) throw new Error('attempt: puzzle.fen required');
  if (!Number.isFinite(puzzle.rating)) throw new Error('attempt: puzzle.rating must be a number');
  if (!Array.isArray(puzzle.moves) || puzzle.moves.length === 0 || puzzle.moves.some((m) => typeof m !== 'string')) throw new Error('attempt: puzzle.moves must be a non-empty string array');
  if (!Array.isArray(puzzle.themes) || puzzle.themes.some((t) => typeof t !== 'string')) throw new Error('attempt: puzzle.themes must be a string array');
  if (track === 'blind' && !Number.isFinite(puzzle.pieceCount)) throw new Error('attempt: puzzle.pieceCount required on the blind track');
}

interface StoredAttempt { id: number; effective_rating: number | null; rated: 0 | 1 | null; repeat: 0 | 1 | null }
function findStoredAttempt(clientId: string): StoredAttempt | undefined {
  return db.prepare('SELECT id, effective_rating, rated, repeat FROM attempts WHERE client_id = ?').get(clientId) as StoredAttempt | undefined;
}

const trackRating = (track: Track): string => (track === 'tactic' ? 'standard' : track);

function resultOf(track: Track, moved: Moved[], o: { rated: boolean; repeat: boolean; effective?: number; duplicate?: boolean; page?: string }): AttemptResult {
  const own = o.rated ? moved.find((m) => m.section === o.page) ?? moved.find((m) => !m.section.startsWith('theme.')) : undefined, section = own?.section ?? o.page ?? trackRating(track);
  const now = own ? null : getRating(section);
  return {
    section, moved, ratingBefore: own?.before ?? now!.rating, ratingAfter: own?.after ?? now!.rating, rd: own?.rd ?? now!.rd, rated: !!own,
    effective: o.effective, ...(o.duplicate ? { duplicate: true } : {}), ...(o.repeat ? { repeat: true } : {}),
  };
}

const storedResult = (row: StoredAttempt, track: Track): AttemptResult =>
  resultOf(track, movedOf(`a:${row.id}`), { rated: row.rated !== 0, repeat: !!row.repeat, effective: row.effective_rating ?? undefined, duplicate: true });

export function recordAttempt(opts: {
  track: Track; puzzle: Puzzle; success: boolean; timeMs: number; solvePlies?: number;
  clientId?: string;
  verified?: boolean;
  probe?: boolean;
  runId?: number;
  page?: readonly string[];
  peek?: boolean;
  ahead?: number;

  blockId?: string;

  ts?: number;
}): AttemptResult {
  const { track, puzzle } = opts;
  validateAttempt(puzzle, track);
  const clientId = typeof opts.clientId === 'string' && opts.clientId ? opts.clientId.slice(0, 80) : null;
  if (clientId) {
    const dup = findStoredAttempt(clientId);
    if (dup) return storedResult(dup, track);
  }
  const success = !!opts.success;
  const timeMs = Number.isFinite(Number(opts.timeMs)) ? Number(opts.timeMs) : 0;
  const playedAt = opts.ts != null && Number.isFinite(opts.ts) ? Math.min(Math.round(opts.ts), Date.now()) : undefined;
  const before = getRating(trackRating(track), playedAt);
  const solvePlies = opts.solvePlies != null && Number.isFinite(Number(opts.solvePlies))
    ? Number(opts.solvePlies)
    : Math.ceil((puzzle.moves.length - 1) / 2);

  let itemRating = puzzle.rating;
  let effective: number | undefined;
  if (track === 'blind') {
    effective = opts.ahead != null ? diagramRating(puzzle.rating, opts.ahead) : effectiveRating(puzzle.rating, puzzle.pieceCount, solvePlies);
    itemRating = effective;
  }

  const puzzleRd = (puzzleRdStmt.get(puzzle.id) as { rd: number | null } | undefined)?.rd ?? 90;
  const peek = track === 'blind' && !!opts.peek;
  const repeat = db.prepare('SELECT 1 FROM attempts WHERE puzzle_id = ? LIMIT 1').get(puzzle.id) !== undefined;
  const page = opts.page ?? (track === 'blind' ? [opts.ahead != null ? 'blind.diagram' : 'blind.empty'] : [track]);
  const rated = !repeat && page.length > 0;
  let moved: Moved[] = [];

  const commit = db.transaction(() => {

    const ratedTs = Date.now();
    const ts = opts.ts != null && Number.isFinite(opts.ts) ? Math.round(opts.ts) : ratedTs;
    const id = Number(insertAttemptStmt().run(track, puzzle.id, success ? 1 : 0, timeMs, ts, repeat ? null : before.rating, null, puzzle.rating,
      puzzle.themes.join(' '), opts.ahead == null && Number.isFinite(puzzle.pieceCount) ? puzzle.pieceCount : null, solvePlies, effective ?? null,
      clientId, opts.verified == null ? null : (opts.verified ? 1 : 0), opts.probe == null ? null : (opts.probe ? 1 : 0),
      Number.isInteger(opts.runId) ? opts.runId : null,
      typeof opts.blockId === 'string' && opts.blockId ? opts.blockId.slice(0, 200) : null, rated ? ratedTs : null, rated ? 1 : 0, repeat ? 1 : 0, track === 'blind' ? (peek ? 1 : 0) : null).lastInsertRowid);
    if (!repeat) {
      moved = rateLook({
        src: `a:${id}`, ts: playedAt ?? ratedTs, score: success ? (peek ? 0.5 : 1) : 0, page, item: { rating: itemRating, rd: puzzleRd },
        themes: track === 'rush' ? [] : puzzle.themes, otherWay: track === 'blind' || track === 'calc' || track === 'tactic',
      });
      const own = moved.find((m) => m.section === track);
      if (own && track !== 'tactic') db.prepare('UPDATE attempts SET rating_after = ? WHERE id = ?').run(own.after, id);
    }

    if (track !== 'rush') {
      if (!repeat) updateThemesOnAttempt();
      if (!success) failedPuzzleCard(track, puzzle, playedAt);
    }
  });
  try {
    commit();
  } catch (e) {

    if (clientId && /attempts\.client_id/.test((e as Error).message ?? '')) {
      const dup = findStoredAttempt(clientId);
      if (dup) return storedResult(dup, track);
    }
    throw e;
  }

  if (track === 'blind') refitBlindTax();
  return resultOf(track, moved, { rated, repeat, effective, page: page[0] });
}

export function failedPuzzleCard(track: string, puzzle: Puzzle, at = Date.now()): void {
  const ref = `${track}:${puzzle.id}`;
  addCard('puzzle', ref, puzzle.fen, { themes: puzzle.themes, moves: puzzle.moves, track, rating: puzzle.rating });
  db.prepare("UPDATE srs_cards SET retired = 0, due = MIN(due, ?) WHERE kind = 'puzzle' AND ref = ?").run(at, ref);
}

export function absorbNewMistakes(): number {
  const lastId = Number(getMeta('skills_seeded_until') ?? 0);

  const rows = db.prepare(`SELECT m.id, m.motifs, m.severity, m.fen, m.best_line, m.game_id, m.ply, g.time_class
    FROM counted_mistakes m JOIN games g ON g.id = m.game_id WHERE m.id > ? ORDER BY m.id -- all kinds: see above`).all(lastId) as any[];
  for (const row of rows) {
    if (row.time_class === 'bullet') continue;
    const motifs = JSON.parse(row.motifs || '[]') as string[];
    if (row.severity === 'blunder' || (row.severity === 'mistake' && motifs.length > 0)) {
      addCard('mistake', `${row.game_id}:${row.ply}`, row.fen, {
        themes: motifs.map((m: string) => m.replace(/^allowed:/, '')),
        bestLine: JSON.parse(row.best_line || '[]'),
        gameId: row.game_id, ply: row.ply,
      });
    }
  }
  if (rows.length) setMeta('skills_seeded_until', String(rows[rows.length - 1].id));
  if (rows.length) refreshDeck();
  invalidateGameEvidence();
  return rows.length;
}

export function computeCalibration() {
  type CalRow = { success: number; elo: number; item: number; rd: number | null; probe: number | null };
  const summarize = (rows: CalRow[]) => {
    const buckets = Array.from({ length: 10 }, () => ({ psum: 0, obs: 0, n: 0 }));
    let brierSum = 0;
    for (const r of rows) {
      const p = glickoExpectedScore(r.elo, r.item, r.rd ?? 90);
      brierSum += (r.success - p) ** 2;
      const b = Math.min(9, Math.max(0, Math.floor(p * 10)));
      buckets[b].psum += p; buckets[b].obs += r.success; buckets[b].n++;
    }
    return {
      n: rows.length,
      brier: rows.length ? brierSum / rows.length : null,
      buckets: buckets.filter((b) => b.n > 0).map((b) => ({ predicted: b.psum / b.n, observed: b.obs / b.n, n: b.n })),
    };
  };
  type Segment = ReturnType<typeof summarize>;
  const out: Record<string, Segment & { segments: { probe: Segment; organic: Segment } }> = {};
  for (const track of ['standard', 'blind']) {
    const itemCol = track === 'blind' ? 'effective_rating' : 'puzzle_rating';
    const rows = db.prepare(
      `SELECT a.success AS success, a.rating_before AS elo, a.${itemCol} AS item, p.rd AS rd, a.probe AS probe
       FROM attempts a LEFT JOIN puzzles p ON p.id = a.puzzle_id
       WHERE a.track = ? AND a.rating_before IS NOT NULL AND a.${itemCol} IS NOT NULL`,
    ).all(track) as CalRow[];

    out[track] = {
      ...summarize(rows),
      segments: { probe: summarize(rows.filter((r) => r.probe === 1)), organic: summarize(rows.filter((r) => r.probe !== 1)) },
    };
  }
  return out;
}

export function report() {
  const ratings = Object.fromEntries(
    ['standard', 'blind'].map((t) => [t, getRating(t)]),
  );

  const phaseRows = db.prepare(`
    SELECT m.phase phase, m.severity severity, m.eval_before eb, m.eval_after ea
      FROM rated_mistakes m JOIN games g ON g.id = m.game_id
     WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz')`).all() as { phase: string; severity: string; eb: number | null; ea: number | null }[];
  const phaseMap = new Map<string, { phase: string; severity: string; n: number; wpLost: number }>();
  for (const r of phaseRows) {
    const key = `${r.phase}|${r.severity}`;
    const row = phaseMap.get(key) ?? { phase: r.phase, severity: r.severity, n: 0, wpLost: 0 };
    row.n += 1;
    row.wpLost += Math.max(0, wp(r.eb ?? 0) - wp(r.ea ?? 0));
    phaseMap.set(key, row);
  }
  const phases = [...phaseMap.values()];
  const openings = db.prepare(`
    SELECT color, opening_name, COUNT(*) n,
           SUM(result = 'win') w, SUM(result = 'draw') d, SUM(result = 'loss') l,
           AVG(accuracy) avg_acc
    FROM rated_games WHERE opening_name IS NOT NULL AND time_class IN ('rapid','blitz')
    GROUP BY color, opening_name HAVING n >= 5 ORDER BY n DESC LIMIT 40`).all();
  const overall = db.prepare(`SELECT COUNT(*) games, SUM(analyzed) analyzed FROM rated_games`).get();
  const coach = db.prepare(`SELECT COUNT(*) n, SUM(result='win') w, SUM(result='draw') d, SUM(result='loss') l FROM coach_games WHERE result != 'abandoned'`).get();
  return {
    ratings,
    blindTax: getBlindTax(),
    blindCaps: blindCaps((ratings as any).blind.rating),
    weaknesses: themeWeaknesses().slice(0, 20),
    phases,
    openings,
    overall,
    coach,
    srsDue: countDue(),
    srsDose: remainingDose(),
    lastSync: getMeta('last_sync_check'),
  };
}
