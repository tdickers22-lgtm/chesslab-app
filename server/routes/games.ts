import { Router } from 'express';
import { Chess, type Move } from 'chess.js';
import { db, getMeta, setMeta } from '../db/index';
import { sharedPool, warmAnalysisEngines } from '../engine/pool';
import { analyzeGame, analysisTotal, MAX_PLIES } from '../analysis/analyzer';
import { PLAN_ID } from '../analysis/plan';
import { escalateAnalysis, runAnalysis, watchAnalysis, type AnalysisProgress, type AnalysisStage } from '../analysis/inflight';
import { openSSE, wantsSSE } from '../net/sse';
import { gameLabels, labelGame, movesOf, ratingsOf, type EvalRow, type PlyClass } from '../analysis/labels';
import { ladder, pointsLost } from '../../shared/parity/expected';
import { MODEL } from '../../shared/parity/model';
import { buildGameReport } from '../analysis/report';
import { explainMove, explainId, BackendUnavailableError, type ExplainResult } from '../explain/llm';
import { loadWalls } from '../review/walls';
import { absorbNewMistakes } from '../model/index';
import { drillsKind } from '../model/srs';
import { buildReviewContext, hisExpected, parseReviewGame } from '../review/context';
import { loadReviewContext, prewarm } from '../review/prewarm';
import type { EngineEval } from '../../shared/types';

const router = Router();
const PAGE_SIZE = 50;
const MAX_PAGES = 10;

const MAX_ANALYZED_PLIES = MAX_PLIES;

const LIST_COLS = `id, url, end_time, time_class, time_control, color, result, result_detail,
  user_rating, opp_rating, opp_name, eco, opening_name, ply_count, analyzed, accuracy, rated, kind`;

const KINDS: Record<string, string> = {
  rated: "kind = 'rated'", friends: "kind = 'friend'", bots: "kind = 'bot'", other: "COALESCE(kind, 'other') = 'other'",
};

const SORTS: Record<string, string> = {
  recent: 'end_time DESC',
  oldest: 'end_time ASC',
  'acc-low': 'accuracy IS NULL, accuracy ASC, end_time DESC',
  'acc-high': 'accuracy IS NULL, accuracy DESC, end_time DESC',
  'opp-high': 'opp_rating DESC, end_time DESC',
};

function toGame(r: any) {
  const g: any = {
    id: r.id, url: r.url, endTime: r.end_time, timeClass: r.time_class, timeControl: r.time_control,
    color: r.color, result: r.result, resultDetail: r.result_detail,
    userRating: r.user_rating, oppRating: r.opp_rating, oppName: r.opp_name,
    eco: r.eco, openingName: r.opening_name, plyCount: r.ply_count,
    analyzed: r.analyzed, accuracy: r.accuracy,
    rated: r.rated === null ? null : !!r.rated, kind: r.kind,
  };
  if (r.pgn !== undefined) g.pgn = r.pgn;
  return g;
}

function safeJson<T>(s: string | null, fallback: T): T {
  try { return s ? JSON.parse(s) : fallback; } catch { return fallback; }
}

export const REVIEWED_CAP = 20_000;
function reviewedIds(): string[] {
  try {
    const v = JSON.parse(getMeta('reviewed_games') || '[]');
    return Array.isArray(v) ? v.map(String) : [];
  } catch { return []; }
}

router.get('/status', (_req, res) => res.json({ module: 'games', ready: true }));

