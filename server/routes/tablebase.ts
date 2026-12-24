import { Router } from 'express';
import { Chess, type Move } from 'chess.js';
import { db } from '../db/index';
import { addCard } from '../model/index';
import { classicItem, convertItem, ownPosition, type Named } from '../model/itemEstimates';
import { getRating, itemRating, movedOf, nearest, rateItem, seenItem } from '../model/ratings';
import { sharedPool } from '../engine/pool';
import { markNetOk, markNetFail, isOffline } from '../net/reachability';
import { CLIENT_NAME as UA } from '../net/client';
import { probeLocal, localStatus, warmLocal } from '../tablebase/local';
import { classicOrder, classicPicker, classicPosition, classics, classicSetup } from '../tablebase/classics';
import { convertTargets } from '../model/session/context';
import type { Category, TbMove, TbResult } from '../tablebase/types';
import type { EngineEval } from '../../shared/types';

const router = Router();

db.exec('CREATE TABLE IF NOT EXISTS tb_cache (fen TEXT PRIMARY KEY, json TEXT, ts INTEGER)');

try { db.exec("ALTER TABLE tb_cache ADD COLUMN src TEXT DEFAULT 'lichess'"); }
catch (e) { if (!/duplicate column name/i.test((e as Error).message)) throw e; }

