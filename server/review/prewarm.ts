import { createHash } from 'node:crypto';
import { db } from '../db/index';
import { sharedPool } from '../engine/pool';
import { slot } from '../engine/slot';
import type { SearchOpts } from '../engine/uci';
import type { EngineEval } from '../../shared/types';
import { sqliteFactCache, type FactCache } from '../engine/budget';
import { isOffline } from '../net/reachability';
import { masters } from '../masters/index';
import { getEvidence } from '../routes/evidence';
import {
  buildReviewContext, setKeyMomentSource, MOMENT_MIN_DROP, GIFT_MIN, MISSED_GIVEBACK, MISSED_MIN_LOSS,
  type EvalRowLite, type GameRowLite, type MistakeRowLite,
} from './context';
import { MODEL } from '../../shared/parity/model';
import { analyse, esOf } from './tools/evaluate';
import { refutation } from './tools/refute';
import { bareEnv } from './deterministic';
import type { SessionDeps } from './tools/index';
import type { KeyMoment, KeyMoments, ReviewContext } from './types';

let cacheMemo: FactCache | null = null;

export function factCache(): FactCache | null {
  if (cacheMemo) return cacheMemo;
  try { cacheMemo = sqliteFactCache(db); } catch { cacheMemo = null; }
  return cacheMemo;
}

async function searchAgain(fen: string, opts: SearchOpts): Promise<EngineEval[]> {
  if (slot.priority() !== 'background' || slot.holding()) return sharedPool().with((e) => e.evaluate(fen, opts));
  for (;;) {
    const out = await sharedPool().with(async (e) => {
      const signal = slot.burstSignal();
      try {
        const lines = await e.evaluate(fen, opts, { signal });
        return signal.aborted ? null : lines;
      } catch (err) {
        if (signal.aborted) return null;
        throw err;
      }
    });
    if (out) return out;
  }
}

export function defaultDeps(extra: Partial<SessionDeps> = {}): SessionDeps {
  return {
    run: searchAgain,
    cache: factCache(),
    offline: isOffline,
    masters: () => masters(),
    evidence: async () => (await getEvidence()).report,
    now: Date.now,
    ...extra,
  };
}

interface Rows { game: GameRowLite; evals: EvalRowLite[]; mistakes: MistakeRowLite[] }

function hasColumn(table: string, col: string): boolean {
  try { return (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).some((c) => c.name === col); } catch { return false; }
}

export function loadRows(gameId: string): Rows | null {
  const game = db.prepare('SELECT id, color, user_rating, opp_rating, result, result_detail, time_control, eco, opening_name, pgn, analyzed FROM games WHERE id = ?').get(gameId) as (GameRowLite & { analyzed: number }) | undefined;
  if (!game) return null;
  const evals = db.prepare('SELECT ply, cp, best_move FROM evals WHERE game_id = ? ORDER BY ply').all(gameId) as EvalRowLite[];
  const refute = hasColumn('mistakes', 'refute_line') ? ', refute_line' : '';
  const mistakes = db.prepare(`SELECT ply, motifs, best_line${refute} FROM counted_mistakes WHERE game_id = ? ORDER BY ply`).all(gameId) as MistakeRowLite[];
  return { game, evals, mistakes };
}

export function momentKey({ game, evals, mistakes }: Rows): string {
  const digest = createHash('sha256').update(JSON.stringify([MODEL.version, game.color, game.user_rating, game.opp_rating, game.pgn, evals, mistakes])).digest('hex');
  return `km3|${game.id}|${digest}`;
}

function cachedVerified(rows: Rows): KeyMoments | null {
  const hit = factCache()?.get(momentKey(rows));
  if (!hit) return null;
  try { const p = JSON.parse(hit) as KeyMoments; return p && Array.isArray(p.moments) && p.verified ? p : null; } catch { return null; }
}

