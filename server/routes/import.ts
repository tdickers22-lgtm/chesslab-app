import { Router } from 'express';
import { db } from '../db/index';
import { analyzeGame } from '../analysis/analyzer';
import { runAnalysis } from '../analysis/inflight';
import { slot } from '../engine/slot';
import { absorbNewMistakes } from '../model/index';
import { fetchLichessGames } from '../ingest/lichess';
import { parsePgnGames, splitPgnGames, type PgnParseReport } from '../ingest/pgn';
import { isGameKind } from '../sync/kind';
import type { NewGame } from '../sync/ingest';

const router = Router();

const ANALYZABLE = new Set(['rapid', 'blitz', 'classical']);
const MIN_PLIES = 12;

const WANTED_SQL = `source IN ('lichess', 'pgn') AND ply_count >= ${MIN_PLIES}
      AND (time_class IN ('rapid', 'blitz', 'classical') OR kind IN ('bot', 'friend'))`;

const prog = {
  analyzing: false,
  remaining: 0,
  analyzed: 0,
  absorbed: 0,
  lastError: null as string | null,
};
let queue: NewGame[] = [];
let working = false;

function enqueueForAnalysis(games: NewGame[]): number {
  const toDo = games.filter((g) => (ANALYZABLE.has(g.time_class) || g.kind === 'bot' || g.kind === 'friend') && g.ply_count >= MIN_PLIES);
  queue.push(...toDo);
  prog.remaining = queue.length;
  if (toDo.length) void worker();
  return toDo.length;
}

async function worker(): Promise<void> {
  if (working) return;
  working = true;
  prog.analyzing = true;
  prog.lastError = null;
  try {
    let didAny = false;
    while (queue.length) {
      const g = queue.shift()!;
      prog.remaining = queue.length;
      try {

        await runAnalysis(g.id, (ctl) => slot.background(() => analyzeGame(
          { id: g.id, pgn: g.pgn, color: g.color },
          { priority: 'background', onProgress: ctl.onProgress, onStage: ctl.onStage, urgent: ctl.urgent, wanted: ctl.wanted },
        ))).job;
        prog.analyzed++;
        didAny = true;
      } catch (err) {
        prog.lastError = (err as Error).message;
        console.log(`[import] analysis failed for ${g.id}: ${prog.lastError}`);
      }
    }
    if (didAny) prog.absorbed += absorbNewMistakes();
  } finally {
    working = false;
    prog.analyzing = false;
  }
}

export function recoverOrphanedImports(): number {
  const rows = db.prepare(`
    SELECT * FROM games
    WHERE analyzed = 0 AND ${WANTED_SQL} AND time_class NOT IN ('rapid', 'blitz')
      AND COALESCE(analyze_attempts, 0) < 3 -- all kinds: a queue
  `).all() as NewGame[];
  if (!rows.length) return 0;
  const bump = db.prepare('UPDATE games SET analyze_attempts = COALESCE(analyze_attempts,0)+1 WHERE id = ?');
  for (const g of rows) bump.run(g.id);
  console.log(`[import] re-queueing ${rows.length} unanalyzed imported game(s) from previous runs`);
  return enqueueForAnalysis(rows);
}

router.post('/lichess', async (req, res) => {
  const username = String(req.body?.username ?? '').trim();
  const max = Number(req.body?.max) || 100;
  if (!username) return res.status(400).json({ error: 'username is required' });
  try {
    const fresh = await fetchLichessGames(username, max);
    const analyzing = enqueueForAnalysis(fresh);
    res.json({
      inserted: fresh.length,
      analyzing,
      sample: fresh.slice(0, 5).map((g) => ({ id: g.id, result: g.result, timeClass: g.time_class, opening: g.opening_name })),
    });
  } catch (err: any) {

    res.status(err?.offline ? 503 : 502).json({ error: (err as Error).message, offline: !!err?.offline });
  }
});

const PGN_BATCH = 20;

router.post('/pgn', async (req, res) => {
  const pgn = String(req.body?.pgn ?? '');
  const color = req.body?.color === 'white' || req.body?.color === 'black' ? req.body.color : undefined;
  const kind = isGameKind(req.body?.kind) && req.body.kind !== 'rated' ? req.body.kind : undefined;
  if (!pgn.trim()) return res.status(400).json({ error: 'pgn text is required' });
  try {
    const chunks = splitPgnGames(pgn);
    const r: PgnParseReport = { inserted: [], parsed: 0, duplicates: 0, skipped: 0, colorUnknown: 0 };
    for (let i = 0; i < chunks.length; i += PGN_BATCH) {
      const part = parsePgnGames(chunks.slice(i, i + PGN_BATCH).join('\n\n'), { color, kind });
      r.inserted.push(...part.inserted);
      for (const k of ['parsed', 'duplicates', 'skipped', 'colorUnknown'] as const) r[k] += part[k];
      await new Promise((next) => setImmediate(next));
    }
    const analyzing = enqueueForAnalysis(r.inserted);
    const kinds: Record<string, number> = {};
    for (const g of r.inserted) kinds[g.kind ?? 'other'] = (kinds[g.kind ?? 'other'] ?? 0) + 1;
    res.json({
      inserted: r.inserted.length,
      analyzing,
      parsed: r.parsed,
      duplicates: r.duplicates,
      skipped: r.skipped,

      colorUnknown: r.colorUnknown,
      kinds,
      sample: r.inserted.slice(0, 5).map((g) => ({ id: g.id, result: g.result, timeClass: g.time_class, opening: g.opening_name })),
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

const countBySource = db.prepare('SELECT source, COUNT(*) c FROM games GROUP BY source -- all kinds');

const countPendingImported = () => db.prepare(`SELECT COUNT(*) c FROM games WHERE analyzed = 0 AND ${WANTED_SQL} -- all kinds: a queue`);

router.get('/status', (_req, res) => {
  const bySource: Record<string, number> = {};
  for (const r of countBySource.all() as { source: string | null; c: number }[]) {
    bySource[r.source ?? 'unknown'] = r.c;
  }
  res.json({
    bySource,
    imported: (bySource.lichess ?? 0) + (bySource.pgn ?? 0),
    pendingAnalysis: (countPendingImported().get() as { c: number }).c,
    analysis: { ...prog },
  });
});

export default router;