router.get('/', (req, res) => {
  const q = req.query as Record<string, unknown>;
  const str = (k: string) => (typeof q[k] === 'string' ? (q[k] as string).trim() : '');

  const where: string[] = [];
  const params: any[] = [];
  const add = (cond: string, ...vals: any[]) => { where.push(cond); params.push(...vals); };

  const timeClass = str('timeClass');
  if (timeClass) add('time_class = ?', timeClass);
  const result = str('result');
  if (['win', 'loss', 'draw'].includes(result)) add('result = ?', result);
  const color = str('color');
  if (['white', 'black'].includes(color)) add('color = ?', color);
  const analyzed = str('analyzed');
  if (analyzed === '0' || analyzed === '1') add('analyzed = ?', Number(analyzed));

  const reviewedQ = str('reviewed');
  if (reviewedQ === '0' || reviewedQ === '1') {
    add(`id ${reviewedQ === '0' ? 'NOT IN' : 'IN'} (SELECT value FROM json_each(?))`, JSON.stringify(reviewedIds()));
  }
  const opening = str('opening');
  if (opening) {
    const like = `%${opening.replace(/[!%_]/g, '!$&')}%`;
    add("(opening_name LIKE ? ESCAPE '!' OR eco LIKE ? ESCAPE '!' OR opp_name LIKE ? ESCAPE '!')", like, like, like);
  }

  const kinds = db.prepare(`SELECT COALESCE(SUM(kind = 'rated'), 0) AS rated, COALESCE(SUM(kind = 'friend'), 0) AS friends,
      COALESCE(SUM(kind = 'bot'), 0) AS bots, COALESCE(SUM(COALESCE(kind, 'other') = 'other'), 0) AS other
    FROM games ${where.length ? `WHERE ${where.join(' AND ')}` : ''} -- all kinds: one count per tab`).get(...params) as Record<string, number>;
  let kind = str('kind');
  if (kind === 'auto') kind = kinds.rated ? 'rated' : Object.keys(kinds).reduce((a, b) => (kinds[b] > kinds[a] ? b : a), 'rated');
  if (Object.hasOwn(KINDS, kind)) add(KINDS[kind]);

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const sort = str('sort');
  const order = Object.hasOwn(SORTS, sort) ? SORTS[sort] : SORTS.recent;
  const requested = Math.floor(Number(str('page')));
  const page = requested > 0 && Number.isSafeInteger(requested * PAGE_SIZE) ? requested : 1;
  const pages = Math.min(MAX_PAGES, Math.max(1, Math.floor(Number(str('pages'))) || 1));

  const { total, ...stats } = db.prepare(`SELECT COUNT(*) AS total,
      COALESCE(SUM(result = 'win'), 0)  AS wins,
      COALESCE(SUM(result = 'draw'), 0) AS draws,
      COALESCE(SUM(result = 'loss'), 0) AS losses,
      COALESCE(SUM(analyzed), 0)        AS analyzed,
      AVG(accuracy)                     AS avgAccuracy
    FROM games ${whereSql} -- all kinds: the list he filtered`).get(...params) as any;
  const rows = db.prepare(`SELECT ${LIST_COLS} FROM games ${whereSql} ORDER BY ${order}, id LIMIT ? OFFSET ? -- all kinds: the list he filtered`)
    .all(...params, PAGE_SIZE * pages, (page - 1) * PAGE_SIZE) as any[];

  if (page === 1 && rows.slice(0, 10).some((r) => !r.analyzed)) warmAnalysisEngines();
  const lines = sparklines(rows.filter((r) => r.analyzed).map((r) => ({ id: r.id, color: r.color, rating: r.user_rating })));
  const labels = hisLabels(rows);
  const reviewed = new Set(reviewedIds());
  const games = rows.map((r) => ({ ...toGame(r), analysed: !!r.analyzed, reviewed: reviewed.has(r.id), sparkline: lines.get(r.id) ?? null, labels: labels.get(r.id) ?? null }));

  res.json({ games, total, page, pageSize: PAGE_SIZE, stats, kind: Object.hasOwn(KINDS, kind) ? kind : 'all', kinds });
});

