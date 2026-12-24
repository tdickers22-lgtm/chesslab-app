import { Chess } from 'chess.js';
import { extractMoveRuns, normalizeSan, type MoveRun, type MoveToken } from './tokens';

export interface GameLine {
  id: string;
  san: string[];

  fens: string[];

  legal: boolean;
  white?: string; black?: string;
}

export type BindStrength =
  | 'exact'
  | 'near'
  | 'weak'
  | 'none';

export type AnchorKind = 'exercise' | 'diagram' | 'line' | 'game' | 'annotation' | 'none';

export interface Binding {
  strength: BindStrength;
  anchor: AnchorKind;

  primary: string | null;

  fens: string[];

  source: string;

  distance?: number;

  crossedHeading?: boolean;

  ply?: number;

  game?: GameLine;
}

export interface PlayedMove { from: string; to: string; piece: string; color: 'w' | 'b'; captured?: string; promotion?: string }

export interface ReplayStep {
  token: MoveToken;
  legal: boolean;

  san: string | null;

  move: PlayedMove | null;

  isCheck: boolean;
  isMate: boolean;
  fenAfter: string | null;
}

export interface ReplayResult {
  ok: boolean;
  from: string;
  steps: ReplayStep[];

  fenAfter: string;

  skippedFirst: boolean;
}

export interface ReplayOptions {

  allowSkipFirst?: boolean;
}

function replayOnce(fen: string, tokens: MoveToken[]): ReplayResult {
  const steps: ReplayStep[] = [];
  let c: Chess;
  try { c = new Chess(fen); } catch { return { ok: false, from: fen, steps, fenAfter: fen, skippedFirst: false }; }
  let ok = true;
  const dead = (t: MoveToken): ReplayStep => ({ token: t, legal: false, san: null, move: null, isCheck: false, isMate: false, fenAfter: null });
  for (const t of tokens) {
    if (!ok) { steps.push(dead(t)); continue; }
    try {
      const mv = c.move(t.san) as unknown as PlayedMove & { san: string };
      steps.push({
        token: t, legal: true, san: mv.san,
        move: { from: mv.from, to: mv.to, piece: mv.piece, color: mv.color, captured: mv.captured, promotion: mv.promotion },
        isCheck: c.isCheck(), isMate: c.isCheckmate(), fenAfter: c.fen(),
      });
    } catch {
      ok = false;
      steps.push(dead(t));
    }
  }
  return { ok, from: fen, steps, fenAfter: c.fen(), skippedFirst: false };
}

export function replay(fen: string, tokens: MoveToken[], opts: ReplayOptions = {}): ReplayResult {
  const first = replayOnce(fen, tokens);
  if (first.ok || opts.allowSkipFirst === false || tokens.length < 2) return first;
  const second = replayOnce(fen, tokens.slice(1));
  if (second.ok) return { ...second, skippedFirst: true };
  return first;
}

export function replayAnywhere(fens: string[], tokens: MoveToken[], opts: ReplayOptions = {}): ReplayResult | null {
  for (const fen of fens) {
    const r = replay(fen, tokens, opts);
    if (r.ok) return r;
  }
  return null;
}

export function playableFrom(fens: string[], run: string[]): string[] {
  const reached: string[] = [];
  for (const fen of fens) {
    for (const skipFirst of [false, true]) {

      const moves = skipFirst ? run.slice(1) : run;
      if (!moves.length) continue;
      const c = new Chess(fen);
      let ok = true;
      for (const san of moves) { try { c.move(san); } catch { ok = false; break; } }
      if (ok) reached.push(c.fen());
    }
  }
  return reached;
}

export type RunKind = 'board' | 'variation' | 'unknown';

interface SanShape { piece: string; disamb: string; capture: boolean; dest: string }

