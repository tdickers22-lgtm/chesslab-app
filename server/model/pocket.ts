import { recentPocketGames } from './pocketGames';
import type { PocketGame } from '../../shared/pocketGame';
import { randomUUID } from 'crypto';
import { Chess } from 'chess.js';
import { db } from '../db/index';
import type { SectionRating } from '../../shared/ratings';
import { sectionRatings } from './ratings';
import { getRating, recordAttempt, loadPuzzle, clampMs, parseUciMoves, verifySolution } from './index';
import { pickStandardBatch } from './selection';
import { packCards, doseStatus, reviewsToday, reviewCard, REVIEW_DOSE, newPerDay, type SrsCardRow } from './srs';
import { withDrillLines } from './drilline';
import { judge as judgeMove } from '../judge';
import { currentRapidRating } from './session/context';
import type { Judgement } from '../../shared/types';
import { ingestSegments } from './study';
import type { StudyItemOut } from '../../shared/study';

export const PACK_DEFAULT_N = 250;
export const PACK_MAX_N = 400;
export const CARD_HORIZON_DAYS = 7;
export const CARD_CAP = 200;

const REVIEW_MAX_AGE_MS = 60 * 86400000;

const JUDGE_TIMEOUT_MS = 12_000;
const JUDGE_BUDGET_MS = 25_000;
const MAX_ITEMS_PER_SYNC = 1000;

export const ALREADY_PLAYED = 'already played on the Mac';

let chain: Promise<unknown> = Promise.resolve();
export function serialized<T>(fn: () => Promise<T> | T): Promise<T> {
  const run = chain.then(fn, fn) as Promise<T>;
  chain = run.catch(() => undefined);
  return run;
}

export function cleanDevice(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().replace(/[^A-Za-z0-9._-]/g, '').slice(0, 80) : '';
  return s || 'phone';
}