export function storedTagsFor(rows: Rows): (ply: number) => string[] | null {
  const by = new Map<number, string[]>();
  for (const m of rows.mistakes) {
    try { const t = typeof m.motifs === 'string' ? JSON.parse(m.motifs) : m.motifs; if (Array.isArray(t)) by.set(m.ply, t.map(String)); } catch {  }
  }
  return (ply) => by.get(ply) ?? null;
}

export function loadReviewContext(gameId: string, focusPly?: number | null): { ctx: ReviewContext; rows: Rows } | null {
  const rows = loadRows(gameId);
  if (!rows) return null;
  let ctx: ReviewContext;
  try {
    ctx = buildReviewContext(rows.game, rows.evals, rows.mistakes, { verified: cachedVerified(rows), focusPly });
  } catch { return null; }
  return { ctx, rows };
}

export function gameKeyMoments(gameId: string): KeyMoments | null {
  const l = loadReviewContext(gameId);
  return l ? l.ctx.keyMoments : null;
}
setKeyMomentSource(gameKeyMoments);

async function verifyOne(ctx: ReviewContext, m: KeyMoment, deps: SessionDeps): Promise<KeyMoment | null> {
  const env = bareEnv(ctx, deps);
  const r = await refutation(m.fenBefore, m.san, `km${m.ply}`, env);
  if (!r || r.esBefore === null) return null;

  const lost = r.esBefore - r.esAfter;
  if (m.kind === 'missed') {
    const opp = ctx.plies[m.ply - 2];
    if (!opp) return null;
    const a = await analyse(opp.fenBefore, `km${m.ply}.opp`, 1, env);
    if (!a || !a.lines.length) return null;
    const hisBeforeGift = 1 - esOf(a.lines[0].score, ctx.ratings[ctx.userColor]);
    const gain = r.esBefore - hisBeforeGift;
    if (gain < GIFT_MIN || lost < Math.max(MISSED_MIN_LOSS, gain * MISSED_GIVEBACK)) return null;
  } else if (lost < MOMENT_MIN_DROP) return null;
  return {
    ...m,
    esBefore: Math.round(r.esBefore * 1000) / 1000,
    esAfter: Math.round(r.esAfter * 1000) / 1000,
    drop: Math.round(lost * 1000) / 1000,
    bestSan: r.best?.sans[0] ?? null,
    bestLine: r.best?.sans ?? [],
    bestForced: r.best?.forcedPrefix ?? 0,
    refutation: r.reply?.sans ?? [],
    refutationForced: r.reply?.forcedPrefix ?? 0,
    materialDelta: r.materialSwing,
    verified: true,
    depth: r.source === 'tablebase' ? 99 : r.depth,
  };
}

export type VerifyGate = (opts: { urgent: boolean }) => string | null;

interface VerifyQueueOptions { gate: VerifyGate; deferMs: number; cap: number }
const DEFAULT_QUEUE: VerifyQueueOptions = { gate: () => null, deferMs: 60_000, cap: 4 };
const queueOpts: VerifyQueueOptions = { ...DEFAULT_QUEUE };

export function configureVerifyQueue(opts: { gate?: VerifyGate | null; deferMs?: number | null; cap?: number | null }): void {
  if (opts.gate !== undefined) queueOpts.gate = opts.gate ?? DEFAULT_QUEUE.gate;
  if (opts.deferMs !== undefined) queueOpts.deferMs = opts.deferMs ?? DEFAULT_QUEUE.deferMs;
  if (opts.cap !== undefined) queueOpts.cap = Math.max(1, opts.cap ?? DEFAULT_QUEUE.cap);
}

interface Waiting { gameId: string; deps: SessionDeps; resolve: (v: KeyMoments | null) => void; reject: (e: unknown) => void }
const inflight = new Map<string, Promise<KeyMoments | null>>();
const waiting: Waiting[] = [];

const urgentGames = new Set<string>();
let draining = false;
let lastStoodAside: string | null = null;

let wakeDrain: (() => void) | null = null;

export function verifyQueueState(): { running: boolean; waiting: string[]; urgent: string[]; stoodAside: string | null } {
  return {
    running: draining && inflight.size > waiting.length,
    waiting: waiting.map((w) => w.gameId),
    urgent: [...urgentGames],
    stoodAside: lastStoodAside,
  };
}

