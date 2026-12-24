import { Chess, type Move } from 'chess.js';
import { decodeStored, encodeStored } from '../../shared/score';
import { MODEL } from '../../shared/parity/model';
import { expectedPoints, pointsLost, severityOf, type Rating } from '../../shared/parity/expected';
import { materialAfterLine } from '../../shared/chess/material';
import { parseClocks, parseTimeControl, thinkTimes } from '../analysis/clock';
import type {
  ClockReading, FocusFact, KeyMoment, KeyMoments, PlyInfo, ReviewContext, Side,
} from './types';

export const MOMENT_MIN_DROP = MODEL.lines.mistake;

export const GIFT_MIN = MODEL.miss.gift;
export const MAX_MINE = 3;
export const MAX_MISSED = 2;

export const MISSED_GIVEBACK = 0.5;
export const MISSED_MIN_LOSS = 0.05;

export interface GameRowLite {
  id: string;
  color: string;
  user_rating?: number | null;
  opp_rating?: number | null;
  result?: string | null;
  result_detail?: string | null;
  time_control?: string | null;
  eco?: string | null;
  opening_name?: string | null;
  pgn: string;
}
export interface EvalRowLite { ply: number; cp: number | null; best_move?: string | null; bestMove?: string | null }
export interface MistakeRowLite {
  ply: number;
  motifs?: string | string[] | null;
  best_line?: string | string[] | null;
  refute_line?: string | string[] | null;
}

export type ForcedLookup = (fen: string, uciLine: string[]) => number | null;

export interface ContextOptions {
  forced?: ForcedLookup;

  verified?: KeyMoments | null;

  focusPly?: number | null;
}

const parseJsonList = (v: string | string[] | null | undefined): string[] => {
  if (Array.isArray(v)) return v.map(String);
  if (!v) return [];
  try { const x = JSON.parse(v); return Array.isArray(x) ? x.map(String) : []; } catch { return []; }
};

const header = (pgn: string, tag: string): string | null => {
  const m = new RegExp(`\\[${tag}\\s+"([^"]*)"\\]`).exec(pgn);
  return m ? m[1] : null;
};

export function renderClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

export function hisExpected(cpWhite: number | null | undefined, user: Side, rating: Rating): number | null {
  if (cpWhite === null || cpWhite === undefined || !Number.isFinite(cpWhite)) return null;
  const cp = encodeStored(decodeStored(cpWhite));
  return expectedPoints(user === 'w' ? cp : -cp, rating);
}