function sanShape(san: string): SanShape | null {
  const s = normalizeSan(san);
  if (/^O-O(?:-O)?$/.test(s)) return { piece: 'K', disamb: '', capture: false, dest: s };
  const m = /^([KQRBN])?([a-h]?[1-8]?)(x?)([a-h][1-8])(=[QRBN])?$/.exec(s);
  if (!m) return null;
  return { piece: m[1] ?? 'P', disamb: m[2] ?? '', capture: Boolean(m[3]), dest: m[4] + (m[5] ?? '') };
}

export function sanSameMove(a: string, b: string): boolean {
  const x = normalizeSan(a), y = normalizeSan(b);
  if (x === y) return true;
  const sa = sanShape(x), sb = sanShape(y);
  if (!sa || !sb) return false;
  if (sa.piece !== sb.piece || sa.dest !== sb.dest || sa.capture !== sb.capture) return false;
  if (sa.disamb && sb.disamb && sa.disamb !== sb.disamb) return false;
  return true;
}

export interface RunContext {
  kind: RunKind;

  ply: number | null;

  fens: string[];
  why: string;
}

export function classifyRun(run: MoveRun, game?: GameLine | null, fallback: string[] = []): RunContext {
  const t0 = run.tokens[0];
  if (!game || !game.legal || !t0 || t0.moveNo == null || !t0.color) {
    return { kind: 'unknown', ply: null, fens: fallback, why: game ? 'run is not numbered' : 'no game in scope' };
  }
  const ply = (t0.moveNo - 1) * 2 + (t0.color === 'b' ? 2 : 1);
  if (ply < 1 || ply > game.san.length) {
    return { kind: 'unknown', ply, fens: fallback, why: `ply ${ply} is outside the game (${game.san.length} plies)` };
  }
  const before = game.fens[ply - 1];

  if (sanSameMove(t0.san, game.san[ply - 1])) {
    return { kind: 'board', ply, fens: [before], why: `matches the game's move ${t0.moveNo}${t0.color === 'b' ? '...' : '.'}` };
  }
  return { kind: 'variation', ply, fens: [before], why: `game played ${game.san[ply - 1]} at that ply, so this is a variation` };
}

export function refineByMoveNumbers(text: string, games: Array<GameLine | undefined>, fallback: Binding, slack = 3): Binding {
  const pool = games.filter((g): g is GameLine => Boolean(g && g.legal && g.san.length));
  if (!pool.length) return fallback;
  const runs = extractMoveRuns(text).filter((r) => r.tokens[0]?.moveNo != null && r.tokens[0]?.color);
  if (!runs.length) return fallback;

  const scored = pool.map((g) => {
    const plies: number[] = [];
    let board = 0;
    for (const r of runs) {
      const ctx = classifyRun(r, g);
      if (ctx.ply == null || ctx.ply < 1 || ctx.ply > g.san.length) continue;
      plies.push(ctx.ply);
      if (ctx.kind === 'board') board++;
    }
    return { g, plies, board };
  }).filter((s) => s.plies.length);
  if (!scored.length) return fallback;

  const withBoard = scored.filter((s) => s.board > 0);
  const pick = withBoard.length === 1 ? withBoard[0]
    : withBoard.length === 0 && scored.length === 1 ? scored[0]
    : null;
  if (!pick) return fallback;

  const lo = Math.max(0, Math.min(...pick.plies) - 1 - slack);
  const hi = Math.min(pick.g.fens.length - 1, Math.max(...pick.plies) + slack);
  if (hi - lo > 40) return fallback;
  const centre = Math.min(...pick.plies);
  const idx: number[] = [];
  for (let i = lo; i <= hi; i++) idx.push(i);
  idx.sort((a, b) => Math.abs(a - centre) - Math.abs(b - centre));
  const fens = idx.map((i) => pick.g.fens[i]);
  return {
    strength: hi - lo <= 20 ? 'near' : 'weak',
    anchor: 'game',
    primary: pick.g.fens[Math.min(...pick.plies)],
    fens,
    source: `game ${pick.g.id.slice(0, 8)} plies ${lo} to ${hi} (cited ${[...new Set(pick.plies)].sort((a, b) => a - b).join(',')})`,
    ply: Math.min(...pick.plies),
    game: pick.g,
  };
}