export function verifyWaitReason(gameId: string): string | null {
  if (!lastStoodAside) return null;
  return waiting.some((w) => w.gameId === gameId) ? lastStoodAside : null;
}

async function verifyNow(gameId: string, deps: SessionDeps): Promise<KeyMoments | null> {
  const l = loadReviewContext(gameId);
  if (!l) return null;
  if (l.ctx.keyMoments.verified) return l.ctx.keyMoments;
  if (!l.rows.evals.length) return l.ctx.keyMoments;
  const verified: KeyMoment[] = [];
  const storedTags = storedTagsFor(l.rows);
  await slot.background(async () => {
    for (const m of l.ctx.keyMoments.moments) {
      const one = () => verifyOne(l.ctx, m, { ...deps, storedTags });

      const v = await (urgentGames.has(gameId) ? slot.interactiveEngines(one) : one());
      if (v) verified.push(v);
    }
  });
  const out: KeyMoments = { moments: verified.sort((a, b) => a.ply - b.ply), verified: true };
  factCache()?.put(momentKey(l.rows), JSON.stringify(out), Date.now());
  return out;
}

function gateSays(urgent: boolean): string | null {
  try { return queueOpts.gate({ urgent }); } catch { return null; }
}

async function drain(): Promise<void> {
  if (draining) return;
  draining = true;
  try {
    while (waiting.length) {
      const why = gateSays(urgentGames.has(waiting[0].gameId));
      if (why) {
        if (why !== lastStoodAside) console.warn(`[review] key moment re-check waits: ${why}`);
        lastStoodAside = why;
        await new Promise<void>((resolve) => {
          const t = setTimeout(() => { wakeDrain = null; resolve(); }, queueOpts.deferMs);
          wakeDrain = () => { clearTimeout(t); wakeDrain = null; resolve(); };
        });
        continue;
      }
      lastStoodAside = null;
      const w = waiting.shift()!;
      try { w.resolve(await verifyNow(w.gameId, w.deps)); } catch (err) { w.reject(err); }
    }
  } finally {
    draining = false;
  }
}

export interface VerifyOptions {

  urgent?: boolean;
}

function markUrgent(gameId: string): void {
  urgentGames.add(gameId);
  const i = waiting.findIndex((w) => w.gameId === gameId);
  if (i > 0) waiting.unshift(...waiting.splice(i, 1));

  wakeDrain?.();
}

export function verifyKeyMoments(gameId: string, deps: SessionDeps = defaultDeps(), opts: VerifyOptions = {}): Promise<KeyMoments | null> {
  const running = inflight.get(gameId);
  if (running) {

    if (opts.urgent) markUrgent(gameId);
    return running;
  }
  const p = new Promise<KeyMoments | null>((resolve, reject) => {
    waiting.push({ gameId, deps, resolve, reject });
  }).finally(() => {
    if (inflight.get(gameId) !== p) return;
    inflight.delete(gameId);
    urgentGames.delete(gameId);
  });
  inflight.set(gameId, p);
  if (opts.urgent) markUrgent(gameId);

  while (waiting.length > queueOpts.cap) {
    let i = waiting.findIndex((w) => !urgentGames.has(w.gameId));
    if (i < 0) i = waiting.length - 1;
    waiting.splice(i, 1)[0].resolve(null);
  }
  void drain();
  return p;
}

export function prewarm(gameId: string, opts: VerifyOptions = {}): void {
  verifyKeyMoments(gameId, defaultDeps(), opts).catch((err) => console.warn(`[review] prewarm failed for ${gameId}: ${(err as Error).message}`));
}

export function loadReviewContextForAsk(gameId: string, ply: number | null): { ctx: ReviewContext; storedTags: (ply: number) => string[] | null } | null {
  const l = loadReviewContext(gameId, ply);
  if (!l) return null;
  return { ctx: l.ctx, storedTags: storedTagsFor(l.rows) };
}
