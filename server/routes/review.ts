import { Router, type Request, type Response } from 'express';
import { db, DATA_DIR } from '../db/index';
import { getConfig } from '../config';
import { listenPort } from '../net/listen';
import { ask, AskError, type AskRequest, type PipelineEvent } from '../review/pipeline';
import { coachChain, reviewStatus, usedToday, MODEL_BACKENDS } from '../review/status';
import { loadWalls } from '../review/walls';
import { defaultDeps, loadReviewContext, storedTagsFor, prewarm, gameKeyMoments, verifyWaitReason } from '../review/prewarm';
import { engineCard } from '../review/deterministic';
import { ToolSession, bridgeCall } from '../review/tools/index';
import { createCliRunner } from '../review/runners/cli';
import { createCodexRunner } from '../review/runners/codex';
import { createApiRunner } from '../review/runners/api';
import { createOllamaRunner } from '../review/runners/ollama';
import { createKeyRunner } from '../review/runners/key';
import { createFakeRunner } from '../review/runners/fake';
import type { ReviewConfig } from '../config';
import type { FallbackLink, AskOptions } from '../review/pipeline';
import type { BackendName, ReviewAnswer, Runner } from '../review/types';

const router = Router();
export const HEARTBEAT_MS = Math.max(50, Number(process.env.CHESSLAB_REVIEW_HEARTBEAT_MS) || 15_000);

let cli: Runner | null = null;
let api: Runner | null = null;
let codex: Runner | null = null;
let ollama: Runner | null = null;
let key: Runner | null = null;

export function runnerFor(backend: BackendName): Runner | null {
  switch (backend) {
    case 'cli': return (cli ??= createCliRunner({ port: () => listenPort(), dataDir: DATA_DIR }));
    case 'api': return (api ??= createApiRunner());
    case 'codex': return (codex ??= createCodexRunner({ port: () => listenPort(), dataDir: DATA_DIR }));
    case 'key': return (key ??= createKeyRunner());
    case 'ollama': return (ollama ??= createOllamaRunner());
    case 'fake': return createFakeRunner();
    default: return null;
  }
}

function openStream(res: Response) {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  res.write(': open\n\n');
  const beat = setInterval(() => { if (!res.writableEnded) res.write(': heartbeat\n\n'); }, HEARTBEAT_MS);
  beat.unref?.();
  return {
    send(event: string, data: unknown) { if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); },
    end() { clearInterval(beat); if (!res.writableEnded) res.end(); },
  };
}

const wantsStream = (req: Request) => /text\/event-stream/.test(String(req.headers.accept ?? '')) || req.query.stream === '1';

function historyOf(body: unknown): AskRequest['history'] {
  const h = (body as { history?: unknown })?.history;
  if (!Array.isArray(h)) return [];
  return h.filter((x) => x && typeof x.question === 'string' && typeof x.answer === 'string')
    .slice(-4).map((x) => ({ question: String(x.question).slice(0, 1000), answer: String(x.answer).slice(0, 2000) }));
}

export type AskPlan = Pick<AskOptions, 'runner' | 'backend' | 'label' | 'fallbacks' | 'skipped' | 'unavailableReason'>;

export function planAsk(cfg: ReviewConfig = getConfig().review, now: number = Date.now()): AskPlan {
  const chain = coachChain(cfg, process.env, loadWalls(db, now), now);
  const links: FallbackLink[] = [];
  for (const l of chain.links) {
    const r = runnerFor(l.backend);
    if (r) links.push({ backend: l.backend, runner: r, label: l.label });
  }
  const skipped = chain.skipped;
  if (!links.length) return { runner: null, backend: 'card', skipped, unavailableReason: chain.reason || 'No Coach backend is available.' };
  if (MODEL_BACKENDS.includes(links[0].backend) && usedToday(db) >= cfg.dailyCap) {
    return { runner: null, backend: 'card', unavailableReason: `The daily Coach limit (${cfg.dailyCap} answers) is reached; it resets at midnight. Change it in Settings.` };
  }
  const [first, ...rest] = links;
  return { runner: first.runner, backend: first.backend, label: first.label, fallbacks: rest, skipped, unavailableReason: null };
}

export async function handleAsk(req: Request, res: Response, build: () => AskRequest, shape: (a: ReviewAnswer) => unknown = (a) => a): Promise<void> {
  let q: AskRequest;
  try { q = build(); } catch (err) { res.status(400).json({ error: (err as Error).message }); return; }
  if (!String(q.question ?? '').trim()) { res.status(400).json({ error: 'Ask a question.' }); return; }
  const cfg = getConfig().review;
  const plan = planAsk(cfg);
  const ac = new AbortController();
  res.on('close', () => { if (!res.writableFinished) ac.abort(); });
  const stream = wantsStream(req) ? openStream(res) : null;
  const onEvent = (e: PipelineEvent) => {
    if (!stream) return;
    if (e.type === 'answer') stream.send('answer', e.answer);
    else if (e.type === 'engine_card') stream.send('engine_card', e.card);
    else if (e.type === 'error') stream.send('error', e.error);
    else stream.send(e.type, { ...e, type: undefined });
  };
  try {
    const answer = await ask(q, { ...plan, deps: defaultDeps(), db, effort: cfg.effort, signal: ac.signal, onEvent });
    if (!stream) res.json(shape(answer));
  } catch (err) {
    const status = err instanceof AskError ? err.status : 500;
    const message = (err as Error).message;
    if (stream) stream.send('error', { kind: status === 500 ? 'error' : 'bad_request', message });
    else if (!res.headersSent) res.status(status).json({ error: message });
  } finally {
    stream?.end();
  }
}

