import { Chess } from 'chess.js';
import { db } from './db/index';
import { fenKey } from './engine/budget';
import { sharedPool } from './engine/pool';
import { probeLocal } from './tablebase/local';
import type { Category, TbResult } from './tablebase/types';
import { MODEL } from '../shared/parity/model';
import { expectedPoints, type Rating } from '../shared/parity/expected';
import { replyIdea } from '../shared/chess/replyIdea';
import type { EngineEval, Judgement, Verdict } from '../shared/types';

export const EQUAL_LOSS = 0.04;
export const JUDGE_NODES = 150_000;

const NEAR_MATE = 3;
const REPLY_PLIES = 6;

const KEY = `j1|n${JUDGE_NODES}`;
const MATE_CP = 100_000, WON_CP = 10_000;

const uciMove = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });

const scoreOf = (ev: Pick<EngineEval, 'cp' | 'mate'>): number =>
  (ev.mate !== null ? (ev.mate > 0 ? MATE_CP - ev.mate : -MATE_CP - ev.mate) : ev.cp ?? 0);

type Seen = Pick<EngineEval, 'cp' | 'mate' | 'pv' | 'bestMove'>;
export interface JudgeDeps {

  search(fen: string): Promise<Seen | null>;
  probe(fen: string): Promise<TbResult | null>;
}

async function cachedSearch(fen: string): Promise<Seen | null> {
  const key = `${KEY}|${fenKey(fen)}`;
  const hit = db.prepare('SELECT payload FROM engine_cache WHERE key = ?').get(key) as { payload: string } | undefined;
  if (hit) { try { return JSON.parse(hit.payload) as Seen; } catch {  } }
  const [top] = await sharedPool().with((e) => e.evaluate(fen, { nodes: JUDGE_NODES, multipv: 1 }));
  if (!top || !top.bestMove || top.bestMove === '(none)') return null;
  const seen: Seen = { cp: top.cp, mate: top.mate, bestMove: top.bestMove, pv: (top.pv ?? []).slice(0, 12) };
  db.prepare('INSERT OR REPLACE INTO engine_cache (key, payload, created_ts) VALUES (?, ?, ?)').run(key, JSON.stringify(seen), Date.now());
  return seen;
}

const LIVE: JudgeDeps = { search: cachedSearch, probe: probeLocal };

export function punishingReply(fen: string, playedUci: string, after: Pick<EngineEval, 'pv' | 'bestMove'>): { reply: string[]; idea: string | null } | null {
  const pv = after.pv?.length ? after.pv : after.bestMove ? [after.bestMove] : [];
  const reply: string[] = [];
  let answerFen = '';
  try {
    const c = new Chess(fen);
    c.move(uciMove(playedUci));
    answerFen = c.fen();
    for (const u of pv.slice(0, REPLY_PLIES)) { try { c.move(uciMove(u)); reply.push(u); } catch { break; } }
  } catch { return null; }
  if (!reply.length) return null;
  return { reply, idea: replyIdea(answerFen, pv) };
}

const men = (fen: string): number => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;

const tbValue = (c: Category): number | null =>
  (c === 'win' ? 1 : c === 'loss' ? 0 : c === 'draw' || c === 'cursed-win' || c === 'blessed-loss' ? 0.5 : null);

const forMover = (v: number | null): number | null => (v === null ? null : 1 - v);

const dud = (uci: string): Judgement => ({
  verdict: 'wrong', equivalent: false, before: null, after: null, loss: null, playedCp: null, bestCp: null, bestUci: null, lossCp: null, played: uci, source: null, unavailable: true,
});

function verdictOf(loss: number, best: boolean): Verdict {
  return best ? 'best' : loss <= EQUAL_LOSS ? 'equal' : loss < MODEL.lines.inaccuracy ? 'playable' : 'wrong';
}

async function byTablebase(fen: string, uci: string, deps: JudgeDeps): Promise<Judgement | null> {
  let tb: TbResult | null = null;
  try { tb = await deps.probe(fen); } catch { return null; }
  if (!tb?.moves?.length) return null;
  const mine = tb.moves.find((m) => m.uci === uci);
  const values = tb.moves.map((m) => forMover(tbValue(m.category)));
  const played = mine ? forMover(tbValue(mine.category)) : null;
  if (played === null || values.some((v) => v === null)) return null;
  const before = Math.max(...(values as number[]));
  const top = tb.moves[(values as number[]).indexOf(before)];
  const loss = before - played;
  const cp = (v: number) => (v === 1 ? WON_CP : v === 0 ? -WON_CP : 0);
  const verdict: Verdict = loss > 0 ? 'wrong' : top.uci === uci ? 'best' : 'equal';
  let punish: { reply: string[]; idea: string | null } | null = null;
  if (verdict === 'wrong') {
    const c = new Chess(fen);
    c.move(uciMove(uci));
    const answer = c.isGameOver() ? null : await deps.probe(c.fen()).catch(() => null);
    const best = answer?.moves?.[0]?.uci;
    if (best) punish = punishingReply(fen, uci, { pv: [best], bestMove: best });
  }
  return {
    verdict, equivalent: verdict !== 'wrong', before, after: played, loss, bestUci: top.uci, played: uci,
    bestCp: cp(before), playedCp: cp(played), lossCp: cp(before) - cp(played), source: 'tablebase', ...punish,
  };
}