export function uciToSans(fen: string, uci: string[]): string[] {
  const out: string[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return out; }
  for (const u of uci) {
    if (typeof u !== 'string' || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) break;
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}

export const moveNoOf = (ply: number) => Math.ceil(ply / 2);
export const moverOf = (ply: number, startTurn: Side = 'w'): Side => ((ply % 2 === 1) === (startTurn === 'w') ? 'w' : 'b');

export function numberLine(fen: string, sans: string[]): string {
  const parts = fen.split(' ');
  let moveNo = Number(parts[5] ?? 1) || 1;
  let turn: Side = parts[1] === 'b' ? 'b' : 'w';
  const out: string[] = [];
  sans.forEach((s, i) => {
    if (turn === 'w') out.push(`${moveNo}.${s}`);
    else out.push(i === 0 ? `${moveNo}...${s}` : s);
    if (turn === 'b') moveNo++;
    turn = turn === 'w' ? 'b' : 'w';
  });
  return out.join(' ');
}

export interface Variation {
  from: number;

  fenStart: string;

  omitted: number;
  sans: string[];
  ucis: string[];

  fenBefore: string;
  fenAfter: string;

  lastMover: Side;
}

export const VARIATION_MAX_MOVES = 40;

export const VARIATION_LINE_MAX = 600;

export function replayVariation(ctx: Pick<ReviewContext, 'startFen' | 'plies'>, from: number, ucis: readonly string[]): Variation {
  const n = ctx.plies.length;
  if (!Number.isInteger(from) || from < 0 || from > n) throw new Error(`ply must be 0 to ${n} for a line`);
  if (!ucis.length) throw new Error('the line has no moves');
  if (ucis.length > VARIATION_LINE_MAX) throw new Error(`a line can have at most ${VARIATION_LINE_MAX} moves`);
  const omitted = Math.max(0, ucis.length - VARIATION_MAX_MOVES);
  let fenStart = from === 0 ? ctx.startFen : ctx.plies[from - 1].fenAfter;
  const c = new Chess(fenStart);
  const sans: string[] = [];
  const out: string[] = [];
  let fenBefore = fenStart;
  let lastMover: Side = c.turn() as Side;
  for (const [i, raw] of ucis.entries()) {
    const u = String(raw).trim().toLowerCase();
    if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(u)) throw new Error(`${raw} is not a move`);
    fenBefore = c.fen();
    if (omitted && i === omitted) fenStart = fenBefore;
    lastMover = c.turn() as Side;
    let m;
    try { m = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { m = null; }
    if (!m) throw new Error(`${u} is not legal in the line`);
    if (i < omitted) continue;
    sans.push(m.san);
    out.push(m.from + m.to + (m.promotion ?? ''));
  }
  return { from, fenStart, omitted, sans, ucis: out, fenBefore, fenAfter: c.fen(), lastMover };
}

interface Built { plies: PlyInfo[]; startFen: string; series: Array<number | null>; clocks: ClockReading[] }

interface ParsedGame { hist: readonly Move[]; startFen: string }
const histories = new Map<string, ParsedGame>();
export function parseReviewGame(pgn: string): ParsedGame {
  const hit = histories.get(pgn);
  if (hit) {
    histories.delete(pgn);
    histories.set(pgn, hit);
    return hit;
  }
  const c = new Chess();
  c.loadPgn(pgn);
  const hist = c.history({ verbose: true });
  const parsed = { hist, startFen: hist[0]?.before ?? c.fen() };
  if (hist.length <= 500 && pgn.length <= 64_000) {
    histories.set(pgn, parsed);
    if (histories.size > 64) histories.delete(histories.keys().next().value!);
  }
  return parsed;
}

function buildPlies(game: GameRowLite, evals: EvalRowLite[], user: Side, ratings: Record<Side, number | null>): Built {
  const his = ratings[user];
  const { hist, startFen } = parseReviewGame(game.pgn);
  const startTurn: Side = startFen.split(' ')[1] === 'b' ? 'b' : 'w';
  const byPly = new Map<number, EvalRowLite>(evals.map((e) => [e.ply, e]));
  const tc = parseTimeControl(game.time_control ?? '');
  const clocksRaw = parseClocks(game.pgn);
  const thinks = tc ? thinkTimes(clocksRaw, tc.base, tc.inc) : [];
  const series: Array<number | null> = [];
  const plies: PlyInfo[] = [];
  const clocks: ClockReading[] = [];
  for (let i = 0; i < hist.length; i++) {
    const ply = i + 1;
    const h = hist[i];
    const mover = moverOf(ply, startTurn);
    const row = byPly.get(ply);
    const next = byPly.get(ply + 1);
    const esB = hisExpected(row?.cp, user, his);
    const esA = hisExpected(next?.cp, user, his);
    series.push(esB);
    const uci = h.from + h.to + (h.promotion ?? '');
    const bestUci = (row?.best_move ?? row?.bestMove ?? '') || null;
    let cls: string | null = null;
    if (esB !== null && esA !== null) {
      const sign = mover === 'w' ? 1 : -1;
      cls = bestUci && bestUci === uci ? 'best' : severityOf(pointsLost(sign * row!.cp!, sign * next!.cp!, ratings[mover]));
    }
    const clock = clocksRaw[i] ?? null;
    const think = thinks[i]?.think ?? null;
    plies.push({
      ply, moveNo: Number(h.before.split(' ')[5]) || moveNoOf(ply), mover, isUser: mover === user,
      san: h.san, uci, fenBefore: h.before, fenAfter: h.after,
      clock, think: think === null ? null : Math.round(think * 10) / 10,
      esBefore: esB, esAfter: esA, bestUci, cls,
    });
    if (clock !== null) clocks.push({ ply, side: mover, seconds: Math.round(clock), rendered: renderClock(clock), think: think === null ? null : Math.round(think) });
  }
  series.push(hisExpected(byPly.get(hist.length + 1)?.cp, user, his));
  return { plies, startFen, series, clocks };
}

function clampForced(n: number | null | undefined, len: number): number {
  if (!len) return 0;
  if (n === null || n === undefined || !Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(len, Math.floor(n)));
}

function momentFrom(p: PlyInfo, kind: KeyMoment['kind'], drop: number, mistakes: Map<number, MistakeRowLite>, evalsByPly: Map<number, EvalRowLite>, forced?: ForcedLookup): KeyMoment {
  const m = mistakes.get(p.ply);
  const bestUciLine = parseJsonList(m?.best_line);
  const bestLineUci = bestUciLine.length ? bestUciLine : p.bestUci ? [p.bestUci] : [];
  const bestLine = uciToSans(p.fenBefore, bestLineUci);
  const refUci = parseJsonList(m?.refute_line);
  const nextBest = evalsByPly.get(p.ply + 1)?.best_move ?? evalsByPly.get(p.ply + 1)?.bestMove ?? '';
  const refLineUci = refUci.length ? refUci : nextBest ? [nextBest] : [];
  const refutation = uciToSans(p.fenAfter, refLineUci);
  const bestForced = clampForced(forced?.(p.fenBefore, bestLineUci.slice(0, bestLine.length)), bestLine.length);
  const refutationForced = clampForced(forced?.(p.fenAfter, refLineUci.slice(0, refutation.length)), refutation.length);
  const mat = materialAfterLine(p.fenBefore, [p.san, ...refutation.slice(0, refutationForced)], { quiesce: true });
  return {
    ply: p.ply, kind, moveNo: p.moveNo, san: p.san, fenBefore: p.fenBefore, fenAfter: p.fenAfter,
    esBefore: p.esBefore ?? 0, esAfter: p.esAfter ?? 0, drop: Math.round(drop * 1000) / 1000,
    bestSan: bestLine[0] ?? null, bestLine, bestForced, refutation, refutationForced,
    materialDelta: mat.legal ? mat.delta : 0,
    tags: parseJsonList(m?.motifs),
    verified: false, depth: 0,
  };
}

export interface MomentInput {
  plies: PlyInfo[];
  evals: EvalRowLite[];
  mistakes: MistakeRowLite[];
  forced?: ForcedLookup;
}

export function candidateMoments(input: MomentInput): KeyMoment[] {
  const { plies, forced } = input;
  const mistakes = new Map(input.mistakes.map((m) => [m.ply, m]));
  const evalsByPly = new Map(input.evals.map((e) => [e.ply, e]));
  const mine: Array<{ p: PlyInfo; drop: number }> = [];
  for (const p of plies) {
    if (!p.isUser || p.esBefore === null || p.esAfter === null) continue;

    if (p.bestUci && p.bestUci === p.uci) continue;
    const drop = p.esBefore - p.esAfter;
    if (drop >= MOMENT_MIN_DROP) mine.push({ p, drop });
  }
  mine.sort((a, b) => b.drop - a.drop || a.p.ply - b.p.ply);
  const chosenMine = mine.slice(0, MAX_MINE);
  const taken = new Set(chosenMine.map((x) => x.p.ply));
  const missed: Array<{ p: PlyInfo; drop: number }> = [];
  for (let i = 0; i + 1 < plies.length; i++) {
    const opp = plies[i];
    const reply = plies[i + 1];
    if (opp.isUser || !reply.isUser || taken.has(reply.ply)) continue;
    if (opp.esBefore === null || opp.esAfter === null || reply.esBefore === null || reply.esAfter === null) continue;
    const gain = opp.esAfter - opp.esBefore;
    if (gain < GIFT_MIN) continue;
    if (reply.bestUci && reply.bestUci === reply.uci) continue;
    const lost = reply.esBefore - reply.esAfter;
    if (lost >= Math.max(MISSED_MIN_LOSS, gain * MISSED_GIVEBACK)) missed.push({ p: reply, drop: lost });
  }
  missed.sort((a, b) => b.drop - a.drop || a.p.ply - b.p.ply);
  const out = [
    ...chosenMine.map((x) => momentFrom(x.p, 'mine', x.drop, mistakes, evalsByPly, forced)),
    ...missed.slice(0, MAX_MISSED).map((x) => momentFrom(x.p, 'missed', x.drop, mistakes, evalsByPly, forced)),
  ];
  return out.sort((a, b) => a.ply - b.ply);
}

function focusFacts(plies: PlyInfo[], moments: KeyMoment[], focusPly: number | null | undefined): FocusFact[] {
  const out: FocusFact[] = [];
  const add = (p: PlyInfo, kind: FocusFact['kind'], m: KeyMoment | null) => {
    const fields: Record<string, number> = { ply: p.ply, moveNo: p.moveNo };
    if (p.think !== null) fields.think = Math.round(p.think);
    if (p.clock !== null) fields.clock = Math.round(p.clock);

    if (m && m.verified) {
      fields.esBefore = Math.round(m.esBefore * 100);
      fields.esAfter = Math.round(m.esAfter * 100);
      fields.drop = Math.round(m.drop * 100);
      fields.materialDelta = m.materialDelta;
      fields.depth = m.depth;
    }
    out.push({ id: `p${out.length + 1}`, ply: p.ply, moveNo: p.moveNo, mover: p.mover, san: p.san, kind, fields, verified: !!m?.verified, depth: m?.depth ?? 0 });
  };
  const byPly = new Map(plies.map((p) => [p.ply, p]));
  for (const m of moments) { const p = byPly.get(m.ply); if (p) add(p, m.kind, m); }
  if (focusPly && !moments.some((m) => m.ply === focusPly)) { const p = byPly.get(focusPly); if (p) add(p, 'focus', null); }
  return out;
}

export function movetextWithClocks(plies: PlyInfo[]): string {
  return plies.map((p) => {
    const num = p.mover === 'w' ? `${p.moveNo}.` : p.ply === 1 ? `${p.moveNo}...` : '';
    return `${num}${p.san}${p.clock !== null ? ` [${renderClock(p.clock)}]` : ''}`;
  }).join(' ');
}

export function buildReviewContext(game: GameRowLite, evals: EvalRowLite[], mistakes: MistakeRowLite[], opts: ContextOptions = {}): ReviewContext {
  const user: Side = game.color === 'black' ? 'b' : 'w';
  const his = game.user_rating ?? null, theirs = game.opp_rating ?? null;
  const ratings = user === 'w' ? { w: his, b: theirs } : { w: theirs, b: his };
  const { plies, startFen, series, clocks } = buildPlies(game, evals, user, ratings);
  const keyMoments: KeyMoments = opts.verified?.verified
    ? { moments: opts.verified.moments, verified: true }
    : { moments: candidateMoments({ plies, evals, mistakes, forced: opts.forced }), verified: false };
  return {
    gameId: game.id, userColor: user, ratings,
    white: header(game.pgn, 'White') ?? 'White', black: header(game.pgn, 'Black') ?? 'Black',
    result: game.result ?? header(game.pgn, 'Result') ?? '*', resultDetail: game.result_detail ?? null,
    timeControl: game.time_control ?? header(game.pgn, 'TimeControl'),
    eco: game.eco ?? header(game.pgn, 'ECO'), openingName: game.opening_name ?? null,
    startFen, plies, series, clocks, keyMoments,
    focus: focusFacts(plies, keyMoments.moments, opts.focusPly),
    movetext: movetextWithClocks(plies),
  };
}

export type KeyMomentSource = (gameId: string) => KeyMoments | null;
let source: KeyMomentSource | null = null;
export function setKeyMomentSource(fn: KeyMomentSource | null): void { source = fn; }

export function keyMoments(gameId: string, from: KeyMomentSource | null = source): KeyMoments {
  if (!from) throw new Error('keyMoments: no source registered (import server/review/prewarm first)');
  return from(gameId) ?? { moments: [], verified: false };
}