db.exec(`CREATE TABLE IF NOT EXISTS tb_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts INTEGER NOT NULL,
  fen TEXT NOT NULL,
  goal TEXT,
  source TEXT,        -- what graded it: 'tablebase' | 'engine' | null (nothing could)
  uci TEXT NOT NULL,
  quality TEXT,       -- best | good | blunder | unknown
  verified INTEGER,   -- 1 only when a tablebase answered
  result TEXT         -- won | drawn | lost, once the drill ended on this ply
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_tb_attempts_ts ON tb_attempts(ts)');

const BASE = 'https://tablebase.lichess.ovh/standard';
const HOST = 'tablebase.lichess.ovh';

const BREAKER_SHORT = 5_000;
const BREAKER_LONG = 60_000;
const NEG_TTL = 60_000;
let breakerUntil = 0;
let netFails = 0;
const neg = new Map<string, number>();

function breakerOpen(): boolean {
  const now = Date.now();
  if (now < breakerUntil) return true;

  return isOffline() && now - lastAt < BREAKER_LONG;
}
function noteNetOk() { netFails = 0; breakerUntil = 0; markNetOk(HOST); }
function noteNetFail(e: unknown) {
  markNetFail(e, HOST);
  netFails++;
  breakerUntil = Date.now() + (netFails >= 2 ? BREAKER_LONG : BREAKER_SHORT);
}
function negHit(fen: string): boolean {
  const until = neg.get(fen);
  if (until === undefined) return false;
  if (Date.now() < until) return true;
  neg.delete(fen);
  return false;
}
function negSet(fen: string) {
  neg.set(fen, Date.now() + NEG_TTL);
  if (neg.size > 512) for (const [k, v] of neg) { if (Date.now() >= v) neg.delete(k); }
}

let chain: Promise<unknown> = Promise.resolve();
let lastAt = 0;
const MIN_GAP = 250;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function politeFetch(url: string): Promise<Response> {

  const signal = AbortSignal.timeout(8000);
  const run = async () => {
    const wait = Math.max(0, lastAt + MIN_GAP - Date.now());
    if (wait) await sleep(wait);
    lastAt = Date.now();
    return fetch(url, { headers: { 'User-Agent': UA }, signal });
  };
  const p = chain.then(run, run);
  chain = p.then(() => {}, () => {});
  return p as Promise<Response>;
}

function cacheGet(fen: string): TbResult | null {
  const row = db.prepare('SELECT json FROM tb_cache WHERE fen = ?').get(fen) as { json: string } | undefined;
  return row ? (JSON.parse(row.json) as TbResult) : null;
}
function cacheSet(fen: string, obj: TbResult, src: 'lichess' | 'local') {
  db.prepare('INSERT OR REPLACE INTO tb_cache (fen, json, ts, src) VALUES (?, ?, ?, ?)').run(fen, JSON.stringify(obj), Date.now(), src);
}

class TablebaseError extends Error {
  constructor(msg: string, readonly status = 502) { super(msg); }
}

async function probe(fen: string): Promise<TbResult> {
  const cached = cacheGet(fen);
  if (cached) return cached;

  if (pieceCount(fen) > 7) throw new TablebaseError('position not in tablebase (more than 7 pieces)', 422);

  const local = await probeLocal(fen);
  if (local && Array.isArray(local.moves)) { cacheSet(fen, local, 'local'); return local; }

  if (negHit(fen) || breakerOpen()) throw new TablebaseError('tablebase offline', 503);

  const url = `${BASE}?fen=${encodeURIComponent(fen)}`;
  let res: Response;
  try {
    res = await politeFetch(url);
    if (res.status === 429) { await sleep(1500); res = await politeFetch(url); }
    noteNetOk();
  } catch (e) {
    noteNetFail(e);
    negSet(fen);
    throw new TablebaseError('tablebase offline', 503);
  }
  if (res.status === 404) throw new TablebaseError('position not in tablebase (more than 7 pieces)', 422);
  if (!res.ok) throw new TablebaseError(`tablebase responded ${res.status}`, 502);
  const j = (await res.json()) as TbResult;
  if (!Array.isArray(j.moves)) throw new TablebaseError('malformed tablebase response', 502);
  cacheSet(fen, j, 'lichess');
  return j;
}

async function probeOrCached(fen: string): Promise<TbResult> {
  try { return await probe(fen); }
  catch (e) {
    const cached = cacheGet(fen);
    if (cached) return cached;
    throw e;
  }
}

function bucket(cat: Category): 'winning' | 'drawn' | 'losing' {
  switch (cat) {
    case 'win': case 'cursed-win': case 'maybe-win': return 'winning';
    case 'loss': case 'maybe-loss': return 'losing';
    default: return 'drawn';
  }
}
function practiceBucket(cat: Category) {
  return cat === 'cursed-win' ? 'drawn' : bucket(cat);
}
const BUCKET_RANK = { winning: 2, drawn: 1, losing: 0 } as const;

function goalFromCategory(cat: Category): 'win' | 'draw' | 'loss' {
  const b = bucket(cat);
  return b === 'winning' ? 'win' : b === 'losing' ? 'loss' : 'draw';
}

function pieceCount(fen: string): number { return (fen.split(' ')[0].match(/[a-zA-Z]/g) || []).length; }
function sideToMove(fen: string): 'white' | 'black' { return fen.split(' ')[1] === 'b' ? 'black' : 'white'; }

function flipCategory(cat: Category): Category {
  switch (cat) {
    case 'win': return 'loss';
    case 'loss': return 'win';
    case 'cursed-win': return 'blessed-loss';
    case 'blessed-loss': return 'cursed-win';
    case 'maybe-win': return 'maybe-loss';
    case 'maybe-loss': return 'maybe-win';
    default: return cat;
  }
}

function moverBucketOf(mv: TbMove): 'winning' | 'drawn' | 'losing' {
  return bucket(flipCategory(mv.category));
}

function view(fen: string, r: TbResult) {
  return {
    fen,
    category: r.category,
    bucket: bucket(r.category),
    goal: goalFromCategory(r.category),
    dtz: r.dtz,
    dtm: r.dtm,
    checkmate: r.checkmate,
    stalemate: r.stalemate,
    moves: (r.moves || []).slice(0, 6).map((m) => ({ uci: m.uci, san: m.san, category: m.category, dtz: m.dtz, dtm: m.dtm })),
  };
}

function nonKingCounts(fen: string) {
  const board = fen.split(' ')[0];
  const w = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  const bl = { p: 0, n: 0, b: 0, r: 0, q: 0 };
  for (const ch of board) {
    const low = ch.toLowerCase();
    if (low in w) (ch === low ? bl : w)[low as keyof typeof w]++;
  }
  return { w, bl };
}
function hasMajor(c: { r: number; q: number }) { return c.r > 0 || c.q > 0; }
function pawnsOnBoard(fen: string) { const b = fen.split(' ')[0]; return b.includes('P') || b.includes('p'); }

const total = (c: { p: number; n: number; b: number; r: number; q: number }) => c.p + c.n + c.b + c.r + c.q;

function deadDrawn(fen: string): boolean {
  if (pawnsOnBoard(fen)) return false;
  const { w, bl } = nonKingCounts(fen);
  if (total(w) > 1 || total(bl) > 1) return false;
  if (total(w) === 1 && total(bl) === 1) {
    return w.q === bl.q && w.r === bl.r && w.b === bl.b && w.n === bl.n;
  }
  const lone = total(w) === 1 ? w : bl;
  return lone.n + lone.b === total(lone);
}

function outcome(chess: Chess, userSide: 'w' | 'b', goal: 'win' | 'draw' | 'loss', category: Category | null):
  'won' | 'drawn' | 'lost' | null {
  if (chess.isCheckmate()) return chess.turn() === userSide ? 'lost' : 'won';
  if (chess.isStalemate() || chess.isInsufficientMaterial() || chess.isDraw()) return 'drawn';
  const fen = chess.fen();
  const { w, bl } = nonKingCounts(fen);
  const mine = userSide === 'w' ? w : bl;
  const theirs = userSide === 'w' ? bl : w;

  if (goal === 'win' && total(theirs) === 0 && hasMajor(mine)) return 'won';

  if (goal === 'draw' && !pawnsOnBoard(fen) && category !== null && bucket(category) === 'drawn') return 'drawn';

  if (goal === 'draw' && category === null && deadDrawn(fen)) return 'drawn';
  return null;
}

function applyUci(chess: Chess, uci: string): boolean {
  try {
    const from = uci.slice(0, 2), to = uci.slice(2, 4), promotion = uci.length > 4 ? uci[4] : undefined;
    return !!chess.move({ from, to, promotion });
  } catch { return false; }
}

async function opponentReply(fen: string, pressDraw = false): Promise<{ uci: string; san: string; source: 'tablebase' | 'engine'; category?: Category; dtz?: number | null }> {
  try {
    const r = await probeOrCached(fen);
    let best = r.moves?.[0];

    if (pressDraw && best?.category === 'draw') {
      best = r.moves.find((m) => m.category === 'draw' && /^[a-h]/.test(m.san)) ?? best;
    }
    if (best) return { uci: best.uci, san: best.san, source: 'tablebase', category: best.category, dtz: best.dtz };
  } catch {  }
  const uci = await sharedPool().with(async (e) => (await e.evaluate(fen, { movetime: 400 }))[0]?.bestMove);
  const chess = new Chess(fen);
  const from = uci.slice(0, 2), to = uci.slice(2, 4), promotion = uci.length > 4 ? uci[4] : undefined;
  const san = chess.move({ from, to, promotion })?.san ?? uci;
  return { uci, san, source: 'engine' };
}

const GRADE_DEPTH = Math.max(8, Number(process.env.ENDGAME_GRADE_DEPTH) || 20);
const GRADE_MS = Math.max(200, Number(process.env.ENDGAME_GRADE_MS) || 1200);

const WIN_CP = 250;

function cpOf(ev: EngineEval | undefined): number {
  if (!ev) return 0;
  if (ev.mate !== null && ev.mate !== undefined) return ev.mate > 0 ? 30000 - Math.abs(ev.mate) : -30000 + Math.abs(ev.mate);
  return ev.cp ?? 0;
}
function cpBucket(cp: number): 'winning' | 'drawn' | 'losing' {
  return cp >= WIN_CP ? 'winning' : cp <= -WIN_CP ? 'losing' : 'drawn';
}

async function gradeWithEngine(fen: string, uci: string, afterFen: string):
  Promise<{ quality: 'best' | 'good' | 'blunder'; note: string; bestMove: { uci: string; san: string } | null; cpAfter: number; depth: number }> {
  const { before, after } = await sharedPool().with(async (e) => ({
    before: await e.evaluate(fen, { depth: GRADE_DEPTH, movetime: GRADE_MS }),
    after: await e.evaluate(afterFen, { depth: GRADE_DEPTH, movetime: GRADE_MS }),
  }));
  const cpBefore = cpOf(before[0]);
  const cpAfter = -cpOf(after[0]);
  const bb = cpBucket(cpBefore), ba = cpBucket(cpAfter);
  const engineBest = before[0]?.bestMove;
  let bestMove: { uci: string; san: string } | null = null;
  if (engineBest) {
    const scratch = new Chess(fen);
    bestMove = { uci: engineBest, san: applyUci(scratch, engineBest) ? scratch.history().slice(-1)[0] : engineBest };
  }
  const d = before[0]?.depth ?? GRADE_DEPTH;
  if (BUCKET_RANK[ba] < BUCKET_RANK[bb]) {
    return { quality: 'blunder', note: `This lets the ${bb === 'winning' ? 'win' : 'draw'} slip, says Stockfish.`, bestMove, cpAfter, depth: d };
  }
  if (engineBest === uci) return { quality: 'best', note: 'Stockfish plays this too.', bestMove, cpAfter, depth: d };
  return { quality: 'good', note: 'It keeps the result, says Stockfish.', bestMove, cpAfter, depth: d };
}

const CONVERT_ADJUDICATE_CP = Math.max(WIN_CP, Number(process.env.CONVERT_ADJUDICATE_CP) || 1000);

const PRACTICE_MOVES = 3;

type PlayoutMode = 'endgame' | 'convert' | 'practice';
function playoutMode(raw: unknown): PlayoutMode {
  return raw === 'convert' || raw === 'practice' ? raw : 'endgame';
}

interface ResolvedRef {
  gameId: string;

  ply: number;

  startPly: number;
  fen: string;
  side: 'white' | 'black';
  pieceCount: number;
  gameUrl: string | null;
  oppName: string | null;

  ts: number | null;

  movePlayed: string | null;
  severity: string | null;

  evalBefore: number | null;
}

function parseRef(raw: unknown): { gameId: string; ply: number } | null {
  if (typeof raw !== 'string') return null;
  const at = raw.lastIndexOf(':');
  if (at <= 0) return null;
  const gameId = raw.slice(0, at).trim();
  const ply = Number(raw.slice(at + 1));
  if (!gameId || !Number.isInteger(ply) || ply < 1) return null;
  return { gameId, ply };
}

const REF_CACHE_CAP = 256;
const refCache = new Map<string, ResolvedRef>();

function resolveRef(ref: string): ResolvedRef | null {
  const hit = refCache.get(ref);
  if (hit) { refCache.delete(ref); refCache.set(ref, hit); return hit; }
  const parsed = parseRef(ref);
  const value = parsed ? resolveUncached(parsed.gameId, parsed.ply) : null;

  if (!value) return null;
  refCache.set(ref, value);
  if (refCache.size > REF_CACHE_CAP) {
    const oldest = refCache.keys().next().value;
    if (oldest !== undefined) refCache.delete(oldest);
  }
  return value;
}

function resolveUncached(gameId: string, ply: number): ResolvedRef | null {
  const game = db.prepare('SELECT id, color, pgn, url, opp_name, end_time FROM games WHERE id = ?').get(gameId) as
    { id: string; color: string | null; pgn: string | null; url: string | null; opp_name: string | null; end_time: number | null } | undefined;
  if (!game || !game.pgn) return null;
  const side: 'white' | 'black' = game.color === 'black' ? 'black' : 'white';
  const mistake = db.prepare("SELECT fen, move_played, NULLIF(severity, 'none') severity, eval_before FROM mistakes WHERE game_id = ? AND ply = ?").get(gameId, ply) as
    { fen: string | null; move_played: string | null; severity: string | null; eval_before: number | null } | undefined;

  let fen: string;
  let startPly = ply;

  if (mistake?.fen && sideToMove(mistake.fen) === side) {
    fen = mistake.fen;
  } else {
    let hist: Array<{ before: string; after: string }>;
    try { const c = new Chess(); c.loadPgn(game.pgn); hist = c.history({ verbose: true }); }
    catch { return null; }
    if (ply > hist.length) return null;
    fen = hist[ply - 1].before;
    if (sideToMove(fen) !== side) { fen = hist[ply - 1].after; startPly = ply + 1; }

    try { if (new Chess(fen).isGameOver()) return null; } catch { return null; }
  }

  let evalBefore: number | null = mistake?.eval_before ?? null;
  if (evalBefore == null) {
    const row = db.prepare('SELECT cp FROM evals WHERE game_id = ? AND ply = ?').get(gameId, startPly) as { cp: number | null } | undefined;

    if (row?.cp != null) evalBefore = side === 'white' ? row.cp : -row.cp;
  }

  return {
    gameId, ply, startPly, fen, side,
    pieceCount: pieceCount(fen),
    gameUrl: game.url,
    oppName: game.opp_name,
    ts: game.end_time,
    movePlayed: mistake?.move_played ?? null,
    severity: mistake?.severity ?? null,
    evalBefore,
  };
}

function fmtPawns(cp: number): string {
  const p = cp / 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(1)}`;
}
function moveNumberOf(fen: string): number { return parseInt(fen.split(' ')[5] || '1', 10) || 1; }