const ROW_LABELS = ['brilliant', 'great', 'miss', 'mistake', 'blunder'];
function hisLabels(games: Array<{ id: string; color: string }>): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  if (!games.length) return out;
  const rows = db.prepare(`SELECT game_id, ply % 2 AS odd, label, COUNT(*) AS n FROM move_labels
    WHERE game_id IN (${games.map(() => '?').join(',')}) AND label IN (${ROW_LABELS.map(() => '?').join(',')})
    GROUP BY game_id, odd, label`).all(...games.map((g) => g.id), ...ROW_LABELS) as Array<{ game_id: string; odd: number; label: string; n: number }>;
  const white = new Map(games.map((g) => [g.id, g.color !== 'black']));
  for (const r of rows) {
    if ((r.odd === 1) !== white.get(r.game_id)) continue;
    const own = out.get(r.game_id) ?? {};
    own[r.label] = r.n;
    out.set(r.game_id, own);
  }
  return out;
}

router.get('/opponents', (req, res) => {
  const kind = req.query.kind === 'bots' ? 'bot' : 'friend';
  const opponents = db.prepare(`SELECT MAX(opp_name) AS name, COUNT(*) AS games,
      SUM(result = 'win') AS wins, SUM(result = 'draw') AS draws, SUM(result = 'loss') AS losses, MAX(end_time) AS last
    FROM games WHERE kind = ? AND opp_name IS NOT NULL AND opp_name != ''
    GROUP BY LOWER(opp_name) ORDER BY games DESC, last DESC -- all kinds: one kind, named`).all(kind);
  res.json({ opponents });
});

export const SPARK_POINTS = 24;

function sparklines(games: Array<{ id: string; color: string; rating: number | null }>): Map<string, number[]> {
  const out = new Map<string, number[]>();
  if (!games.length) return out;
  const rows = db.prepare(`SELECT game_id, ply, cp FROM evals WHERE game_id IN (${games.map(() => '?').join(',')}) ORDER BY game_id, ply`)
    .all(...games.map((g) => g.id)) as Array<{ game_id: string; ply: number; cp: number | null }>;
  const by = new Map<string, Array<{ ply: number; cp: number | null }>>();
  for (const r of rows) { const a = by.get(r.game_id) ?? []; a.push(r); by.set(r.game_id, a); }
  for (const g of games) {
    const series = (by.get(g.id) ?? []).map((r) => hisExpected(r.cp, g.color === 'black' ? 'b' : 'w', g.rating)).filter((x): x is number => x !== null);
    if (series.length < 2) continue;
    const pts: number[] = [];
    for (let i = 0; i < SPARK_POINTS; i++) pts.push(Math.round(series[Math.round((i * (series.length - 1)) / (SPARK_POINTS - 1))] * 100));
    out.set(g.id, pts);
  }
  return out;
}

function accuracyHistory(timeClass: string, exceptId: string): number[] {
  return (db.prepare('SELECT accuracy FROM rated_games WHERE time_class = ? AND analyzed = 1 AND accuracy IS NOT NULL AND id != ?')
    .all(timeClass, exceptId) as Array<{ accuracy: number }>).map((r) => r.accuracy);
}

