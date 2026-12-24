import { Router } from 'express';
import { Chess } from 'chess.js';
import { db } from '../db/index';
import { sharedPool } from '../engine/pool';
import { boardLines, sideOf, terminalOf } from '../engine/display';
import { liveAnalysis, parseLiveQuery } from '../engine/live';
import { openSSE } from '../net/sse';

const router = Router();

router.get('/status', (_req, res) => res.json({ module: 'analysis', ready: true, live: liveAnalysis().stats() }));

const EVAL_DEPTH = 18;

router.post('/eval', async (req, res) => {
  const fen = typeof req.body?.fen === 'string' ? req.body.fen.trim() : '';
  const rawMpv = Number(req.body?.multipv);
  const multipv = Number.isFinite(rawMpv) ? Math.min(5, Math.max(1, Math.floor(rawMpv))) : 3;

  let chess: Chess;
  try { chess = new Chess(fen); } catch { res.status(400).json({ error: 'invalid FEN' }); return; }

  const side = sideOf(fen);

  const term = terminalOf(chess, side);
  if (term) {
    res.json({ fen, lines: [], terminal: term.terminal, scoreText: term.scoreText, cpWhite: term.cpWhite, depth: 0 });
    return;
  }

  const live = liveAnalysis().peek(fen, multipv, EVAL_DEPTH);
  if (live) { res.json({ fen, lines: live.lines, depth: live.depth, terminal: null, cached: true }); return; }

  try {
    const evals = await sharedPool().with((e) => e.evaluate(fen, { depth: EVAL_DEPTH, multipv }));
    const lines = boardLines(fen, evals);
    const depth = lines.reduce((m, l) => Math.max(m, l.depth), 0);
    res.json({ fen, lines, depth, terminal: null });
  } catch (e: any) {
    res.status(500).json({ error: e?.message || 'engine error' });
  }
});

router.get('/live', (req, res) => {
  const q = parseLiveQuery(req.query as Record<string, unknown>);
  if ('error' in q) { res.status(400).json({ error: q.error }); return; }
  const sse = openSSE(res);
  const handle = liveAnalysis().start(q, {
    info: (s) => sse.send('info', s),
    done: (s) => { sse.send('done', s); sse.end(); },
    preempted: () => { sse.send('preempted', { fen: q.fen }); sse.end(); },
    error: (message) => { sse.send('error', { message }); sse.end(); },
  });
  sse.onClientClose(() => handle.cancel());
});

router.post('/warm', (_req, res) => { liveAnalysis().warm(); res.status(204).end(); });

router.get('/game/:id', (req, res) => {
  const row = db.prepare(
    `SELECT id, color, result, result_detail AS resultDetail, opp_name AS oppName,
            opening_name AS openingName, eco, user_rating AS userRating, opp_rating AS oppRating,
            end_time AS endTime, ply_count AS plyCount, pgn
     FROM games WHERE id = ?`,
  ).get(req.params.id) as any;
  if (!row) { res.status(404).json({ error: 'game not found' }); return; }

  const evalRows = db.prepare('SELECT ply, cp, best_move AS bestMove FROM evals WHERE game_id = ? ORDER BY ply')
    .all(req.params.id) as any[];
  const evals = evalRows
    .filter((e) => e.bestMove !== '' || e.ply === 1)
    .map((e) => ({ ply: e.ply, cp: e.cp, bestMove: e.bestMove }));

  const labels = Object.fromEntries((db.prepare('SELECT ply, label FROM move_labels WHERE game_id = ?').all(req.params.id) as Array<{ ply: number; label: string }>).map((l) => [l.ply, l.label]));

  res.json({
    id: row.id,
    color: row.color,
    result: row.result,
    resultDetail: row.resultDetail,
    oppName: row.oppName,
    openingName: row.openingName,
    eco: row.eco,
    userRating: row.userRating,
    oppRating: row.oppRating,
    endTime: row.endTime,
    plyCount: row.plyCount,
    pgn: row.pgn,
    evals,
    labels,
  });
});

export default router;