function recordAttempt(fen: string, goal: string, uci: string): number | bigint {
  return db.prepare('INSERT INTO tb_attempts (ts, fen, goal, source, uci, quality, verified, result) VALUES (?, ?, ?, NULL, ?, ?, 0, NULL)')
    .run(Date.now(), fen, goal, uci, 'unknown').lastInsertRowid;
}
function finishAttempt(id: number | bigint, source: string | null, quality: string, verified: boolean, result: string | null) {
  db.prepare('UPDATE tb_attempts SET source = ?, quality = ?, verified = ?, result = ? WHERE id = ?')
    .run(source, quality, verified ? 1 : 0, result, id);
}

function inferGoal(evalBefore: number): 'win' | 'draw' | 'loss' {
  if (evalBefore > 120) return 'win';
  if (evalBefore > -120) return 'draw';
  return 'loss';
}
const SEV_RANK: Record<string, number> = { blunder: 0, mistake: 1, inaccuracy: 2 };

export function myEndgames(limit = 100) {
  const rows = db.prepare(`
    SELECT m.fen, m.move_played, m.best_move, m.motifs, m.severity, m.eval_before, m.eval_after,
           m.game_id, m.ply, g.url, g.end_time, g.opp_name
    FROM rated_mistakes m JOIN games g ON g.id = m.game_id
    WHERE g.time_class IS NOT 'bullet' AND m.phase = 'endgame'`).all() as any[];
  const seen = new Set<string>();
  const out = [];
  for (const r of rows) {
    if (pieceCount(r.fen) > 7) continue;
    const goal = inferGoal(r.eval_before);
    if (goal === 'loss') continue;
    if (seen.has(r.fen)) continue;
    seen.add(r.fen);
    let motifs: string[] = [];
    try { motifs = JSON.parse(r.motifs || '[]'); } catch {  }
    out.push({
      id: `${r.game_id}:${r.ply}`,
      fen: r.fen,
      side: sideToMove(r.fen),
      goal,
      severity: r.severity as string,
      motifs,
      isRook: motifs.includes('rookEndgame'),
      pieceCount: pieceCount(r.fen),
      movePlayed: r.move_played,
      gameUrl: r.url as string | null,
      oppName: r.opp_name as string | null,
      ts: r.end_time as number,
    });
  }

  out.sort((a, b) =>
    (Number(b.isRook) - Number(a.isRook)) ||
    ((SEV_RANK[a.severity] ?? 3) - (SEV_RANK[b.severity] ?? 3)) ||
    ((b.ts || 0) - (a.ts || 0)));
  return out.slice(0, limit);
}