export function reviewPayload(id: string, stage?: AnalysisStage) {
  const row = db.prepare(`SELECT ${LIST_COLS}, pgn, source, analyze_plan, cc_acc_white, cc_acc_black FROM games WHERE id = ?`).get(id) as any;
  if (!row) return null;
  const quick = stage?.rows;
  const current = !!quick || row.analyze_plan === PLAN_ID;
  const evalRows = quick ?? db.prepare('SELECT ply, cp, eval2, eval2_rough AS eval2Rough, best_move AS bestMove FROM evals WHERE game_id = ? ORDER BY ply').all(id) as any[];
  const evals = evalRows.filter((e) => e.bestMove !== '' || e.ply === 1).map((e) => ({ ply: e.ply, cp: e.cp, bestMove: e.bestMove }));
  const mistakes = quick ? [] : (db.prepare('SELECT * FROM counted_mistakes WHERE game_id = ? ORDER BY ply').all(id) as any[]).map((m) => ({
    id: m.id, gameId: m.game_id, ply: m.ply, fen: m.fen,
    movePlayed: m.move_played, bestMove: m.best_move,
    evalBefore: m.eval_before, evalAfter: m.eval_after, cpLoss: m.cp_loss,
    severity: m.severity, phase: m.phase,
    motifs: safeJson<string[]>(m.motifs, []),
    bestLine: safeJson<string[]>(m.best_line, []),
  }));
  let hist: readonly Move[] | null = null;
  try { hist = parseReviewGame(row.pgn).hist; } catch { hist = null; }
  const ratings = ratingsOf(row);
  const moves: PlyClass[] = !hist?.length ? []
    : quick ? labelGame(movesOf(hist), evalRows as EvalRow[], ratings, stage!.probes).moves
      : row.analyzed ? gameLabels(id, movesOf(hist), ratings) : [];

  const refined = current && moves.length > 0 && moves.length === Math.min(hist!.length, MAX_ANALYZED_PLIES);

  const report = buildGameReport({
    color: row.color === 'black' ? 'black' : 'white',
    timeClass: row.time_class ?? null,
    ratings,
    theirs: { white: row.cc_acc_white, black: row.cc_acc_black },
    analysed: !!quick || !!row.analyzed,
    fensBefore: (hist ?? []).map((h) => h.before),
    played: (hist ?? []).map((h) => h.from + h.to + (h.promotion ?? '')),
    evalRows,
    moves,
    rated: row.rated === null ? undefined : !!row.rated,
    accuracyHistory: !quick && row.time_class ? accuracyHistory(row.time_class, id) : undefined,
  });
  if (quick) {

    for (const player of Object.values(report.players)) {
      player.gameRating = null;
      player.gameRatingNote = null;
    }
  }
  const summary = { user: report.players.user.counts, opp: report.players.opp.counts };

  let review: { clocks: unknown[]; keyMoments: unknown; series: Array<number | null> } = { clocks: [], keyMoments: { moments: [], verified: false }, series: [] };
  const loaded = quick ? { ctx: buildReviewContext(row, quick, []) } : row.analyzed ? loadReviewContext(id) : null;
  if (loaded) {
    review = { clocks: loaded.ctx.clocks, keyMoments: loaded.ctx.keyMoments, series: loaded.ctx.series.map((x) => (x === null ? null : Math.round(x * 1000) / 1000)) };
  } else {
    try {
      const c = buildReviewContext({ id, color: row.color, pgn: row.pgn, time_control: row.time_control }, [], []);
      review = { clocks: c.clocks, keyMoments: { moments: [], verified: false }, series: [] };
    } catch {  }
  }
  const sure = new Set(stage?.sure), open = new Set(quick ? stage!.open : []);
  return {
    ...(quick && { provisional: true, settled: moves.filter((m) => m.cls === 'book' || (sure.has(m.ply) && sure.has(m.ply + 1) && !open.has(m.ply))).map((m) => m.ply) }),

    outdated: !quick && !!row.analyzed && !current,
    game: toGame(row), drills: drillsKind(row.kind), evals, mistakes, moves, summary, report, refined, reviewed: reviewedIds().includes(id), ...review,
  };
}

router.get('/:id', (req, res) => {
  const payload = reviewPayload(req.params.id);
  if (!payload) { res.status(404).json({ error: 'game not found' }); return; }

  if (!payload.game.analyzed || payload.outdated) warmAnalysisEngines();

  else if (!(payload.keyMoments as { verified?: boolean }).verified) prewarm(req.params.id, { urgent: true });
  res.json(payload);
});

router.post('/:id/reviewed', (req, res) => {
  const id = req.params.id;
  if (!db.prepare('SELECT 1 FROM games WHERE id = ?').get(id)) { res.status(404).json({ error: 'game not found' }); return; }
  const ids = reviewedIds().filter((g) => g !== id);
  ids.push(id);
  const capped = ids.slice(-REVIEWED_CAP);
  setMeta('reviewed_games', JSON.stringify(capped));
  res.json({ reviewed: true, count: capped.length });
});