function finiteTs(v: unknown, fallback: number): number {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : fallback;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

const localMidnight = (now = Date.now()): number => new Date(now).setHours(0, 0, 0, 0);

export interface PocketStatus {
  rating: number; rd: number;
  puzzlesToday: number;
  dueToday: number;
  reviewsToday: number;
  backlog: number;
  serverTime: number;
  lastSync?: number | null;

  ratings: SectionRating[];
}

export function pocketStatus(now = Date.now()): PocketStatus {
  const r = getRating('standard');
  const puzzlesToday = (db.prepare("SELECT COUNT(*) c FROM attempts WHERE track = 'standard' AND ts >= ?")
    .get(localMidnight(now)) as { c: number }).c;
  const dose = doseStatus();
  return {
    rating: Math.round(r.rating), rd: Math.round(r.rd),
    puzzlesToday, dueToday: dose.remainingToday, reviewsToday: reviewsToday(), backlog: dose.backlog,
    serverTime: now,
    lastSync: (db.prepare('SELECT MAX(issued_ts) t FROM pocket_packs').get() as { t: number | null }).t,
    ratings: sectionRatings(now),
  };
}

export interface PocketPuzzle {
  id: string; fen: string; moves: string[]; rating: number; rd?: number;
  themes: string[];
  pieceCount?: number; gameUrl?: string;
  targetTheme: string | null;
  probe: boolean;
}

export interface PocketPack {
  games?: PocketGame[];
  packId: string; device: string; issuedTs: number; horizonDays: number;
  n: number;
  puzzles: PocketPuzzle[];
  cards: Array<Omit<SrsCardRow, 'data'> & { data: any }>;
  dose: ReturnType<typeof doseStatus> & { reviewDose: number; newPerDay: number };
  rating: { rating: number; rd: number; vol: number; games: number };
  serverTime: number;
}

const cleanPackId = (raw: unknown): string | null => {
  const s = typeof raw === 'string' ? raw.trim().slice(0, 80) : '';
  return /^[A-Za-z0-9-]{1,80}$/.test(s) ? s : null;
};

export function confirmPack(deviceRaw: unknown, haveRaw: unknown, now = Date.now()): number {
  const have = cleanPackId(haveRaw);
  if (!have) return 0;
  const device = cleanDevice(deviceRaw);
  return db.transaction(() => {
    const released = db.prepare('UPDATE pocket_packs SET superseded_ts = ? WHERE device = ? AND id != ? AND superseded_ts IS NULL')
      .run(now, device, have).changes;
    db.prepare('UPDATE pocket_packs SET superseded_ts = NULL WHERE id = ? AND device = ? AND superseded_ts IS NOT NULL').run(have, device);
    return released;
  })();
}

export async function issuePack(opts: { n?: unknown; device?: unknown; have?: unknown }): Promise<{ pack: PocketPack; pendingDrill: { fen: string; raw: string[] }[] }> {
  const nRaw = Number(opts.n);
  const n = Number.isFinite(nRaw) ? clamp(Math.round(nRaw), 1, PACK_MAX_N) : PACK_DEFAULT_N;
  const device = cleanDevice(opts.device);
  const have = cleanPackId(opts.have);

  const picks = await pickStandardBatch(n);

  const games = await recentPocketGames();
  const now = Date.now();

  const ids = picks.map((p) => p.puzzle.id);
  const played = new Set<string>();
  for (let i = 0; i < ids.length; i += 400) {
    const slice = ids.slice(i, i + 400);
    const rows = db.prepare(`SELECT DISTINCT puzzle_id FROM attempts WHERE puzzle_id IN (${slice.map(() => '?').join(',')})`).all(...slice) as { puzzle_id: string }[];
    for (const r of rows) played.add(r.puzzle_id);
  }
  const fresh = picks.filter((p) => !played.has(p.puzzle.id));

  const packId = randomUUID();
  db.transaction(() => {
    db.prepare('UPDATE pocket_packs SET superseded_ts = ? WHERE device = ? AND id != ? AND superseded_ts IS NULL').run(now, device, have ?? '');
    db.prepare('INSERT INTO pocket_packs (id, issued_ts, device, n, superseded_ts) VALUES (?, ?, ?, ?, NULL)').run(packId, now, device, fresh.length);
    const item = db.prepare('INSERT OR IGNORE INTO pocket_items (pack_id, puzzle_id, target_theme, probe, issued_ts) VALUES (?, ?, ?, ?, ?)');
    for (const p of fresh) item.run(packId, p.puzzle.id, p.targetTheme, p.probe ? 1 : 0, now);
  })();

  const { cards, pending } = withDrillLines(packCards(CARD_HORIZON_DAYS, CARD_CAP, now));
  const r = getRating('standard');
  return {
    pack: {
      packId, device, issuedTs: now, horizonDays: CARD_HORIZON_DAYS,
      n: fresh.length, games,
      puzzles: fresh.map((p) => ({
        id: p.puzzle.id, fen: p.puzzle.fen, moves: p.puzzle.moves, rating: p.puzzle.rating, rd: p.puzzle.rd,
        themes: p.puzzle.themes, pieceCount: p.puzzle.pieceCount, gameUrl: p.puzzle.gameUrl,
        targetTheme: p.targetTheme, probe: p.probe,
      })),
      cards,
      dose: { ...doseStatus(), reviewDose: REVIEW_DOSE, newPerDay: newPerDay() },
      rating: { rating: r.rating, rd: r.rd, vol: r.vol, games: r.games },
      serverTime: now,
    },
    pendingDrill: pending,
  };
}

export interface SyncAttemptIn { clientId?: unknown; puzzleId?: unknown; moves?: unknown; timeMs?: unknown; ts?: unknown; probe?: unknown; success?: unknown }
export interface SyncReviewIn { clientId?: unknown; cardId?: unknown; pass?: unknown; timeMs?: unknown; ts?: unknown; playedUci?: unknown; playedFen?: unknown }

export type ItemStatus = 'ok' | 'duplicate' | 'stale' | 'rejected' | 'retry' | 'error';

export interface AttemptOut {
  clientId: string; status: ItemStatus; error?: string;
  puzzleId?: string; success?: boolean; ts?: number;
  ratingBefore?: number; ratingAfter?: number; rd?: number;
  targetTheme?: string | null; themes?: string[];
}
export interface ReviewOut {
  clientId: string; status: ItemStatus; error?: string;
  cardId?: number; pass?: boolean; upgraded?: boolean; judge?: 'equivalent' | 'worse' | 'unavailable' | 'skipped';
  ts?: number; nextDue?: number;
}

export interface SyncResponse {
  serverTime: number;
  attempts: AttemptOut[];
  reviews: ReviewOut[];
  study: StudyItemOut[];
  status: PocketStatus;
}

export interface SyncDeps {
  judge?: ((fen: string, uci: string) => Promise<Pick<Judgement, 'equivalent' | 'bestCp' | 'playedCp'>>) | null;
  now?: () => number;
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

function packItemFor(puzzleId: string, device: string): { issued: number; target_theme: string | null; probe: number } | null {
  const q = (withDevice: boolean) => db.prepare(`
    SELECT i.issued_ts issued, i.target_theme, i.probe FROM pocket_items i JOIN pocket_packs p ON p.id = i.pack_id
    WHERE i.puzzle_id = ? ${withDevice ? 'AND p.device = ?' : ''} ORDER BY i.issued_ts ASC LIMIT 1`)
    .get(...(withDevice ? [puzzleId, device] : [puzzleId])) as { issued: number; target_theme: string | null; probe: number } | undefined;
  return q(true) ?? q(false) ?? null;
}

function syncAttempt(a: SyncAttemptIn, device: string, now: number): AttemptOut {
  const clientId = typeof a.clientId === 'string' ? a.clientId.trim().slice(0, 80) : '';
  if (!clientId) return { clientId: '', status: 'rejected', error: 'clientId required' };
  try {
    const stored = db.prepare('SELECT puzzle_id, success, ts, rating_before, rating_after FROM attempts WHERE client_id = ?')
      .get(clientId) as { puzzle_id: string; success: number; ts: number; rating_before: number | null; rating_after: number | null } | undefined;
    if (stored) {
      const now = getRating('standard');
      const item = packItemFor(stored.puzzle_id, device);
      const loaded = loadPuzzle(stored.puzzle_id);
      return {
        clientId, status: 'duplicate', puzzleId: stored.puzzle_id, success: stored.success === 1, ts: stored.ts,
        ratingBefore: stored.rating_before ?? now.rating, ratingAfter: stored.rating_after ?? now.rating, rd: now.rd,
        targetTheme: item?.target_theme ?? null, themes: loaded?.puzzle.themes ?? [],
      };
    }
    const puzzleId = typeof a.puzzleId === 'string' ? a.puzzleId : '';
    const loaded = loadPuzzle(puzzleId);
    if (!loaded) return { clientId, status: 'rejected', error: `unknown puzzle id ${puzzleId}` };
    const item = packItemFor(puzzleId, device);
    if (!item) return { clientId, status: 'rejected', error: 'puzzle was never issued in a pocket pack' };

    if (db.prepare("SELECT 1 FROM attempts WHERE puzzle_id = ? AND track = 'standard' LIMIT 1").get(puzzleId)) {
      return { clientId, status: 'rejected', error: ALREADY_PLAYED, puzzleId, themes: loaded.puzzle.themes, targetTheme: item.target_theme };
    }
    const moves = parseUciMoves(a.moves);
    if (!moves) return { clientId, status: 'rejected', error: 'moves must be a list of uci moves' };

    const success = verifySolution(loaded.puzzle, moves) && a.success !== false;
    const ts = clamp(finiteTs(a.ts, now), item.issued, now);
    const res = recordAttempt({
      track: 'standard', puzzle: loaded.puzzle, success, timeMs: clampMs(a.timeMs), solvePlies: loaded.solvePlies,
      clientId, verified: true, probe: item.probe === 1, ts,

    });
    return {
      clientId, status: res.duplicate ? 'duplicate' : 'ok', puzzleId, success, ts,
      ratingBefore: res.ratingBefore, ratingAfter: res.ratingAfter, rd: res.rd,
      targetTheme: item.target_theme, themes: loaded.puzzle.themes,
    };
  } catch (e) {
    return { clientId, status: 'error', error: (e as Error).message };
  }
}

function judgeFen(card: SrsCardRow, playedFen: unknown): string | null {
  if (typeof playedFen === 'string' && playedFen.trim()) {
    try { return new Chess(playedFen.trim()).fen(); } catch {  }
  }
  try {
    const data = JSON.parse(card.data || '{}');
    const g = new Chess(card.fen);
    if (card.kind === 'puzzle' && Array.isArray(data.moves) && typeof data.moves[0] === 'string') {
      const m = data.moves[0];
      g.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m.length > 4 ? m[4] : undefined });
    }
    return g.fen();
  } catch { return null; }
}