router.get('/status', (_req, res) => {
  const cached = (db.prepare('SELECT COUNT(*) c FROM tb_cache').get() as any).c;
  const bySrc = db.prepare("SELECT COALESCE(src,'lichess') s, COUNT(*) c FROM tb_cache GROUP BY 1").all() as { s: string; c: number }[];
  const attempts = (db.prepare('SELECT COUNT(*) c FROM tb_attempts').get() as any).c;
  warmLocal();
  const local = localStatus();
  res.json({
    module: 'tablebase', ready: true, cached, curated: classics.length, attempts,
    cacheBySource: Object.fromEntries(bySrc.map((r) => [r.s, r.c])),
    local,
    offlineCapable: local.ready,
    maxOfflineMen: local.ready ? local.maxMen : 0,
    breakerOpen: breakerOpen(),
  });
});

router.get('/probe', async (req, res) => {
  const fen = String(req.query.fen || '').trim();
  if (!fen) return res.status(400).json({ error: 'fen query param required' });
  if (pieceCount(fen) > 7) return res.status(422).json({ error: 'tablebase only covers positions with 7 or fewer pieces' });
  try { res.json(view(fen, await probeOrCached(fen))); }
  catch (e) { const err = e as TablebaseError; res.status(err.status || 502).json({ error: err.message }); }
});