router.post('/:id/refine', async (req, res) => {
  const id = req.params.id;
  const row = gameRow(id);
  if (!row) { res.status(404).json({ error: 'game not found' }); return; }
  if (!row.analyzed) { res.status(409).json({ error: 'not analyzed yet' }); return; }
  try {
    if (row.analyze_plan !== PLAN_ID) await startInteractiveAnalysis(row);
    res.json(reviewPayload(id));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

interface AnalysisGame { id: string; pgn: string; color: 'white' | 'black'; analyzed: number; analyze_plan: string | null }
const gameRow = (id: string) => db.prepare('SELECT id, pgn, color, analyzed, analyze_plan FROM games WHERE id = ?').get(id) as AnalysisGame | undefined;

const inFlight = new Map<string, Promise<unknown>>();

export function startInteractiveAnalysis(row: { id: string; pgn: string; color: 'white' | 'black' }, opts: { watched?: boolean } = {}): Promise<unknown> {
  const id = row.id;
  let job = inFlight.get(id);
  if (job) escalateAnalysis(id, opts);
  else {
    const run = runAnalysis(
      id,
      (ctl) => analyzeGame({ id, pgn: row.pgn, color: row.color }, { priority: 'interactive', onProgress: ctl.onProgress, onStage: ctl.onStage, wanted: ctl.wanted }),
      { urgent: true, ...opts },
    );

    job = run.job.then(() => { if (!run.joined) absorbNewMistakes(); prewarm(id, { urgent: true }); })
      .finally(() => inFlight.delete(id));
    inFlight.set(id, job);
  }
  return job;
}

const stagePayloads = new WeakMap<AnalysisStage, ReturnType<typeof reviewPayload>>();
function stagePayload(id: string, s: AnalysisStage) {
  if (!stagePayloads.has(s)) stagePayloads.set(s, reviewPayload(id, s));
  return stagePayloads.get(s)!;
}

const PREVIEW_EVERY_MS = 700;

const evalEvent = (p: AnalysisProgress) => ({ ply: p.ply, cp: p.cpWhite, cp2: p.cp2White, bestMove: p.best, pass: p.pass });
const progressEvent = (p: AnalysisProgress) => ({ done: p.done, total: p.total, share: Math.round(p.share * 1000) / 1000 });

router.post('/:id/analyze', async (req, res) => {
  const id = req.params.id;
  const row = gameRow(id);
  if (!row) { res.status(404).json({ error: 'game not found' }); return; }
  const stream = wantsSSE(req);
  if (row.analyzed && !stream) { res.status(409).json({ error: 'already analyzed' }); return; }

  if (!stream) {
    try {
      await startInteractiveAnalysis(row);
    } catch (err) {
      res.status(500).json({ error: `analysis failed: ${(err as Error).message}` });
      return;
    }
    res.json(reviewPayload(id));
    return;
  }

  const sse = openSSE(res);
  const total = analysisTotal(row.pgn);
  if (row.analyzed && row.analyze_plan === PLAN_ID) {
    sse.send('progress', { done: total, total, share: 1 });
    sse.send('done', reviewPayload(id));
    sse.end();
    return;
  }

  const again = !!row.analyzed;
  const job = startInteractiveAnalysis(row, { watched: true });
  let previewed = 0;
  const preview = (s: AnalysisStage) => {
    const now = performance.now();
    if (again || sse.closed || (s.pass === 'settle' && now - previewed < PREVIEW_EVERY_MS)) return;
    previewed = now;
    const payload = stagePayload(id, s);
    if (payload) sse.send('preview', payload);
  };

  const tell = (p: AnalysisProgress) => {
    if (!again) sse.send('eval', evalEvent(p));
    sse.send('progress', progressEvent(p));
  };
  const watch = watchAnalysis(id, tell, preview);
  sse.onClientClose(() => watch?.stop());
  const seen = watch?.seen ?? [];
  if (!again) for (const p of seen) sse.send('eval', evalEvent(p));
  sse.send('progress', seen.length ? progressEvent(seen[seen.length - 1]) : { done: 0, total, share: 0 });
  if (watch?.stage) preview(watch.stage);
  try {
    await job;
    sse.send('done', reviewPayload(id));
  } catch (err) {
    sse.send('error', { message: `analysis failed: ${(err as Error).message}` });
  } finally {
    watch?.stop();
    sse.end();
  }
});

const explainInFlight = new Map<string, Promise<ExplainResult>>();

router.post('/:id/explain', async (req, res) => {
  const id = req.params.id;
  const ply = Number((req.body ?? {}).ply);
  if (!Number.isInteger(ply) || ply < 1) { res.status(400).json({ error: 'need integer ply >= 1' }); return; }
  const model = explainId(loadWalls(db));
  const cached = db.prepare('SELECT text, model, created FROM explanations WHERE game_id = ? AND ply = ? AND model = ?')
    .get(id, ply, model) as any;
  if (cached) { res.json({ text: cached.text, model: cached.model, cached: true }); return; }
  const row = db.prepare('SELECT analyzed FROM games WHERE id = ?').get(id) as any;
  if (!row) { res.status(404).json({ error: 'game not found' }); return; }
  if (!row.analyzed) { res.status(409).json({ error: 'move not analyzed yet, analyze the game first' }); return; }

  const key = `${id}:${ply}`;
  try {
    let job = explainInFlight.get(key);
    if (!job) {
      job = explainMove(id, ply).finally(() => explainInFlight.delete(key));
      explainInFlight.set(key, job);
    }
    const result = await job;
    if (result.cacheable !== false) {
      db.prepare('INSERT OR REPLACE INTO explanations (game_id, ply, model, text, created) VALUES (?, ?, ?, ?, ?)')
        .run(id, ply, result.model, result.text, Date.now());
    }
    res.json({ text: result.text, model: result.model, cached: false });
  } catch (err) {
    if (err instanceof BackendUnavailableError) {
      res.status(503).json({ error: 'backend_unavailable', message: err.userMessage });
      return;
    }
    res.status(500).json({ error: (err as Error).message });
  }
});

function stmCp(ev: EngineEval): number {
  if (ev.mate !== null) return ev.mate > 0 ? 10000 - Math.abs(ev.mate) : -10000 + Math.abs(ev.mate);
  return ev.cp ?? 0;
}

function verdictOf(bestCp: number, playedCp: number, rating: number | null): 'best' | 'good' | 'inaccuracy' | 'mistake' | 'blunder' {
  const loss = pointsLost(bestCp, playedCp, rating);
  const l = ladder(loss, loss <= MODEL.lines.same);
  return l === 'excellent' ? 'good' : l;
}

router.post('/check-move', async (req, res) => {
  const { fen, uci, rating } = (req.body ?? {}) as { fen?: string; uci?: string; rating?: number };
  if (typeof fen !== 'string' || typeof uci !== 'string' || !fen || !uci) {
    res.status(400).json({ error: 'need { fen, uci }' });
    return;
  }
  let chess: Chess;
  try { chess = new Chess(fen); } catch { res.status(400).json({ error: 'invalid fen' }); return; }
  const legal = chess.moves({ verbose: true }).find((m) => m.from + m.to + (m.promotion ?? '') === uci);
  if (!legal) { res.status(400).json({ error: `illegal move: ${uci}` }); return; }

  try {
    const out = await sharedPool().with(async (engine) => {
      const [best] = await engine.evaluate(fen, { depth: 14 });
      const bestCp = stmCp(best);
      const bestMove = best.bestMove;
      let playedCp: number;
      if (uci === bestMove) {
        playedCp = bestCp;
      } else {
        chess.move({ from: legal.from, to: legal.to, promotion: legal.promotion });
        if (chess.isCheckmate()) playedCp = 10000;
        else if (chess.isDraw()) playedCp = 0;
        else {
          const [after] = await engine.evaluate(chess.fen(), { depth: 14 });
          playedCp = -stmCp(after);
        }
      }
      const verdict = uci === bestMove ? 'best' : verdictOf(bestCp, playedCp, typeof rating === 'number' ? rating : null);
      return { playedCp, bestCp, bestMove, verdict };
    });
    res.json(out);
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