export async function judge(q: { fen: string; uci: string; rating?: Rating; target?: 'mate' | null }, deps: JudgeDeps = LIVE): Promise<Judgement> {
  const { fen, rating } = q;
  let uci = q.uci, chess: Chess;
  try {
    chess = new Chess(fen);
    const m = chess.move(uciMove(uci));
    uci = m.from + m.to + (m.promotion ?? '');
  } catch { return { ...dud(uci), unavailable: undefined, illegal: true }; }
  if (chess.isCheckmate()) {
    return { verdict: 'best', equivalent: true, before: 1, after: 1, loss: 0, playedCp: MATE_CP, bestCp: MATE_CP, bestUci: uci, lossCp: 0, played: uci, source: 'rules' };
  }
  if (men(fen) <= 5) {
    const exact = await byTablebase(fen, uci, deps);

    if (exact && !(q.target === 'mate' && exact.verdict !== 'wrong' && exact.after === 1)) return exact;
  }
  const root = await deps.search(fen);
  if (!root) return dud(uci);
  const drawn = chess.isStalemate() || chess.isInsufficientMaterial() || chess.isDrawByFiftyMoves();
  const next: Seen | null = drawn ? { cp: 0, mate: null, pv: [], bestMove: '' } : await deps.search(chess.fen());
  if (!next) return dud(uci);
  const best = root.bestMove === uci;
  const bestCp = scoreOf(root), playedCp = -scoreOf(next);
  const before = expectedPoints(bestCp, rating), after = best ? before : expectedPoints(playedCp, rating);
  const loss = Math.max(0, before - after);
  const wasMate = root.mate !== null && root.mate > 0, stillMate = next.mate !== null && next.mate < 0;
  let verdict = verdictOf(loss, best);
  let missedMate: number | undefined;
  if (!best && wasMate && stillMate) verdict = 'equal';
  else if (!best && wasMate && verdict !== 'wrong' && (q.target === 'mate' || root.mate! <= NEAR_MATE)) { verdict = 'playable'; missedMate = root.mate!; }
  return {
    verdict, equivalent: verdict === 'best' || verdict === 'equal', before, after, loss,
    bestUci: root.bestMove, playedCp, bestCp, lossCp: Math.max(0, bestCp - playedCp), played: uci, source: 'engine',
    ...(missedMate ? { missedMate } : {}),

    ...punishingReply(fen, uci, next),
  };
}

export const REPLY_NEAR = 0.05, REPLY_WRONG = 0.08, REPLY_HOLDS = 0.25;
export async function judgeReply(q: { fen: string; uci: string; rating?: Rating }): Promise<{ ok: boolean; single: boolean; best: string | null; unavailable?: boolean }> {
  const key = `r1|n${2 * JUDGE_NODES}|${fenKey(q.fen)}`;
  const hit = db.prepare('SELECT payload FROM engine_cache WHERE key = ?').get(key) as { payload: string } | undefined;
  let two: Array<[string, number]> | null = null;
  if (hit) { try { two = JSON.parse(hit.payload) as Array<[string, number]>; } catch {  } }
  if (!two) {
    const lines = await sharedPool().with((e) => e.evaluate(q.fen, { nodes: 2 * JUDGE_NODES, multipv: 2 }));
    two = lines.filter((l) => l.bestMove && l.bestMove !== '(none)').map((l) => [l.bestMove, scoreOf(l)]);
    if (!two.length) return { ok: true, single: false, best: null, unavailable: true };
    db.prepare('INSERT OR REPLACE INTO engine_cache (key, payload, created_ts) VALUES (?, ?, ?)').run(key, JSON.stringify(two), Date.now());
  }
  const at = (cp: number) => expectedPoints(cp, q.rating), best = two[0][0];
  const single = two.length > 1 && at(two[0][1]) >= REPLY_HOLDS && at(two[0][1]) - at(two[1][1]) > REPLY_NEAR;
  if (!single || q.uci === best) return { ok: true, single, best };

  const j = await judge({ fen: q.fen, uci: q.uci, rating: q.rating });
  return { ok: !!j.unavailable || j.loss === null || j.loss <= REPLY_WRONG, single, best };
}

export async function bestMove(fen: string, deps: JudgeDeps = LIVE): Promise<string | null> {
  if (men(fen) <= 5) {
    const tb = await deps.probe(fen).catch(() => null);
    if (tb?.moves?.length) {
      const v = tb.moves.map((m) => forMover(tbValue(m.category)) ?? -1);
      return tb.moves[v.indexOf(Math.max(...v))].uci;
    }
  }
  return (await deps.search(fen))?.bestMove ?? null;
}