router.post('/best', async (req, res) => {
  const fen = String(req.body?.fen || '').trim();
  if (!fen) return res.status(400).json({ error: 'fen required' });
  const setup = classicSetup(fen, req.body?.classicRef);
  if (setup) {
    const bestMove = setup.moves[0];
    const board = new Chess(fen);
    applyUci(board, bestMove);
    return res.json({ fen, bestMove, san: board.history()[0] });
  }
  if (pieceCount(fen) > 7) {

    try { new Chess(fen); } catch { return res.status(400).json({ error: 'illegal fen' }); }
    try {
      const best = await sharedPool().with(async (e) => (await e.evaluate(fen, { depth: GRADE_DEPTH, movetime: GRADE_MS }))[0]?.bestMove);
      if (!best) return res.status(422).json({ error: 'no move in this position' });
      const scratch = new Chess(fen);
      const san = applyUci(scratch, best) ? scratch.history().slice(-1)[0] : best;
      return res.json({ fen, bestMove: best, san, category: 'unknown', moves: [], gradedBy: 'engine' });
    } catch (e) { return res.status(503).json({ error: `no tablebase past 7 men and Stockfish is unavailable (${(e as Error).message})` }); }
  }
  try {
    const r = await probeOrCached(fen);
    const best = r.moves?.[0];
    res.json({
      fen,
      bestMove: best?.uci ?? null,
      san: best?.san ?? null,
      category: r.category,
      moves: (r.moves || []).slice(0, 6).map((m) => ({ uci: m.uci, san: m.san, category: m.category, dtz: m.dtz })),
    });
  } catch (e) { const err = e as TablebaseError; res.status(err.status || 502).json({ error: err.message }); }
});

router.get('/drills', (_req, res) => {
  warmLocal();
  const local = localStatus();
  const offlineMen = local.ready ? local.maxMen : 0;
  const needsNet = (fen: string) => pieceCount(fen) > offlineMen;
  res.json({
    practiceMoves: PRACTICE_MOVES,
    curated: classicPicker().map((c) => {
      const { fen, side } = c.variants[0];
      return { ...c, fen, side, needsInternet: needsNet(fen) };
    }),
    mine: myEndgames().map((m) => ({ ...m, needsInternet: needsNet(m.fen) })),
    offline: { localReady: local.ready, maxOfflineMen: offlineMen, online: !isOffline() },
  });
});

