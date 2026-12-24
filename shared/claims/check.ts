import { Chess } from 'chess.js';
import { attacksFrom } from './geometry';
import { normalizeSan, type MoveToken, type MoveRun } from './tokens';
import { OPENING_SYNONYMS, canonOpening, type Claim } from './extract';
import { build, other, nullMoveFen, VALUE, type AttackGraph, type Color, type PieceType } from '../chess/attackgraph';
import { hanging as hangingMen } from '../chess/see';
import { materialBalance, materialAfterLine } from '../chess/material';
import { judgeEval, type EvalBand, type EvalEvidence, type Verdict } from './evalBands';
import { expectedPoints } from '../parity/expected';

export function holdsOn(claim: Claim, c: Chess): boolean {
  switch (claim.kind) {
    case 'piece-existence': {
      const sq = claim.subject!.square!;
      const p = c.get(sq as never) as { type: string } | undefined;
      return !!p && p.type === claim.subject!.type;
    }
    case 'geometry': {
      const from = claim.subject!.square!;
      const p = c.get(from as never) as { type: string } | undefined;
      if (!p || p.type !== claim.subject!.type) return true;
      return attacksFrom(c, from).has(claim.target![0]);
    }
    case 'move-attack': {
      const t = new Chess(c.fen());
      let mv;
      try { mv = t.move(claim.subject!.san!); } catch { return true; }
      if (!mv) return true;
      return attacksFrom(t, mv.to).has(claim.target![0]);
    }
    case 'check': {

      if (c.moveNumber() !== claim.subject!.moveNo) return true;
      const t = new Chess(c.fen());
      let mv;

      try { mv = t.move(claim.subject!.san!); } catch { return true; }
      if (!mv) return true;
      return t.isCheck() || t.isCheckmate();
    }
    default:
      return true;
  }
}

export function legacyEvalTruth(
  cl: { kind: 'winning' | 'equal' | 'drawn' | 'better'; side: 'white' | 'black' | null },
  fen: string, tb: string | null, cp: number | null,
): string | null {
  let truth: string | null = null;
  if (tb) {

    const stmWhite = fen.split(' ')[1] === 'w';
    const winner = tb === 'win' || tb === 'cursed-win' ? (stmWhite ? 'white' : 'black')
      : tb === 'loss' || tb === 'blessed-loss' ? (stmWhite ? 'black' : 'white') : null;
    const isDraw = tb === 'draw';
    if (cl.kind === 'winning' && cl.side && winner !== cl.side) truth = `tablebase says ${isDraw ? 'draw' : winner ? winner + ' wins' : tb}`;
    if ((cl.kind === 'equal' || cl.kind === 'drawn') && !isDraw && winner) truth = `tablebase says ${winner} wins`;
  } else if (cp !== null) {
    const WIN = 250, EQ = 90;
    if (cl.kind === 'winning' && cl.side === 'white' && cp < WIN) truth = `engine ${(cp / 100).toFixed(1)}`;
    if (cl.kind === 'winning' && cl.side === 'black' && cp > -WIN) truth = `engine ${(cp / 100).toFixed(1)}`;
    if ((cl.kind === 'equal' || cl.kind === 'drawn') && Math.abs(cp) > 3 * EQ) truth = `engine ${(cp / 100).toFixed(1)}`;
    if (cl.kind === 'better' && cl.side === 'white' && cp < -EQ) truth = `engine ${(cp / 100).toFixed(1)}`;
    if (cl.kind === 'better' && cl.side === 'black' && cp > EQ) truth = `engine ${(cp / 100).toFixed(1)}`;
  }
  return truth;
}

export type ToolScore =
  | { k: 'cp'; cp: number }
  | { k: 'mate'; n: number; sign: 1 | -1 }
  | { k: 'tb'; wdl: -2 | -1 | 0 | 1 | 2 };

export interface ToolLine {
  id: string;
  fromFen: string;
  startMoveNo: number;
  startColor: Color;
  sans: string[];

  forcedPrefix: number;
  score: ToolScore;
  budget: { depth?: number; [k: string]: unknown };
}

export type Fact =
  | { id: string; type: 'eval'; fen: string; lineId?: string; score: ToolScore; whiteCp: number | null; depth: number; men?: number }
  | { id: string; type: 'motifs'; lineId?: string; ply?: number; fen?: string; tags: string[] }
  | { id: string; type: 'threats'; fen: string; mates: Record<Color, string[] | null>; hanging: Array<{ square: string; color: Color }> }
  | { id: string; type: 'clock'; ply: number; side: Color; seconds: number; rendered: string }
  | { id: string; type: 'opening'; name: string; eco?: string; source: 'header' | 'master_games' }

  | { id: string; type: 'history'; key: string; text: string; values?: Record<string, number>; unit?: string }
  | { id: string; type: 'tb'; fen: string; wdl: -2 | -1 | 0 | 1 | 2; dtz: number | null };

export interface ClaimGame { id?: string; san: string[]; white?: string; black?: string; startFen?: string }
export interface ClaimAbout { fen: string; ply?: number; fens?: string[]; call?: string }

export interface ClaimContext {

  ratings?: Array<number | null>;

  userColor: Color;

  lesson?: boolean;
  gameLine?: ClaimGame | null;

  about?: ClaimAbout | null;
  lines: ToolLine[];
  facts: Fact[];
}

export interface ClaimResult {
  verdict: Verdict; reason: string; oracle: string;

  pre?: true;
}

export interface PlacedToken {
  token: MoveToken;

  san: string;
  fenBefore: string;
  fenAfter: string;
  from: string; to: string;
  piece: PieceType; color: Color;
  captured?: string; promotion?: string;
  isCheck: boolean; isMate: boolean;

  gamePly: number | null;
  lineId: string | null;
}

export interface PlacedRun {
  start: number; end: number;
  startFen: string; endFen: string;
  sans: string[];
  lineId: string | null;

  lineEnd: number | null;
  gameMatch: boolean;
}

export interface SentenceState {
  runs: PlacedRun[];
  tokens: PlacedToken[];
  lineIds: Set<string>;

  hasBoardRef: boolean;
}

export function newSentenceState(sentence: string): SentenceState {
  return {
    runs: [], tokens: [], lineIds: new Set(),
    hasBoardRef: /(?<![A-Za-z0-9])[a-h][1-8](?![A-Za-z0-9])/.test(sentence) || /\bO-O\b|\b0-0\b/.test(sentence),
  };
}

const posKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');
const turnOf = (fen: string): Color => (fen.split(' ')[1] === 'b' ? 'b' : 'w');
const plyIndex = (moveNo: number, color: Color) => (moveNo - 1) * 2 + (color === 'b' ? 1 : 0);
const plyIndexOfFen = (fen: string) => {
  const p = fen.split(' ');
  return plyIndex(Number(p[5] ?? 1) || 1, p[1] === 'b' ? 'b' : 'w');
};
const menOf = (fen: string) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
const bareSan = (s: string) => normalizeSan(s).replace(/[+#]/g, '');
const SIDE = (c: Color) => (c === 'w' ? 'White' : 'Black');
const WORD: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

function looseKey(san: string): string {
  const s = bareSan(san);
  if (/^O-O(-O)?$/.test(s)) return s;
  const dest = s.match(/[a-h][1-8]/g);
  return `${/^[KQRBN]/.test(s) ? s[0] : 'P'}${dest ? dest[dest.length - 1] : s}`;
}

const graphs = new Map<string, AttackGraph>();
export function graphOf(fen: string): AttackGraph {
  let g = graphs.get(fen);
  if (!g) {
    if (graphs.size > 400) graphs.clear();
    g = build(fen);
    graphs.set(fen, g);
  }
  return g;
}

const gameMemo = new WeakMap<object, string[]>();

export function gameFens(ctx: ClaimContext): string[] | null {
  const g = ctx.gameLine;
  if (!g?.san?.length) return null;
  let fens = gameMemo.get(g);
  if (!fens) {
    fens = [];
    try {
      const c = g.startFen ? new Chess(g.startFen) : new Chess();
      fens.push(c.fen());
      for (const s of g.san) { try { c.move(s); } catch { break; } fens.push(c.fen()); }
    } catch {  }
    gameMemo.set(g, fens);
  }
  return fens.length ? fens : null;
}

const lineMemo = new WeakMap<object, string[]>();

function linePositions(l: ToolLine): string[] {
  let ps = lineMemo.get(l);
  if (!ps) {
    ps = [];
    try {
      const c = new Chess(l.fromFen);
      ps.push(c.fen());
      for (const s of l.sans) { try { c.move(s); } catch { break; } ps.push(c.fen()); }
    } catch {  }
    lineMemo.set(l, ps);
  }
  return ps;
}

function aboutFens(ctx: ClaimContext): string[] {
  const out: string[] = [];
  if (ctx.about?.fen) out.push(ctx.about.fen);
  for (const f of ctx.about?.fens ?? []) if (f && !out.includes(f)) out.push(f);
  return out;
}

function boardsBefore(ctx: ClaimContext, st: SentenceState | undefined, at: number): string[] {
  const out: string[] = [];
  for (const r of [...(st?.runs ?? [])].reverse()) if (r.end <= at && !out.includes(r.endFen)) out.push(r.endFen);
  for (const f of aboutFens(ctx)) if (!out.includes(f)) out.push(f);
  return out;
}

function boardAt(ctx: ClaimContext, st: SentenceState | undefined, at: number): { fen: string; run: PlacedRun | null } | null {
  const runs = (st?.runs ?? []).filter((r) => r.end <= at);
  if (runs.length) return { fen: runs[runs.length - 1].endFen, run: runs[runs.length - 1] };
  const f = aboutFens(ctx)[0];
  return f ? { fen: f, run: null } : null;
}

const pass = (reason: string, oracle: string): ClaimResult => ({ verdict: 'pass', reason, oracle });
const fail = (reason: string, oracle: string): ClaimResult => ({ verdict: 'fail', reason, oracle });
const unknown = (reason: string, oracle = 'none'): ClaimResult => ({ verdict: 'unknown', reason, oracle });
const failPre = (reason: string, oracle: string): ClaimResult => ({ verdict: 'fail', reason, oracle, pre: true });

interface Cand { fen: string; where: 'game' | 'about' | 'reached' | 'line'; gameIdx?: number; line?: ToolLine; offset?: number }
interface Step { san: string; fenBefore: string; fenAfter: string; mv: { from: string; to: string; piece: string; color: string; captured?: string; promotion?: string }; isCheck: boolean; isMate: boolean; token: MoveToken }

function replayTokens(fen: string, tokens: MoveToken[]): { ok: boolean; steps: Step[]; why: string } {
  const steps: Step[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return { ok: false, steps, why: 'bad position' }; }
  for (const t of tokens) {
    const before = c.fen();
    const [, turn, , , , full] = before.split(' ');
    if (t.moveNo != null && t.color && (Number(full) !== t.moveNo || turn !== t.color)) {
      return { ok: false, steps, why: `${t.raw}: the position there is move ${full} with ${turn === 'w' ? 'White' : 'Black'} to play` };
    }
    let mv;
    try { mv = c.move(t.san); } catch { return { ok: false, steps, why: `${t.raw} is not a legal move there` }; }
    steps.push({
      san: mv.san.replace(/[+#]$/, ''), fenBefore: before, fenAfter: c.fen(),
      mv: { from: mv.from, to: mv.to, piece: mv.piece, color: mv.color, captured: mv.captured, promotion: mv.promotion },
      isCheck: c.isCheck(), isMate: c.isCheckmate(), token: t,
    });
    if (t.suffix === '#' && !c.isCheckmate()) return { ok: false, steps, why: `${t.raw} claims mate and it is not mate` };
    if (t.suffix === '+' && !c.isCheck()) return { ok: false, steps, why: `${t.raw} claims check and it is not check` };
  }
  return { ok: true, steps, why: '' };
}

function matchGame(ctx: ClaimContext, startFen: string, sans: string[], hint?: number): number | null {
  const gf = gameFens(ctx);
  const g = ctx.gameLine;
  if (!gf || !g) return null;
  const key = posKey(startFen);
  const idxs = hint !== undefined ? [hint] : gf.map((_, i) => i);
  for (const i of idxs) {
    if (!gf[i] || posKey(gf[i]) !== key) continue;
    if (sans.every((s, k) => g.san[i + k] !== undefined && bareSan(g.san[i + k]) === s)) return i;
  }
  return null;
}
function matchLine(ctx: ClaimContext, startFen: string, sans: string[]): { line: ToolLine; offset: number } | null {
  const key = posKey(startFen);
  for (const l of ctx.lines) {
    const ps = linePositions(l);
    for (let off = 0; off < ps.length - 1; off++) {
      if (posKey(ps[off]) !== key) continue;
      if (sans.every((s, k) => l.sans[off + k] !== undefined && bareSan(l.sans[off + k]) === s)) return { line: l, offset: off };
    }
  }
  return null;
}

export interface Placement {
  ok: boolean;

  nowhere: boolean;
  why: string;
  where: Cand['where'] | null;
  gameMatch: boolean;
  line: { line: ToolLine; offset: number } | null;
  steps: PlacedToken[];
  startFen: string | null;
}

export function placeRun(run: MoveRun, ctx: ClaimContext, st?: SentenceState): Placement {
  const first = run.tokens[0];
  const cands: Cand[] = [];
  const gf = gameFens(ctx);
  const reached = [...(st?.runs ?? [])].reverse().filter((r) => r.end <= run.start).map((r) => r.endFen);
  const abouts = aboutFens(ctx);
  if (first.moveNo != null && first.color) {
    const want = plyIndex(first.moveNo, first.color);
    if (gf) {
      const i = want - plyIndexOfFen(gf[0]);
      if (i >= 0 && i < gf.length) cands.push({ fen: gf[i], where: 'game', gameIdx: i });
    }
    for (const f of reached) if (plyIndexOfFen(f) === want) cands.push({ fen: f, where: 'reached' });
    for (const f of abouts) if (plyIndexOfFen(f) === want) cands.push({ fen: f, where: 'about' });
    for (const l of ctx.lines) {
      const off = want - plyIndex(l.startMoveNo, l.startColor);
      const ps = linePositions(l);
      if (off >= 0 && off < ps.length - 1) cands.push({ fen: ps[off], where: 'line', line: l, offset: off });
    }
  } else {
    for (const f of reached) cands.push({ fen: f, where: 'reached' });
    for (const f of abouts) cands.push({ fen: f, where: 'about' });
    const lk = looseKey(first.san);

    const own = ctx.lesson && abouts.length ? new Set([...abouts, ...reached].map(posKey)) : null;
    for (const l of ctx.lines) {
      const ps = linePositions(l);
      for (let off = 0; off < ps.length - 1; off++) {
        if (looseKey(l.sans[off]) !== lk) continue;
        if (own && !own.has(posKey(ps[off]))) continue;
        cands.push({ fen: ps[off], where: 'line', line: l, offset: off });
      }
    }
  }
  if (!cands.length) {
    return { ok: false, nowhere: true, why: `no known position for ${first.raw}`, where: null, gameMatch: false, line: null, steps: [], startFen: null };
  }
  let best: { cand: Cand; steps: Step[]; game: number | null; line: { line: ToolLine; offset: number } | null; rank: number } | null = null;
  let why = '';
  for (const cand of cands) {
    const r = replayTokens(cand.fen, run.tokens);
    if (!r.ok) { why ||= r.why; continue; }
    const sans = r.steps.map((s) => s.san);
    if (cand.where === 'line') {

      if (!sans.every((s, k) => cand.line!.sans[cand.offset! + k] !== undefined && bareSan(cand.line!.sans[cand.offset! + k]) === s)) {
        why ||= `${run.raw} leaves the engine line`;
        continue;
      }
    }
    const game = matchGame(ctx, cand.fen, sans, cand.where === 'game' ? cand.gameIdx : undefined) ?? (cand.where === 'game' ? null : matchGame(ctx, cand.fen, sans));
    const line = cand.where === 'line' ? { line: cand.line!, offset: cand.offset! } : matchLine(ctx, cand.fen, sans);
    const rank = game !== null ? 3 : line ? 2 : 1;
    if (!best || rank > best.rank) best = { cand, steps: r.steps, game, line, rank };
    if (rank === 3) break;
  }
  if (!best) return { ok: false, nowhere: false, why: why || `${run.raw} does not replay`, where: null, gameMatch: false, line: null, steps: [], startFen: null };
  const steps: PlacedToken[] = best.steps.map((s, k) => ({
    token: s.token, san: s.san, fenBefore: s.fenBefore, fenAfter: s.fenAfter,
    from: s.mv.from, to: s.mv.to, piece: s.mv.piece as PieceType, color: s.mv.color as Color,
    captured: s.mv.captured, promotion: s.mv.promotion, isCheck: s.isCheck, isMate: s.isMate,
    gamePly: best!.game !== null ? best!.game + k + 1 : null,
    lineId: best!.line ? best!.line.line.id : null,
  }));
  return { ok: true, nowhere: false, why: '', where: best.cand.where, gameMatch: best.game !== null, line: best.line, steps, startFen: best.cand.fen };
}

function recordRun(st: SentenceState | undefined, run: MoveRun, pl: Placement): void {
  if (!st || !pl.ok || !pl.startFen) return;
  st.tokens.push(...pl.steps);
  if (pl.line) st.lineIds.add(pl.line.line.id);
  st.runs.push({
    start: run.start, end: run.end, startFen: pl.startFen, endFen: pl.steps[pl.steps.length - 1].fenAfter,
    sans: pl.steps.map((s) => s.san), lineId: pl.line?.line.id ?? null,
    lineEnd: pl.line ? pl.line.offset + pl.steps.length : null, gameMatch: pl.gameMatch,
  });
}

function tokenFor(claim: Claim, ctx: ClaimContext, st: SentenceState | undefined): PlacedToken | null {
  const s = claim.subject;
  if (!s?.san) return null;
  const want = bareSan(s.san);

  const at = claim.detail?.moveAt as number | undefined;
  const tok = (st?.tokens ?? []).find((t) => (at !== undefined ? t.token.start === at : t.token.start >= claim.span[0] && t.token.start < claim.span[1]) && (bareSan(t.token.san) === want || looseKey(t.token.san) === looseKey(want)));
  if (tok) return tok;
  const mt: MoveToken = { raw: s.san, san: want, suffix: '', nag: '', moveNo: s.moveNo ?? null, color: s.moveColor ?? null, start: claim.span[0], end: claim.span[0] + s.san.length, bare: false };
  const pl = placeRun({ tokens: [mt], moves: [want], raw: s.san, start: mt.start, end: mt.end }, ctx, st);
  return pl.ok ? pl.steps[0] : null;
}

type Rel = { ok: true; why: string } | { ok: false; why: string; absent?: boolean };

function pieceAt(fen: string, sq: string) { return graphOf(fen).squares[sq]?.piece ?? null; }

function subjectHere(fen: string, sq: string, type?: PieceType, color?: Color | null): Rel {
  const p = pieceAt(fen, sq);
  if (!p) return { ok: false, why: `no piece on ${sq}`, absent: true };
  if (type && p.type !== type) return { ok: false, why: `the man on ${sq} is a ${WORD[p.type]}, not a ${WORD[type]}`, absent: true };
  if (color && p.color !== color) return { ok: false, why: `the ${WORD[p.type]} on ${sq} is ${SIDE(p.color)}'s`, absent: true };
  return { ok: true, why: '' };
}

const DEFEND_VERB = /^(defend|protect|guard)/i;
const ATTACK_VERB = /^(attack|hit)/i;

function attackRel(fen: string, from: string, target: string, detail: Record<string, unknown> | undefined): Rel {
  const g = graphOf(fen);
  const p = g.squares[from]?.piece;
  if (!p) return { ok: false, why: `no piece on ${from}`, absent: true };
  const verb = String(detail?.verb ?? '');
  const xray = /x-?ray/i.test(verb);
  const direct = g.attackers(target, p.color).some((a) => a.from === from);
  const through = xray && g.squares[target]?.xrays[p.color].some((a) => a.from === from);
  if (!direct && !through) return { ok: false, why: `the ${WORD[p.type]} on ${from} does not reach ${target}` };
  const tp = g.squares[target]?.piece ?? null;
  const tType = detail?.targetType as PieceType | undefined;
  const tColor = detail?.targetColor as Color | null | undefined;
  if (tType && (!tp || tp.type !== tType)) return { ok: false, why: `there is no ${WORD[tType]} on ${target}` };
  if (tColor && tp && tp.color !== tColor) return { ok: false, why: `the man on ${target} is ${SIDE(tp.color)}'s` };
  if (tp && DEFEND_VERB.test(verb) && tp.color !== p.color) return { ok: false, why: `${target} holds an enemy man: that is an attack, not a defence` };
  if (tp && ATTACK_VERB.test(verb) && tp.color === p.color) return { ok: false, why: `${target} holds its own man: that is a defence, not an attack` };
  return { ok: true, why: `the ${WORD[p.type]} on ${from} ${xray && !direct ? 'x-rays' : 'reaches'} ${target}` };
}

function skewerOn(fen: string, by: string, front: string): boolean {
  const g = graphOf(fen);
  const s = g.squares[by]?.piece, f = g.squares[front]?.piece;
  if (!s || !f || s.color === f.color || f.type === 'p') return false;
  if (!g.attackers(front, s.color).some((a) => a.from === by)) return false;
  const df = Math.sign(front.charCodeAt(0) - by.charCodeAt(0)), dr = Math.sign(Number(front[1]) - Number(by[1]));
  let file = front.charCodeAt(0) - 97 + df, rank = Number(front[1]) - 1 + dr;
  while (file >= 0 && file < 8 && rank >= 0 && rank < 8) {
    const sq = `${String.fromCharCode(97 + file)}${rank + 1}`;
    const b = g.squares[sq].piece;
    if (b) return b.color === f.color && (f.type === 'k' || VALUE[b.type] < VALUE[f.type]);
    file += df; rank += dr;
  }
  return false;
}

function forkWorthy(fen: string, from: string, target: string): boolean {
  const g = graphOf(fen);
  const p = g.squares[from]?.piece, tp = g.squares[target]?.piece;
  if (!p || !tp || tp.color === p.color) return false;
  if (!g.attackers(target, p.color).some((a) => a.from === from)) return false;
  return tp.type === 'k' || VALUE[tp.type] > VALUE[p.type] || g.defenders(target).length === 0 || tp.type === 'q' || tp.type === 'r';
}

function forkTargets(fen: string, from: string): string[] {
  const g = graphOf(fen);
  return g.attacks(from).filter((t) => forkWorthy(fen, from, t));
}

interface Ev { ev: EvalEvidence; mate: { winner: Color; n: number | null } | null; tb: boolean }

function evidenceAt(fen: string, ctx: ClaimContext): Ev[] {
  const key = posKey(fen);
  const stm = turnOf(fen);
  const men = menOf(fen);
  const out: Ev[] = [];
  const fromScore = (score: ToolScore, pov: Color, depth: number, source: string, whiteCp?: number | null, mateN = true): Ev => {
    if (score.k === 'tb') return { ev: { tbWhite: (pov === 'w' ? score.wdl : -score.wdl) as EvalEvidence['tbWhite'], depth, men, source }, mate: null, tb: true };
    if (score.k === 'mate') {
      const winner = score.sign > 0 ? pov : other(pov);
      return { ev: { mateFor: winner === 'w' ? 1 : -1, depth, men, source }, mate: { winner, n: mateN ? score.n : null }, tb: false };
    }
    return { ev: { whiteCp: whiteCp ?? (pov === 'w' ? score.cp : -score.cp), depth, men, source }, mate: null, tb: false };
  };
  for (const f of ctx.facts) {
    if (f.type === 'tb' && posKey(f.fen) === key) out.push({ ev: { tbWhite: (stm === 'w' ? f.wdl : -f.wdl) as EvalEvidence['tbWhite'], depth: 99, men, source: `tablebase ${f.id}` }, mate: null, tb: true });
  }
  for (const f of ctx.facts) {
    if (f.type === 'eval' && posKey(f.fen) === key) out.push(fromScore(f.score, stm, f.depth, `eval ${f.id}`, f.score.k === 'cp' ? f.whiteCp : null));
  }

  const here = ctx.lines.filter((l) => posKey(l.fromFen) === key);
  if (here.length) {
    const rank = (l: ToolLine) => (l.score.k === 'mate' ? (l.score.sign > 0 ? 1e6 - l.score.n : -1e6 + l.score.n) : l.score.k === 'tb' ? l.score.wdl * 1e5 : l.score.cp);
    const top = [...here].sort((a, b) => (b.budget.depth ?? 0) - (a.budget.depth ?? 0) || rank(b) - rank(a))[0];
    out.push(fromScore(top.score, turnOf(top.fromFen), top.budget.depth ?? 0, `line ${top.id}`));
  }

  for (const l of ctx.lines) {
    const ps = linePositions(l);
    for (let off = 1; off < ps.length; off++) {
      if (posKey(ps[off]) !== key) continue;
      out.push(fromScore(l.score, turnOf(l.fromFen), Math.max(0, (l.budget.depth ?? 0) - off), `line ${l.id} after ${off} plies`, undefined, false));
      break;
    }
  }
  return out.sort((a, b) => Number(b.tb) - Number(a.tb) || (b.ev.depth ?? 0) - (a.ev.depth ?? 0));
}

export const NEGATABLE = new Set(['attack', 'pin', 'fork', 'hang', 'check', 'threat', 'mate', 'eval', 'motif', 'static-geometry']);

export function checkClaim(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  switch (claim.kind) {
    case 'move': return checkMove(claim, ctx, st);
    case 'piece-existence': {
      const s = claim.subject!;
      const boards = boardsBefore(ctx, st, claim.span[0]);
      if (!boards.length) return unknown('no position to look at');
      for (const b of boards) if (subjectHere(b, s.square!, s.type, s.color).ok) return pass(`a ${WORD[s.type!]} stands on ${s.square}`, 'board');
      return failPre(subjectHere(boards[0], s.square!, s.type, s.color).why, 'board');
    }
    case 'attack': {
      const t = claim.target![0];
      if (claim.subject?.san) {
        const tok = tokenFor(claim, ctx, st);
        if (!tok) return failPre(`${claim.subject.san} cannot be played where the sentence puts it`, 'chess.js');
        const r = attackRel(tok.fenAfter, tok.to, t, claim.detail);
        return r.ok ? pass(`after ${tok.san}, ${r.why}`, 'attack graph') : fail(`after ${tok.san}, ${r.why}`, 'attack graph');
      }
      const s = claim.subject!;
      const boards = boardsBefore(ctx, st, claim.span[0]);
      if (!boards.length) return unknown('no position to look at');
      let why = '', present = false;
      for (const b of boards) {
        const here = subjectHere(b, s.square!, s.type, s.color);
        if (!here.ok) { why ||= here.why; continue; }
        present = true;
        const r = attackRel(b, s.square!, t, claim.detail);
        if (r.ok) return pass(r.why, 'attack graph');
        why = r.why;
      }
      return present ? fail(why, 'attack graph') : failPre(why, 'board');
    }
    case 'pin': return checkPin(claim, ctx, st);
    case 'fork': {
      const targets = claim.target ?? [];
      let boards: Array<{ fen: string; from: string; label: string }> = [];
      if (claim.subject?.san) {
        const tok = tokenFor(claim, ctx, st);
        if (!tok) return failPre(`${claim.subject.san} cannot be played where the sentence puts it`, 'chess.js');
        boards = [{ fen: tok.fenAfter, from: tok.to, label: `after ${tok.san}` }];
      } else {
        const s = claim.subject!;
        boards = boardsBefore(ctx, st, claim.span[0]).filter((b) => subjectHere(b, s.square!, s.type, s.color).ok).map((fen) => ({ fen, from: s.square!, label: `the ${WORD[s.type!]} on ${s.square}` }));
        if (!boards.length) return failPre(`no ${WORD[s.type!]} on ${s.square}`, 'board');
      }
      for (const b of boards) {
        const worthy = forkTargets(b.fen, b.from);
        const named = targets.every((t) => worthy.includes(t));
        if (named && (targets.length >= 2 ? true : worthy.length >= 2)) return pass(`${b.label} hits ${worthy.join(' and ')}`, 'attack graph');
      }
      return fail(`${boards[0].label} does not fork ${targets.join(' and ')}`, 'attack graph');
    }
    case 'hang': {
      const sq = claim.target![0];
      const d = claim.detail ?? {};
      const boards = boardsBefore(ctx, st, claim.span[0]);
      if (!boards.length) return unknown('no position to look at');
      let why = '', present = false;
      for (const b of boards) {
        const here = subjectHere(b, sq, d.type as PieceType | undefined, d.color as Color | null | undefined);
        if (!here.ok) { why ||= here.why; continue; }
        present = true;
        const loose = /loose|undefended|unprotected|unguarded/i.test(String(claim.value));
        const ok = loose ? graphOf(b).defenders(sq).length === 0 : hangingMen(b).some((h) => h.square === sq);
        if (ok) return pass(loose ? `nothing defends ${sq}` : `the other side wins material by taking on ${sq}`, loose ? 'attack graph' : 'SEE');
        why = loose ? `${sq} is defended` : `taking on ${sq} does not win material (SEE)`;
      }
      return present ? fail(why, 'SEE') : failPre(why, 'board');
    }
    case 'check': {
      if (!claim.subject?.san) return unknown('no move named');
      const tok = tokenFor(claim, ctx, st);
      if (!tok) return failPre(`${claim.subject.san} cannot be played where the sentence puts it`, 'chess.js');
      return tok.isCheck ? pass(`${tok.san} gives check`, 'chess.js') : fail(`${tok.san} is not check`, 'chess.js');
    }
    case 'eval': return checkEval(claim, ctx, st);
    case 'material': return checkMaterial(claim, ctx, st);
    case 'mate': return checkMate(claim, ctx, st);
    case 'threat': return checkThreat(claim, ctx, st);
    case 'number': return checkNumber(claim, ctx, st);
    case 'motif': return checkMotif(claim, ctx, st);
    case 'clock': return checkClock(claim, ctx, st);
    case 'opening': return checkOpening(claim, ctx);
    case 'result': return checkResult(claim, ctx, st);
    case 'tendency': {
      const h = ctx.facts.filter((f) => f.type === 'history');
      return h.length ? pass('backed by the my_history tool', `history ${h.map((f) => f.id).join(',')}`) : unknown('a claim about his habits needs a my_history result');
    }

    case 'static-geometry': return fail('the piece cannot reach that square on ANY board', 'empty board geometry');
    case 'line-membership': return fail('that square is not on the named line', 'board geometry');
    case 'geometry':
    case 'move-attack': {
      const boards = aboutFens(ctx);
      if (!boards.length) return unknown('no position to look at');
      const chs: Chess[] = [];
      for (const f of boards) { try { chs.push(new Chess(f)); } catch {  } }
      return chs.some((c) => holdsOn(claim, c)) ? pass('holds on a candidate board', 'chess.js') : fail(`${claim.kind} does not hold in the bound position`, 'chess.js');
    }
  }
  return unknown(`no checker for ${claim.kind}`);
}

function checkMove(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const run = claim.detail?.run as MoveRun | undefined;
  if (!run) return unknown('no moves');
  const pl = placeRun(run, ctx, st);
  if (!pl.ok) return pl.nowhere ? unknown(pl.why) : fail(pl.why, 'chess.js');
  recordRun(st, run, pl);
  if (pl.gameMatch) return pass(`${run.raw} is the game`, 'game record');
  if (pl.line) return pass(`${run.raw} is engine line ${pl.line.line.id}`, `line ${pl.line.line.id}`);
  if (claim.scope === 'hypothetical') return fail(`${run.raw} is a variation no engine line in the context backs`, 'tool lines');
  return pass(`${run.raw} is legal there`, 'chess.js');
}

function checkPin(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const sq = claim.target![0];
  const d = claim.detail ?? {};
  const skewer = claim.value === 'skewer';
  let boards: Array<{ fen: string; by: string | null }> = [];
  if (claim.subject?.san) {
    const tok = tokenFor(claim, ctx, st);
    if (!tok) return failPre(`${claim.subject.san} cannot be played where the sentence puts it`, 'chess.js');
    boards = [{ fen: tok.fenAfter, by: tok.to }];
  } else if (claim.subject?.square) {
    const s = claim.subject;
    const all = boardsBefore(ctx, st, claim.span[0]);
    boards = all.filter((b) => subjectHere(b, s.square!, s.type, s.color).ok).map((fen) => ({ fen, by: s.square! }));
    if (!boards.length) return all.length ? failPre(subjectHere(all[0], s.square!, s.type, s.color).why, 'board') : unknown('no position to look at');
  } else {
    boards = boardsBefore(ctx, st, claim.span[0]).map((fen) => ({ fen, by: null }));
  }
  if (!boards.length) return unknown('no position to look at');
  let why = '', present = false;
  for (const b of boards) {
    const here = subjectHere(b.fen, sq, d.pinnedType as PieceType | undefined, d.pinnedColor as Color | null | undefined);
    if (!here.ok) { why ||= here.why; continue; }
    present = true;
    const g = graphOf(b.fen);
    if (skewer) {
      const bys = b.by ? [b.by] : Object.values(g.squares).filter((x) => x.piece && x.piece.color !== g.squares[sq].piece!.color && 'bqr'.includes(x.piece.type)).map((x) => x.square);
      if (bys.some((by) => skewerOn(b.fen, by, sq))) return pass(`${sq} is skewered`, 'attack graph');
      why = `${sq} is not skewered`;
      continue;
    }
    const pin = g.pins.find((p) => p.pinned === sq && (!b.by || p.pinner === b.by) && (!d.behind || WORD[g.squares[p.target].piece!.type] === d.behind) && (!d.behindSq || p.target === d.behindSq));
    if (pin) return pass(`${sq} is pinned by ${pin.pinner} to ${pin.target} (${pin.kind})`, 'attack graph');
    why = `${sq} is not pinned${b.by ? ` by ${b.by}` : ''}`;
  }
  return present ? fail(why, 'attack graph') : failPre(why, 'board');
}

const BANDS = new Set(['winning', 'clearlyBetter', 'better', 'equal', 'losing', 'drawn']);

function checkEval(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const band = String(claim.value) as EvalBand;
  if (!BANDS.has(band)) return unknown(`unknown evaluation word ${claim.value}`);
  if ((band !== 'equal' && band !== 'drawn') && !claim.side) return unknown('the sentence does not say which side');
  const at = boardAt(ctx, st, claim.span[0]);
  if (!at) return unknown('no position to evaluate');
  const evs = evidenceAt(at.fen, ctx);
  if (!evs.length) return unknown('no engine or tablebase result for that position');
  const r = judgeEval(band, (claim.side ?? null) as 'w' | 'b' | null, evs[0].ev);
  return { verdict: r.verdict, reason: r.reason, oracle: evs[0].ev.source ?? 'engine' };
}

function checkMaterial(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const value = Number(claim.value);
  const side = claim.side ?? null;
  const form = claim.detail?.form;
  if (form === 'change') {
    const runs = st?.runs ?? [];
    const run = [...runs].reverse().find((r) => r.end <= claim.span[0]) ?? runs.find((r) => r.start >= claim.span[1]) ?? null;
    if (!run) return unknown('a material change needs the moves it happens in');
    const raw = materialBalance(run.endFen) - materialBalance(run.startFen);
    const q = materialAfterLine(run.startFen, run.sans, { quiesce: true });
    const quiet = q.legal ? (q.side === 'w' ? q.delta : -q.delta) : raw;
    const fits = (d: number) => (side ? (side === 'w' ? d : -d) === value : Math.abs(d) === Math.abs(value));
    if (fits(raw) || fits(quiet)) return pass(`after ${run.sans.join(' ')} the count moves by ${raw}`, 'material count');
    return fail(`after ${run.sans.join(' ')} the material moves by ${side === 'b' ? -raw : raw} for ${side ? SIDE(side) : 'White'}, not ${value}`, 'material count');
  }
  const boards = boardsBefore(ctx, st, claim.span[0]);
  if (!boards.length) return unknown('no position to count');
  for (const b of boards) {
    const bal = materialBalance(b);
    if (side ? (side === 'w' ? bal : -bal) === value : Math.abs(bal) === Math.abs(value)) return pass(`material is ${bal > 0 ? '+' : ''}${bal} for White`, 'material count');
  }
  const bal = materialBalance(boards[0]);
  return fail(`material is ${bal > 0 ? '+' : ''}${bal} for White`, 'material count');
}

function checkMate(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const at = boardAt(ctx, st, claim.span[0]);
  if (!at) return unknown('no position');
  const form = claim.detail?.form;
  if (form === 'onBoard') {
    let mate = false;
    try { mate = new Chess(at.fen).isCheckmate(); } catch {  }
    return mate ? pass('checkmate on the board', 'chess.js') : fail('the position is not checkmate', 'chess.js');
  }
  const evs = evidenceAt(at.fen, ctx);
  if (!evs.length) return unknown('no engine result for that position');
  const side = claim.side ?? null;
  const n = typeof claim.value === 'number' ? claim.value : null;
  for (const e of evs) {
    if (e.tb && form === 'forced' && e.ev.tbWhite) {
      const winner: Color = e.ev.tbWhite > 0 ? 'w' : 'b';
      if (!side || side === winner) return pass(`tablebase: ${SIDE(winner)} wins`, 'tablebase');
    }
    if (!e.mate) continue;
    if (side && e.mate.winner !== side) return fail(`the engine's mate is for ${SIDE(e.mate.winner)}`, e.ev.source ?? 'engine');
    if (n === null) return pass(`the engine finds mate for ${SIDE(e.mate.winner)}`, e.ev.source ?? 'engine');
    if (e.mate.n === null) continue;
    return e.mate.n === n ? pass(`engine: mate in ${n}`, e.ev.source ?? 'engine') : fail(`the engine finds mate in ${e.mate.n}, not ${n}`, e.ev.source ?? 'engine');
  }
  const top = evs[0];
  if (top.ev.whiteCp != null || top.tb) return fail(`no forced mate: ${top.ev.source}`, top.ev.source ?? 'engine');
  return unknown('no mate length known');
}

function checkThreat(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const at = boardAt(ctx, st, claim.span[0]);
  if (!at) return unknown('no position');
  const fen = at.fen;
  const side = claim.side ?? null;
  if (claim.value === 'capture') {
    const sq = claim.target![0];
    const p = pieceAt(fen, sq);
    const t = claim.detail?.type as PieceType | undefined;
    if (!p || (t && p.type !== t)) return failPre(`there is no ${t ? WORD[t] : 'man'} on ${sq}`, 'board');
    if (side && p.color === side) return fail(`the ${WORD[p.type]} on ${sq} is ${SIDE(side)}'s own`, 'board');
    return hangingMen(fen).some((h) => h.square === sq) ? pass(`${SIDE(other(p.color))} wins material on ${sq}`, 'SEE') : fail(`taking on ${sq} does not win material (SEE)`, 'SEE');
  }
  const key = posKey(fen);
  const tf = ctx.facts.find((f) => f.type === 'threats' && posKey(f.fen) === key) as Extract<Fact, { type: 'threats' }> | undefined;
  const mates = tf ? tf.mates : graphOf(fen).mateIn1;
  const oracle = tf ? `threats ${tf.id}` : 'attack graph';
  if (claim.value === 'mate') {
    const sides: Color[] = side ? [side] : ['w', 'b'];
    const lists = sides.map((c) => mates[c]);
    if (lists.every((l) => l === null)) return unknown('the side to move is in check, so the other side\'s threats cannot be computed');
    const want = claim.subject?.san ? bareSan(claim.subject.san) : null;
    const hit = lists.some((l) => l && (want ? l.some((m) => bareSan(m) === want) : l.length > 0));
    return hit ? pass(`${want ?? 'a mate in one'} is threatened`, oracle) : fail(`no mate in one is threatened${side ? ` for ${SIDE(side)}` : ''}`, oracle);
  }

  if (!claim.subject?.san || !side) return unknown('a threat needs a side and a move');
  const base = turnOf(fen) === side ? fen : (graphOf(fen).inCheck ? null : nullMoveFen(fen));
  if (!base) return unknown('the copy with the move passed is illegal');
  let mv;
  const c = new Chess(base);
  try { mv = c.move(bareSan(claim.subject.san)); } catch { return failPre(`${claim.subject.san} is not legal for ${SIDE(side)}`, 'chess.js'); }
  if (c.isCheckmate()) return pass(`${mv.san} would mate`, 'chess.js');
  if (mv.captured && hangingMen(base).some((h) => h.square === mv.to)) return pass(`${mv.san} would win material`, 'SEE');
  return unknown(`${mv.san} is legal, but no tool says it threatens anything`);
}

function checkNumber(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const v = Number(claim.value);
  const unit = String(claim.detail?.unit ?? '');
  const signed = Boolean(claim.detail?.signed);
  const evalLike = signed || /pawn|cp|centipawn/i.test(unit) || /\.\d/.test(claim.raw);
  if (/%/.test(unit)) {
    const pcts: number[] = [];
    for (const b of boardsBefore(ctx, st, claim.span[0])) for (const e of evidenceAt(b, ctx)) if (e.ev.whiteCp != null) for (const r of ctx.ratings ?? [null]) { const w = 100 * expectedPoints(e.ev.whiteCp, r); pcts.push(w, 100 - w); }
    if (!pcts.length) return unknown('no engine result to take a percentage from');
    return pcts.some((p) => Math.abs(p - v) <= 1.5) ? pass(`a win chance of ${v}% matches the engine`, 'engine') : fail(`no engine result gives ${v}%`, 'engine');
  }
  if (evalLike) {
    const pawns = /cp|centipawn/i.test(unit) ? v / 100 : v;

    const named = new Set((st?.tokens ?? []).map((t) => posKey(t.fenBefore) + '|' + t.san));
    const bound = ctx.lines.filter((l) => l.sans[0] && named.has(posKey(l.fromFen) + '|' + bareSan(l.sans[0])));
    const cands: Array<{ cp: number; src: string }> = [];
    const addScore = (score: ToolScore, pov: Color, src: string) => { if (score.k === 'cp') cands.push({ cp: pov === 'w' ? score.cp : -score.cp, src }); };
    if (bound.length) for (const l of bound) addScore(l.score, turnOf(l.fromFen), `line ${l.id}`);
    else {
      for (const l of ctx.lines) addScore(l.score, turnOf(l.fromFen), `line ${l.id}`);
      for (const f of ctx.facts) if (f.type === 'eval' && f.whiteCp != null) cands.push({ cp: f.whiteCp, src: `eval ${f.id}` });
    }
    if (!cands.length) return unknown('no engine score in the context');
    const hit = cands.find((c) => (signed ? Math.abs(c.cp / 100 - pawns) : Math.abs(Math.abs(c.cp / 100) - Math.abs(pawns))) <= 0.05);
    return hit ? pass(`matches ${hit.src}`, hit.src) : fail(`no engine score in the context is ${claim.raw.trim()} (White's view); ${cands.slice(0, 3).map((c) => `${c.src} ${(c.cp / 100).toFixed(2)}`).join(', ')}`, 'tool lines');
  }

  const known = new Set<number>();
  for (const f of ctx.facts) {
    if (f.type === 'history') {
      if (f.values) {
        const countMetric = f.unit === 'count' || f.unit === 'games';
        for (const [k, x] of Object.entries(f.values)) {
          if (!Number.isInteger(x)) continue;
          if ((k === 'value' || k === 'lo' || k === 'hi') && !countMetric) continue;
          known.add(x);
        }
      } else for (const m of f.text.matchAll(/\d+(?:\.\d+)?/g)) known.add(Number(m[0]));
    }
    if (f.type === 'tb' && f.dtz != null) known.add(Math.abs(f.dtz));
    if (f.type === 'eval' && f.score.k === 'mate') known.add(f.score.n);
    if (f.type === 'clock') known.add(f.seconds);
  }
  for (const l of ctx.lines) if (l.score.k === 'mate') known.add(l.score.n);
  for (const b of boardsBefore(ctx, st, claim.span[0])) known.add(Math.abs(materialBalance(b)));
  if (known.has(Math.abs(v))) return pass(`${v} matches a tool result`, 'tool facts');
  return unknown(`nothing in the context says ${v}`);
}

const MOTIF_ALIASES: Record<string, string[]> = {
  mate: ['mate', 'mateIn1', 'mateIn2', 'mateIn3', 'mateIn4', 'mateIn5', 'backRankMate', 'smotheredMate', 'anastasiaMate', 'arabianMate', 'hookMate', 'bodenMate', 'doubleBishopMate', 'dovetailMate'],
  backRankMate: ['backRankMate'],
  hangingPiece: ['hangingPiece'],
  xRayAttack: ['xRayAttack', 'skewer'],
};

function checkMotif(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const tag = String(claim.value);
  const accepts = MOTIF_ALIASES[tag] ?? [tag];
  const motifs = ctx.facts.filter((f) => f.type === 'motifs') as Array<Extract<Fact, { type: 'motifs' }>>;
  const bound = st?.lineIds.size ? motifs.filter((f) => f.lineId && st.lineIds.has(f.lineId)) : [];
  const plies = new Set((st?.tokens ?? []).map((t) => t.gamePly).filter((p): p is number => p !== null));
  const atPly = motifs.filter((f) => f.ply !== undefined && plies.has(f.ply));
  const governing = bound.length ? bound : atPly.length ? atPly : (st?.lineIds.size || plies.size) ? [] : motifs;
  if (governing.some((f) => f.tags.some((t) => accepts.includes(t)))) return pass(`the motifs tool tags ${tag}`, `motifs ${governing.map((f) => f.id).join(',')}`);

  if (bound.length || atPly.length) return fail(`the motifs tool finds ${governing.flatMap((f) => f.tags).join(', ') || 'nothing'}, not ${tag}`, 'motifs');
  const boards = boardsBefore(ctx, st, claim.span[0]);
  const toks = st?.tokens ?? [];
  const det = (): string | null => {
    switch (tag) {
      case 'pin': return boards.some((b) => graphOf(b).pins.length > 0) ? 'a pin on the board' : null;
      case 'skewer': return boards.some((b) => Object.values(graphOf(b).squares).some((x) => x.piece && 'bqr'.includes(x.piece.type) && graphOf(b).attacks(x.square).some((t) => skewerOn(b, x.square, t)))) ? 'a skewer on the board' : null;
      case 'hangingPiece': return boards.some((b) => hangingMen(b).length > 0) ? 'a man en prise' : null;
      case 'mate': return toks.some((t) => t.isMate) || boards.some((b) => { const m = graphOf(b).mateIn1; return !!(m.w?.length || m.b?.length); }) ? 'a mate on the board' : null;
      case 'promotion': return toks.some((t) => t.promotion) ? 'a promotion in the moves' : null;
      case 'doubleCheck': return toks.some((t) => t.isCheck && graphOf(t.fenAfter).attackers(kingOf(t.fenAfter, other(t.color)), t.color).length >= 2) ? 'a double check in the moves' : null;
      case 'discoveredAttack': return toks.some((t) => t.isCheck && !graphOf(t.fenAfter).attackers(kingOf(t.fenAfter, other(t.color)), t.color).some((a) => a.from === t.to)) ? 'a discovered check in the moves' : null;
      case 'fork': return toks.some((t) => forkTargets(t.fenAfter, t.to).length >= 2) ? 'a fork in the moves' : null;
      case 'backRankMate': return toks.some((t) => t.isMate && /[18]$/.test(kingOf(t.fenAfter, other(t.color)))) ? 'a back rank mate in the moves' : null;
      default: return null;
    }
  };
  const d = det();
  if (d) return pass(d, 'detector');
  return motifs.length ? fail(`no tool or detector supports "${claim.raw}"`, 'motifs') : unknown(`no motifs result or detector for "${claim.raw}"`);
}

function kingOf(fen: string, color: Color): string {
  const g = graphOf(fen);
  for (const s of Object.values(g.squares)) if (s.piece?.type === 'k' && s.piece.color === color) return s.square;
  return 'a1';
}

function checkClock(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const clocks = ctx.facts.filter((f) => f.type === 'clock') as Array<Extract<Fact, { type: 'clock' }>>;
  if (!clocks.length) return unknown('no clock readings in the context');
  const side = claim.side ?? null;
  const form = claim.detail?.form;

  const named = st?.tokens ?? [];
  const plies = named.filter((t) => t.gamePly !== null).map((t) => t.gamePly!);
  const pool = named.length ? clocks.filter((c) => plies.includes(c.ply)) : clocks;
  if (!pool.length) return unknown(named.length ? 'the move named was not played in the game, so no clock reading belongs to it' : 'no clock reading for the move named');
  const sideOk = (c: { side: Color }) => !side || c.side === side;
  if (form === 'qualitative') {
    const low = pool.filter((c) => sideOk(c) && c.seconds <= 60);
    return low.length ? pass(`${low[0].rendered} on the clock`, `clock ${low[0].id}`) : unknown(`no clock reading shows ${claim.raw}`);
  }
  const v = Number(claim.value);
  if (form === 'spent') {
    for (const c of pool) {
      const prev = clocks.find((p) => p.ply === c.ply - 2);
      if (prev && sideOk(c) && Math.abs(prev.seconds - c.seconds - v) <= 2) return pass(`${prev.rendered} to ${c.rendered}`, `clock ${c.id}`);
    }
    return unknown('the clock readings do not show that time spent');
  }
  const tol = /min/i.test(claim.raw) ? 59 : 1;
  const hit = pool.find((c) => sideOk(c) && Math.abs(c.seconds - v) <= tol);
  if (hit) return pass(`%clk ${hit.rendered}`, `clock ${hit.id}`);
  const near = pool.find((c) => Math.abs(c.seconds - v) <= tol);
  return fail(near ? `${near.rendered} was ${SIDE(near.side)}'s clock` : `the clock read ${pool.map((c) => c.rendered).join(', ')}`, 'clock');
}

function tbFactAt(ctx: ClaimContext, fen: string): Extract<Fact, { type: 'tb' }> | null {
  const k = posKey(fen);
  return (ctx.facts.find((f) => f.type === 'tb' && posKey(f.fen) === k) as Extract<Fact, { type: 'tb' }> | undefined) ?? null;
}
const RES_OF = (wdl: number): 'win' | 'draw' | 'loss' => (wdl >= 2 ? 'win' : wdl <= -2 ? 'loss' : 'draw');
const FLIP = { win: 'loss', loss: 'win', draw: 'draw' } as const;
function checkResult(claim: Claim, ctx: ClaimContext, st?: SentenceState): ClaimResult {
  const want = claim.value as 'win' | 'draw' | 'loss';
  const form = claim.detail?.form;
  if (form === 'group') return unknown('a result for a group of moves needs a count over every legal move');
  if (form === 'move') {
    const tok = tokenFor(claim, ctx, st);
    if (!tok) return claim.subject?.san ? failPre(`${claim.subject.san} cannot be played where the sentence puts it`, 'chess.js') : unknown('no move named');
    const f = tbFactAt(ctx, tok.fenAfter);
    if (!f) return unknown(`no tablebase result after ${tok.san}`);
    const mover = FLIP[RES_OF(f.wdl)];
    return mover === want ? pass(`${tok.san}: a tablebase ${want} for the side that plays it`, 'tablebase')
      : fail(`${tok.san} is a tablebase ${mover} for the side that plays it, not a ${want}`, 'tablebase');
  }
  const boards = boardsBefore(ctx, st, claim.span[0]);
  if (!boards.length) return unknown('no position to look at');
  const f = tbFactAt(ctx, boards[0]);
  if (!f) return unknown('no tablebase result for this position');
  const stm = boards[0].split(' ')[1] as Color;
  const sideWord = claim.detail?.side as string | null | undefined;
  const side: Color | null = sideWord === 'white' ? 'w' : sideWord === 'black' ? 'b' : sideWord === 'you' ? (ctx.userColor ?? null) : sideWord === 'the opponent' ? (ctx.userColor ? (ctx.userColor === 'w' ? 'b' : 'w') : null) : null;
  const forStm = RES_OF(f.wdl);
  if (want === 'draw') return forStm === 'draw' ? pass('a tablebase draw', 'tablebase') : fail(`the tablebase scores it as a ${forStm} for ${SIDE(stm)}`, 'tablebase');
  if (!side) return forStm !== 'draw' ? pass('a decisive tablebase result', 'tablebase') : fail('the tablebase scores it as a draw', 'tablebase');
  const forSide = side === stm ? forStm : FLIP[forStm];
  return forSide === want ? pass(`a tablebase ${want} for ${SIDE(side)}`, 'tablebase') : fail(`the tablebase scores it as a ${forSide} for ${SIDE(side)}`, 'tablebase');
}

export function openingCanons(name: string): Set<string> {
  const out = new Set<string>();
  for (const [re, canon] of OPENING_SYNONYMS) {
    const m = new RegExp(re.source, 'i').exec(name);
    if (m) out.add(canon === '$knights' ? `${m[0].toLowerCase().split(/\s+/)[0]} knights` : canon);
  }
  return out;
}

function checkOpening(claim: Claim, ctx: ClaimContext): ClaimResult {
  const facts = ctx.facts.filter((f) => f.type === 'opening') as Array<Extract<Fact, { type: 'opening' }>>;
  if (!facts.length) return unknown('no game header or master games result names the opening');
  const want = String(claim.value);
  for (const f of facts) {
    if (openingCanons(f.name).has(want) || canonOpening(f.name).includes(want)) return pass(`the ${f.source === 'header' ? 'game header' : 'master games'} says ${f.name}`, `opening ${f.id}`);
  }
  return fail(`the opening is ${facts[0].name}`, `opening ${facts[0].id}`);
}
