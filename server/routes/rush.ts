import { Router } from 'express';
import { db } from '../db/index';
import * as model from '../model/index';
import { NoPuzzle, pickRush, rushLevel } from '../model/selection';
import { readPrefs } from '../prefs';

const MODES = new Set(['3min', '5min', 'survival']);

const MODE_MS: Record<string, number> = { '3min': 180_000, '5min': 300_000, survival: 24 * 3_600_000 };
const router = Router();

function isCount(v: unknown, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
}

function runOf(key: unknown, mode: unknown, startedTs?: unknown): { id: number; mode: string; finalized: number } | undefined {
  if (typeof key !== 'string' || !/^[\w-]{8,80}$/.test(key)) return undefined;
  const find = () => db.prepare('SELECT id, mode, finalized FROM rush_runs WHERE client_key = ?').get(key) as { id: number; mode: string; finalized: number } | undefined;
  const had = find();
  if (had || !MODES.has(String(mode))) return had;
  const now = Date.now(), at = Number(startedTs) > 0 ? Math.min(now, Math.round(Number(startedTs))) : now;
  db.prepare('INSERT OR IGNORE INTO rush_runs (mode, score, misses, duration_ms, ts, started_ts, finalized, client_key) VALUES (?, 0, 0, 0, ?, ?, 0, ?)').run(mode, now, at, key);
  return find();
}

router.get('/next', (req, res) => {
  const count = (v: unknown, max: number) => Math.max(0, Math.min(max, Math.floor(Number(v)) || 0));
  const solved = count(req.query.solved ?? req.query.step, 500), n = Math.max(1, count(req.query.n, 6));
  const not = String(req.query.not ?? req.query.seen ?? '').split(',').filter(Boolean).slice(-300);
  try {
    const mode = MODES.has(String(req.query.mode)) ? String(req.query.mode) : undefined;
    const puzzles = pickRush(solved, n, { start: readPrefs().prefs['rush.start'] as 'near' | 'easy', not, mode });
    res.json({ puzzles, level: rushLevel(mode), ...puzzles[0] });
  } catch (e) {
    res.status(e instanceof NoPuzzle ? 404 : 500).json({ error: (e as Error).message });
  }
});

router.post('/start', (req, res) => {
  const { mode, key } = req.body ?? {};
  if (!MODES.has(mode)) { res.status(400).json({ error: 'need mode (3min|5min|survival)' }); return; }
  if (key !== undefined) {
    const run = runOf(key, mode);
    if (!run) { res.status(400).json({ error: 'bad key' }); return; }
    res.json({ runId: run.id });
    return;
  }
  const now = Date.now();
  const info = db.prepare('INSERT INTO rush_runs (mode, score, misses, duration_ms, ts, started_ts, finalized) VALUES (?, 0, 0, 0, ?, ?, 0)')
    .run(mode, now, now);
  res.json({ runId: Number(info.lastInsertRowid) });
});

router.post('/attempt', (req, res) => {
  const { puzzle, puzzleId, success, timeMs, clientId, moves, runId, key, mode, ts } = (req.body ?? {}) as Record<string, unknown>;
  const id = typeof puzzleId === 'string' && puzzleId ? puzzleId : (puzzle as any)?.id;
  if (typeof id !== 'string' || !id) { res.status(400).json({ error: 'need puzzle id' }); return; }
  const loaded = model.loadPuzzle(id);
  if (!loaded) { res.status(400).json({ error: `unknown puzzle id ${id}` }); return; }

  const userMoves = model.parseUciMoves(moves);
  const derived = userMoves ? model.verifySolution(loaded.puzzle, userMoves) : null;
  const finalSuccess = derived == null ? !!success : derived && !!success;

  const keyed = runOf(key, mode);
  const openRun = keyed ? (keyed.finalized ? undefined : keyed.id) : Number.isInteger(runId)
    ? (db.prepare('SELECT id FROM rush_runs WHERE id = ? AND finalized = 0').get(runId) as any)?.id as number | undefined
    : undefined;
  const length = keyed?.mode ?? (openRun !== undefined ? (db.prepare('SELECT mode FROM rush_runs WHERE id = ?').get(openRun) as { mode: string }).mode : MODES.has(String(mode)) ? String(mode) : null);
  const r = model.recordAttempt({
    track: 'rush', puzzle: loaded.puzzle, success: finalSuccess, timeMs: model.clampMs(timeMs), solvePlies: loaded.solvePlies,
    clientId: typeof clientId === 'string' ? clientId : undefined,
    verified: derived == null ? undefined : true,
    runId: openRun, page: [length ? `rush.${length}` : 'rush'],
    ts: Number(ts) > 0 ? Math.max(Date.now() - 30 * 86_400_000, Math.min(Date.now(), Number(ts))) : undefined,
  });
  res.json({ ratingBefore: Math.round(r.ratingBefore), ratingAfter: Math.round(r.ratingAfter), rd: Math.round(r.rd), section: r.section, moved: r.moved, success: finalSuccess });
});