router.get('/drill', (req, res) => {
  const type = String(req.query.type || (req.query.mode === 'convert' ? 'convert' : 'random'));
  const ref = typeof req.query.ref === 'string' ? req.query.ref.trim() : '';

  if (type === 'convert') {
    const chosen = ref || (() => { const t = convertTargets()[0]; return t ? `${t.gameId}:${t.ply}` : ''; })();
    if (!chosen) return res.status(404).json({ error: 'no winning positions of your own to convert yet' });
    if (!parseRef(chosen)) return res.status(400).json({ error: 'ref must be <gameId>:<ply>' });
    const r = resolveRef(chosen);
    if (!r) return res.status(404).json({ error: `no playable position for ${chosen}` });
    const up = r.evalBefore != null ? `${fmtPawns(r.evalBefore)} up` : 'winning';
    return res.json({
      source: 'mine', mode: 'convert', fen: r.fen, goal: 'win', side: r.side,
      label: `Convert your win${r.oppName ? ` vs ${r.oppName}` : ''}`,
      desc: `You were ${up} at move ${moveNumberOf(r.fen)}. Keep the win until the engine resigns (${fmtPawns(CONVERT_ADJUDICATE_CP)}), or a tablebase win.`,
      ref: chosen, gameUrl: r.gameUrl, startPly: r.startPly, pieceCount: r.pieceCount,
      evalBefore: r.evalBefore, adjudicateCp: CONVERT_ADJUDICATE_CP,

      gradedBy: r.pieceCount > 7 ? 'engine' : 'tablebase',
    });
  }

  if (type === 'own') {
    if (ref) {
      if (!parseRef(ref)) return res.status(400).json({ error: 'ref must be <gameId>:<ply>' });
      const r = resolveRef(ref);
      if (!r) return res.status(404).json({ error: `no playable position for ${ref}` });
      const goal = inferGoal(r.evalBefore ?? 0);
      return res.json({
        source: 'mine', mode: 'own', fen: r.fen, goal, side: r.side, label: 'Your game',
        desc: `vs ${r.oppName ?? 'opponent'}${r.movePlayed ? `, you played ${r.movePlayed}` : ''}`,
        ref, gameUrl: r.gameUrl, startPly: r.startPly, pieceCount: r.pieceCount,
        gradedBy: r.pieceCount > 7 ? 'engine' : 'tablebase',
      });
    }
    const mine = myEndgames(1);
    if (!mine.length) return res.status(404).json({ error: 'no low-material endgames of your own yet' });
    const m = mine[0];
    return res.json({ source: 'mine', fen: m.fen, goal: m.goal, side: m.side, label: 'Your game', desc: `vs ${m.oppName ?? 'opponent'}, you played ${m.movePlayed}`, ref: m.id, gameUrl: m.gameUrl });
  }
  const pick = type === 'random' ? classics[Math.floor(Math.random() * classics.length)] : classics.find((c) => c.id === type);
  if (!pick) return res.status(404).json({ error: `unknown drill type: ${type}` });
  const { index, seed } = req.query;
  let variant;
  if (ref) {
    variant = ref.startsWith(`${pick.id}:`) ? classicPosition(ref) : undefined;
  } else if (index !== undefined || seed !== undefined) {
    if (typeof index !== 'string' || !/^\d+$/.test(index) || !Number.isSafeInteger(Number(index))
      || typeof seed !== 'string' || !/^\d+$/.test(seed) || Number(seed) > 0xffffffff) {
      return res.status(400).json({ error: 'invalid position index or seed' });
    }
    const order = classicOrder(pick, Number(seed));

    const now = classicPosition(req.query.not)?.seed;
    const left = req.query.near === '1' ? order.filter((v) => v.seed !== now && !seenItem(classicItem(v.seed).name)) : [];
    const near = nearest(left.slice(0, 300), getRating(`endgame.${pick.id}`).rating, (v) => classicItem(v.seed).item.rating, 6);
    variant = near.length ? near[Math.floor(Math.random() * near.length)] : order[Number(index) % order.length];
  } else {
    variant = pick.variants[Math.floor(Math.random() * pick.variants.length)];
  }
  if (!variant) return res.status(404).json({ error: 'unknown classic position' });
  res.json({
    source: 'curated', fen: variant.fen, goal: pick.goal, side: variant.side, label: pick.name,
    desc: variant.desc, ref: pick.id, classicRef: variant.id, hasSetup: !!variant.setup, theme: pick.theme,
  });
});

function endingTags(fen: string): string[] {
  const men = new Set(fen.split(' ')[0].toLowerCase().replace(/[^qrbn]/g, '')), key = [...men].sort().join('');
  const tag = { '': 'pawnEndgame', r: 'rookEndgame', b: 'bishopEndgame', n: 'knightEndgame', q: 'queenEndgame', qr: 'queenRookEndgame' }[key];
  return tag ? [tag] : [];
}
const ownEnding = db.prepare('SELECT fen, best_line line FROM mistakes WHERE game_id = ? AND ply = ? -- all kinds: one position, by its own game');

function ownItem(ref: string) {
  const at = parseRef(ref), m = at && ownEnding.get(at.gameId, at.ply) as { fen: string; line: string | null } | undefined;
  if (!at || !m) return null;
  let line: string[] = [];
  try { line = JSON.parse(m.line || '[]'); } catch {  }
  return { fen: m.fen, what: ownPosition(at.gameId, at.ply, m.fen, line.slice(0, 5)) };
}

router.get('/pick', (req, res) => {
  const goal = req.query.deck === 'draws' ? 'draw' : 'win', level = getRating(`endgame.${goal === 'draw' ? 'draws' : 'wins'}`).rating;
  const mine = myEndgames().filter((m) => m.goal === goal || req.query.deck === 'own').flatMap((m) => { const it = ownItem(m.id); return it ? [{ id: m.id, what: it.what }] : []; });
  const others = mine.filter((m) => m.id !== req.query.not), all = others.length ? others : mine;
  const left = all.filter((x) => !seenItem(x.what.name)), from = left.length ? nearest(left, level, (x) => itemRating(x.what).rating, 3) : all;
  res.json({ ref: from[Math.floor(Math.random() * from.length)]?.id ?? null });
});

router.post('/result', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>, ref = String(b.ref ?? ''), id = typeof b.clientId === 'string' ? b.clientId.slice(0, 80) : '';
  if (!ref || typeof b.ok !== 'boolean' || !id) return res.status(400).json({ error: 'need ref, ok and clientId' });
  const src = `e:${id}`, had = movedOf(src);
  if (had.length) return res.json({ moved: had, repeat: false });
  const now = Date.now(), ts = Number(b.ts) > 0 ? Math.max(now - 30 * 86_400_000, Math.min(now, Number(b.ts))) : now;
  const rate = (what: Named, page: string, themes?: string[]) => {
    const repeat = seenItem(what.name);
    res.json({ moved: repeat ? [] : db.transaction(() => rateItem(what, { src, ts, score: b.ok ? 1 : 0, page: [page], themes }))(), repeat });
  };
  if (b.kind === 'classic') {
    const v = classicPosition(ref);
    if (!v) return res.status(404).json({ error: 'unknown position' });
    return rate(classicItem(v.seed), `endgame.${ref.split(':')[0]}`);
  }
  const at = parseRef(ref);
  if (!at) return res.status(400).json({ error: 'ref must be <gameId>:<ply>' });
  if (b.kind === 'convert') return rate(convertItem(at.gameId, at.ply), 'endgame.convert');

  if (b.goal === 'loss') return res.json({ moved: [], repeat: false });
  const own = ownItem(ref);
  if (!own) return res.status(404).json({ error: `no playable position for ${ref}` });
  rate(own.what, b.goal === 'draw' ? 'endgame.draws' : 'endgame.wins', endingTags(own.fen));
});