router.get('/status', async (req, res) => {
  try {
    res.json(await reviewStatus({ db, dataDir: DATA_DIR, probe: req.query.probe === '1' }));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
router.post('/tool/:name', async (req, res) => {
  if (!LOOPBACK.has(String(req.socket.remoteAddress ?? ''))) { res.status(403).json({ ok: false, error: 'loopback only' }); return; }
  const token = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!token) { res.status(401).json({ ok: false, error: 'no token' }); return; }
  try {
    const out = await bridgeCall(token, req.params.name, (req.body ?? {}).input ?? {});
    res.status(out.status).json(out.body);
  } catch (err) {
    res.status(500).json({ ok: false, error: (err as Error).message });
  }
});

router.get('/threats', async (req, res) => {
  const fen = String(req.query.fen ?? '');
  if (!fen) { res.status(400).json({ error: 'need ?fen=' }); return; }
  const s = new ToolSession({ ctx: null, deps: defaultDeps(), allow: ['threats'] });
  const out = await s.call('threats', { fen });
  if (!out.result.ok) { res.status(400).json({ error: out.result.error }); return; }
  res.json({ ...out.result.output, lines: out.result.lines });
});

router.post('/position/ask', (req, res) => handleAsk(req, res, () => ({
  kind: 'position', fen: String(req.body?.fen ?? ''), line: Array.isArray(req.body?.line) ? req.body.line.map(String) : [],
  question: String(req.body?.question ?? ''), history: historyOf(req.body),
})));

router.post('/stats/ask', (req, res) => handleAsk(req, res, () => ({
  kind: 'stats', question: String(req.body?.question ?? ''), history: historyOf(req.body),
})));

router.post('/:gameId/ask', (req, res) => handleAsk(req, res, () => {
  const ply = req.body?.ply === undefined || req.body?.ply === null ? null : Number(req.body.ply);
  if (ply !== null && !Number.isInteger(ply)) throw new Error('ply must be a whole number');
  const line = Array.isArray(req.body?.line) ? req.body.line.map(String) : [];
  return { kind: 'game', gameId: req.params.gameId, ply, ...(line.length ? { line } : {}), question: String(req.body?.question ?? ''), history: historyOf(req.body) };
}));

router.get('/:gameId/history', (req, res) => {
  const rows = db.prepare('SELECT id, ply, question, answer_json, backend, model, latency_ms, created_ts FROM review_turns WHERE game_id = ? ORDER BY created_ts DESC LIMIT 50')
    .all(req.params.gameId) as Array<{ id: number; ply: number | null; question: string; answer_json: string | null; backend: string; model: string | null; latency_ms: number; created_ts: number }>;
  res.json({
    turns: rows.map((r) => {
      let answer: unknown = null;
      try { answer = r.answer_json ? JSON.parse(r.answer_json) : null; } catch {  }
      return { id: r.id, ply: r.ply, question: r.question, answer, backend: r.backend, model: r.model, latencyMs: r.latency_ms, createdTs: r.created_ts };
    }),
  });
});

router.get('/:gameId/card', async (req, res) => {
  const ply = Number(req.query.ply);
  if (!Number.isInteger(ply) || ply < 1) { res.status(400).json({ error: 'need ?ply=' }); return; }
  const l = loadReviewContext(req.params.gameId, ply);
  if (!l) { res.status(404).json({ error: 'game not found' }); return; }
  if (ply > l.ctx.plies.length) { res.status(400).json({ error: `ply must be 1 to ${l.ctx.plies.length}` }); return; }
  try {
    const card = await engineCard(l.ctx, ply, defaultDeps({ storedTags: storedTagsFor(l.rows) }));
    if (!card) { res.status(409).json({ error: 'no card for that move' }); return; }
    res.json(card);
  } catch (err) {
    res.status(503).json({ error: `the engine is not available: ${(err as Error).message}` });
  }
});

router.get('/:gameId/moments', (req, res) => {
  const km = gameKeyMoments(req.params.gameId);
  if (!km) { res.status(404).json({ error: 'game not found' }); return; }
  if (km.verified) { res.json(km); return; }
  prewarm(req.params.gameId, { urgent: true });
  res.json({ ...km, waiting: verifyWaitReason(req.params.gameId) });
});

export default router;