router.post('/run', (req, res) => {
  const { mode, score, misses, durationMs, key } = req.body ?? {};
  const keyed = runOf(key, mode, req.body?.startedTs);
  const runId = keyed ? keyed.id : req.body?.runId;
  const claimScore = isCount(score, 10_000) ? score : 0;
  const claimMisses = isCount(misses, 10_000) ? misses : 0;

  if (runId != null) {
    if (!Number.isInteger(runId)) { res.status(400).json({ error: 'runId must be an integer' }); return; }
    const run = db.prepare('SELECT id, mode, finalized FROM rush_runs WHERE id = ?').get(runId) as any;
    if (!run) { res.status(404).json({ error: `no rush run ${runId}` }); return; }
    const agg = db.prepare(`SELECT COALESCE(SUM(success = 1), 0) s, COALESCE(SUM(success = 0), 0) f FROM attempts WHERE run_id = ? AND track = 'rush'`)
      .get(runId) as { s: number; f: number };
    const reconcile = (claim: number, server: number) => (!keyed && Math.abs(claim - server) <= 1 ? Math.max(claim, server) : server);
    const finalScore = reconcile(claimScore, agg.s);
    const finalMisses = reconcile(claimMisses, agg.f);
    const duration = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? Math.min(Math.round(durationMs), MODE_MS[run.mode] ?? 24 * 3_600_000) : 0;
    const prevBest = (db.prepare('SELECT MAX(score) b FROM rush_runs WHERE mode = ? AND finalized = 1 AND id != ?').get(run.mode, runId) as any)?.b ?? 0;
    const wrote = db.prepare('UPDATE rush_runs SET score = ?, misses = ?, duration_ms = ?, ts = ?, finalized = 1 WHERE id = ? AND finalized = 0')
      .run(finalScore, finalMisses, duration, Date.now(), runId).changes > 0;

    const storedScore = wrote ? finalScore : (db.prepare('SELECT score FROM rush_runs WHERE id = ?').get(runId) as any).score as number;
    const rush = model.getRating('rush');
    res.json({
      score: storedScore,
      highScore: Math.max(prevBest, storedScore),
      isNewHigh: storedScore > prevBest,
      best: prevBest,
      rushRating: Math.round(rush.rating),
      totalRuns: (db.prepare('SELECT COUNT(*) n FROM rush_runs WHERE finalized = 1').get() as any).n,
    });
    return;
  }

  if (!MODES.has(mode) || !isCount(score, 10_000)) { res.status(400).json({ error: 'need { mode, score }' }); return; }
  const duration = typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
    ? Math.min(Math.round(durationMs), MODE_MS[mode] ?? 24 * 3_600_000) : 0;
  const prevBest = (db.prepare('SELECT MAX(score) b FROM rush_runs WHERE mode = ? AND finalized = 1').get(mode) as any)?.b ?? 0;
  db.prepare('INSERT INTO rush_runs (mode, score, misses, duration_ms, ts, finalized) VALUES (?, ?, ?, ?, ?, 1)')
    .run(mode, score, claimMisses, duration, Date.now());
  const rush = model.getRating('rush');
  res.json({
    score,
    highScore: Math.max(prevBest, score),
    isNewHigh: score > prevBest,
    rushRating: Math.round(rush.rating),
    totalRuns: (db.prepare('SELECT COUNT(*) n FROM rush_runs WHERE finalized = 1').get() as any).n,
  });
});

router.get('/stats', (_req, res) => {
  const rush = model.getRating('rush');
  const highs: Record<string, number> = {};
  for (const m of MODES) highs[m] = (db.prepare('SELECT MAX(score) b FROM rush_runs WHERE mode = ? AND finalized = 1').get(m) as any)?.b ?? 0;
  const recent = db.prepare('SELECT mode, score, misses, duration_ms, ts FROM rush_runs WHERE finalized = 1 ORDER BY ts DESC LIMIT 10').all();
  const total = (db.prepare('SELECT COUNT(*) n FROM rush_runs WHERE finalized = 1').get() as any).n;
  res.json({ rushRating: Math.round(rush.rating), rd: Math.round(rush.rd), games: rush.games, highScores: highs, recent, totalRuns: total });
});

export default router;