const storeReview = (out: ReviewOut, cardId: number | null, ts: number, pass: boolean, timeMs: number | null, now: number) =>
  db.prepare('INSERT INTO pocket_reviews (client_id, card_id, ts, pass, time_ms, result, received_ts) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(out.clientId, cardId, ts, pass ? 1 : 0, timeMs, JSON.stringify(out), now);

async function syncReview(r: SyncReviewIn, now: number, judge: SyncDeps['judge'] | undefined, budget: { left: number }): Promise<ReviewOut> {
  const clientId = typeof r.clientId === 'string' ? r.clientId.trim().slice(0, 80) : '';
  if (!clientId) return { clientId: '', status: 'rejected', error: 'clientId required' };
  try {
    const prior = db.prepare('SELECT result FROM pocket_reviews WHERE client_id = ?').get(clientId) as { result: string } | undefined;
    if (prior) {
      let first: ReviewOut;
      try { first = JSON.parse(prior.result); } catch { first = { clientId, status: 'ok' }; }
      return { ...first, clientId, status: 'duplicate' };
    }
    const cardId = Number(r.cardId);
    const ts = clamp(finiteTs(r.ts, now), now - REVIEW_MAX_AGE_MS, now);
    const claimedPass = r.pass === true || r.pass === 1;
    const timeMs = clampMs(r.timeMs);
    const cardRow = Number.isInteger(cardId)
      ? db.prepare('SELECT * FROM srs_cards WHERE id = ?').get(cardId) as SrsCardRow | undefined
      : undefined;
    if (!cardRow) {
      const out: ReviewOut = { clientId, status: 'rejected', error: `no srs card ${String(r.cardId)}`, ts };
      storeReview(out, Number.isInteger(cardId) ? cardId : null, ts, claimedPass, timeMs, now);
      return out;
    }

    let pass = claimedPass;
    let verdict: ReviewOut['judge'] = 'skipped';
    const played = typeof r.playedUci === 'string' ? r.playedUci.trim().toLowerCase() : '';
    const stale = (row: SrsCardRow) => row.last_review != null && row.last_review >= ts;
    if (!claimedPass && UCI_RE.test(played) && judge && !stale(cardRow)) {
      if (budget.left <= 0) return { clientId, status: 'retry', cardId, ts, error: 'engine budget for this sync used up' };
      const fen = judgeFen(cardRow, r.playedFen);
      if (fen) {
        const started = Date.now();
        try {
          const v = await withTimeout(judge(fen, played), Math.min(JUDGE_TIMEOUT_MS, budget.left));
          verdict = v.equivalent ? 'equivalent' : v.bestCp == null && v.playedCp == null ? 'unavailable' : 'worse';
          if (v.equivalent) pass = true;
        } catch {
          verdict = 'unavailable';
        } finally {
          budget.left -= Date.now() - started;
        }
      }
    }

    return db.transaction((): ReviewOut => {
      const row = db.prepare('SELECT * FROM srs_cards WHERE id = ?').get(cardId) as SrsCardRow | undefined;
      if (!row) {
        const out: ReviewOut = { clientId, status: 'rejected', error: `no srs card ${cardId}`, ts };
        storeReview(out, cardId, ts, pass, timeMs, now);
        return out;
      }
      if (stale(row)) {
        const out: ReviewOut = { clientId, status: 'stale', cardId, pass: claimedPass, ts };
        storeReview(out, cardId, ts, claimedPass, timeMs, now);
        return out;
      }
      const nextDue = reviewCard(cardId, pass, timeMs, ts, `p:${clientId}`);
      const out: ReviewOut = { clientId, status: 'ok', cardId, pass, upgraded: pass && !claimedPass, judge: verdict, ts, nextDue };
      storeReview(out, cardId, ts, pass, timeMs, now);
      return out;
    })();
  } catch (e) {
    return { clientId, status: 'error', error: (e as Error).message };
  }
}

export async function syncPocket(body: unknown, deps: SyncDeps = {}): Promise<SyncResponse> {
  const b = (body ?? {}) as { device?: unknown; packId?: unknown; attempts?: unknown; reviews?: unknown; study?: unknown };
  const nowFn = deps.now ?? Date.now;
  const device = cleanDevice(b.device);

  confirmPack(b.device, b.packId, nowFn());
  const judge = deps.judge === undefined ? ((fen: string, uci: string) => judgeMove({ fen, uci, rating: currentRapidRating() })) : deps.judge;
  const byTs = <T extends { ts?: unknown }>(xs: T[]) => {
    const t0 = nowFn();
    return xs.map((x, i) => ({ x, i, t: finiteTs(x?.ts, t0) })).sort((p, q) => p.t - q.t || p.i - q.i).map(({ x }) => x);
  };
  const attemptsIn = Array.isArray(b.attempts) ? (b.attempts as SyncAttemptIn[]).filter((x) => x && typeof x === 'object').slice(0, MAX_ITEMS_PER_SYNC) : [];
  const reviewsIn = Array.isArray(b.reviews) ? (b.reviews as SyncReviewIn[]).filter((x) => x && typeof x === 'object').slice(0, MAX_ITEMS_PER_SYNC) : [];

  const attempts = byTs(attemptsIn).map((a) => syncAttempt(a, device, nowFn()));
  const budget = { left: JUDGE_BUDGET_MS };
  const reviews: ReviewOut[] = [];
  for (const r of byTs(reviewsIn)) reviews.push(await syncReview(r, nowFn(), judge, budget));

  const studyIn = Array.isArray(b.study) ? (b.study as unknown[]).filter((x) => x && typeof x === 'object') : [];
  const study = studyIn.length ? ingestSegments(studyIn, { origin: 'pocket', device: b.device, now: nowFn() }) : [];

  return { serverTime: nowFn(), attempts, reviews, study, status: pocketStatus(nowFn()) };
}