router.get('/convert-refs', (_req, res) => {

  const all = convertTargets().map((t) => ({ ref: `${t.gameId}:${t.ply}`, had: seenItem(convertItem(t.gameId, t.ply).name) }));
  res.json({ refs: [...all.filter((x) => !x.had), ...all.filter((x) => x.had)].map((x) => x.ref) });
});

router.post('/move', async (req, res) => {
  const fen = String(req.body?.fen || '').trim();
  const uci = String(req.body?.uci || '').trim();
  const goal = (req.body?.goal === 'win' || req.body?.goal === 'draw' || req.body?.goal === 'loss') ? req.body.goal : 'win';
  const mode = playoutMode(req.body?.mode);
  if (!fen || !uci) return res.status(400).json({ error: 'fen and uci required', verified: false, gradedBy: null });

  const classic = classicPosition(req.body?.classicRef);
  const history: unknown = req.body?.history;
  const practice = mode === 'practice';
  const replay = practice || (classic && history !== undefined);
  const startFen = classic?.fen ?? req.body?.startFen;
  if (practice && typeof startFen !== 'string') {
    return res.status(400).json({ error: 'starting fen required for practice', verified: false, gradedBy: null });
  }
  let game: Chess;
  try { game = new Chess(replay ? startFen : fen); }
  catch { return res.status(400).json({ error: 'illegal fen', verified: false, gradedBy: null }); }

  let studentMove = 1;
  if (replay) {
    if (!Array.isArray(history) || history.length > 1024 || history.length % 2 !== 0
      || !history.every((move) => typeof move === 'string' && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move) && applyUci(game, move))
      || game.fen() !== fen || game.isGameOver()) {
      return res.status(400).json({ error: 'invalid drill history', verified: false, gradedBy: null });
    }
    studentMove += history.length / 2;
  }
  const userSide = game.turn();

  let move: Move;
  try {
    move = game.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
  } catch { return res.status(400).json({ error: 'illegal move', verified: false, gradedBy: null }); }
  const userSan = move.san;
  const afterUserFen = game.fen();
  const setup = classicSetup(fen, req.body?.classicRef);

  const attemptId = recordAttempt(fen, goal, uci);

  let quality: 'best' | 'good' | 'blunder' | 'unknown' = 'unknown';
  let gradedBy: 'tablebase' | 'engine' | null = null;
  let bestMove: { uci: string; san: string } | null = null;
  let userCategory: Category | null = null;
  let note = '';
  try {
    const r = await probeOrCached(fen);
    const posBucket = practice ? practiceBucket(r.category) : bucket(r.category);
    const best = r.moves?.[0];
    if (best) bestMove = { uci: best.uci, san: best.san };
    const played = r.moves?.find((m) => m.uci === uci);
    if (played) {
      gradedBy = 'tablebase';
      userCategory = flipCategory(played.category);
      const mb = practice ? practiceBucket(userCategory) : moverBucketOf(played);
      if (BUCKET_RANK[mb] < BUCKET_RANK[posBucket]) {
        quality = 'blunder';
        note = posBucket === 'winning' ? 'This lets the win slip.' : 'This lets the draw slip.';
      } else if (best && played.uci === best.uci) {
        quality = 'best';
        note = 'The best move.';
      } else if (best && played.category === best.category && played.dtz === best.dtz) {
        quality = 'best';
        note = 'As good as the best move.';
      } else {
        quality = 'good';
        note = posBucket === 'winning' ? 'It still wins, there is a faster way.' : 'It holds.';
      }
    }
  } catch {  }

  let engineCpAfter: number | null = null;
  let engineDepth: number | null = null;
  if (quality === 'unknown') {
    try {
      const g = await gradeWithEngine(fen, uci, afterUserFen);
      quality = g.quality; note = g.note; gradedBy = 'engine';
      engineCpAfter = g.cpAfter; engineDepth = g.depth;
      if (!bestMove) bestMove = g.bestMove;
    } catch (e) {

      finishAttempt(attemptId, null, 'unknown', false, null);
      return res.status(503).json({
        quality: 'unknown', gradedBy: null, verified: false, advanced: false, userSan, bestMove,
        note: `This move could not be checked, so it was not played: no tables for this position and Stockfish did not answer (${(e as Error).message}).`,
      });
    }
  }
  const verified = gradedBy === 'tablebase';
  const afterBucket = userCategory ? practiceBucket(userCategory)
    : engineCpAfter !== null ? cpBucket(engineCpAfter) : 'losing';
  if (practice && ((goal === 'win' && afterBucket !== 'winning') || (goal === 'draw' && afterBucket === 'losing'))) {
    quality = 'blunder';
    note = goal === 'win' ? 'This move gives up the win.' : 'This move gives up the draw.';
  }

  if (quality === 'blunder' || (setup && !setup.moves.includes(uci))) {
    if (setup && quality !== 'blunder') note = 'This keeps the result. Find the move that completes the setup.';
    if (setup && quality === 'blunder') {
      const hint = new Chess(fen);
      const setupMove = setup.moves[0];
      applyUci(hint, setupMove);
      bestMove = { uci: setupMove, san: hint.history()[0] };
    }
    finishAttempt(attemptId, gradedBy, quality, verified, null);
    return res.json({ quality, note, userSan, bestMove, advanced: false, verified, gradedBy });
  }
  let term = outcome(game, userSide, goal, practice ? userCategory : null);
  let completion: string | undefined;
  if (setup) {
    completion = note = setup.reached;
  } else if (practice) {
    if (goal === 'win' && move.promotion) completion = 'Promoted with the win secured.';
    else if (goal === 'win' && verified && move.captured === 'r') completion = 'The defending rook is gone and the ending is won.';
    else if (term === 'won' && goal === 'win') completion = 'You secured the win.';
    else if (term === 'drawn' && goal === 'draw') completion = 'You secured the draw.';
    else if (!term && studentMove >= PRACTICE_MOVES) {
      completion = goal === 'win' ? 'You kept the win for the full line.'
        : goal === 'draw' ? 'You held the draw for the full line.' : 'You defended for the full line.';
    }
  }
  if (completion) term = goal === 'draw' ? 'drawn' : 'won';

  let adjudication: { by: 'engine' | 'tablebase'; cp: number | null; threshold: number; depth: number | null } | null = null;
  if (!term && mode === 'convert' && goal === 'win' && engineCpAfter != null && engineCpAfter >= CONVERT_ADJUDICATE_CP) {
    term = 'won';
    adjudication = { by: 'engine', cp: engineCpAfter, threshold: CONVERT_ADJUDICATE_CP, depth: engineDepth };
    note = 'Stockfish resigns, you won it.';
  }
  if (term) {
    finishAttempt(attemptId, gradedBy, quality, verified, term);
    return res.json({
      quality, note, userSan, bestMove, advanced: true, verified, gradedBy,
      fen: game.fen(), lastMove: [uci.slice(0, 2), uci.slice(2, 4)], reply: null, status: term,
      statusVerified: adjudication ? false : game.isGameOver() || (completion !== undefined && verified),
      adjudication, completion,
    });
  }

  let reply: Awaited<ReturnType<typeof opponentReply>>;
  try { reply = await opponentReply(game.fen(), !!classic && goal === 'draw'); }
  catch (e) {
    const err = e as TablebaseError;
    finishAttempt(attemptId, gradedBy, quality, verified, null);
    return res.status(err.status || 502).json({ error: err.message, verified, gradedBy });
  }
  if (!applyUci(game, reply.uci)) {
    finishAttempt(attemptId, gradedBy, quality, verified, null);
    return res.status(500).json({ error: 'engine produced an illegal reply', verified, gradedBy });
  }

  let verdict: ReturnType<typeof view> | null = null;
  let category: Category | null = null;
  try {
    const vr = await probeOrCached(game.fen());
    verdict = view(game.fen(), vr);
    if (practice && vr.category === 'cursed-win') verdict = { ...verdict, goal: 'draw', bucket: 'drawn' };
    category = vr.category;
  }
  catch {  }

  term = outcome(game, userSide, goal, category);

  if (!term && mode === 'convert' && goal === 'win' && category === 'win') {
    term = 'won';
    adjudication = { by: 'tablebase', cp: null, threshold: CONVERT_ADJUDICATE_CP, depth: null };
    note = 'Tablebase win. You won it.';
  }

  const statusVerified = term ? category !== null || game.isGameOver() : verified;
  finishAttempt(attemptId, gradedBy, quality, verified, term);

  res.json({
    quality, note, userSan, bestMove, advanced: true, verified, gradedBy,
    fen: game.fen(),
    lastMove: [reply.uci.slice(0, 2), reply.uci.slice(2, 4)],
    reply: { uci: reply.uci, san: reply.san, source: reply.source },
    verdict,
    status: term,
    statusVerified,
    adjudication,
  });
});

router.post('/fail', (req, res) => {
  const fen = String(req.body?.fen || '').trim();
  if (!fen) return res.status(400).json({ error: 'fen required' });
  const goal = req.body?.goal === 'draw' ? 'draw' : req.body?.goal === 'loss' ? 'loss' : 'win';
  const side = req.body?.side === 'black' ? 'black' : 'white';
  const label = String(req.body?.label || 'Endgame').slice(0, 120);
  const bestLine = Array.isArray(req.body?.bestLine) ? req.body.bestLine.slice(0, 12) : [];
  const themes = Array.isArray(req.body?.themes) && req.body.themes.length ? req.body.themes : ['endgame', 'rookEndgame'];
  addCard('endgame', `endgame:${fen}`, fen, { goal, side, label, bestLine, themes, source: req.body?.source || 'drill' });
  res.json({ ok: true });
});

export default router;
