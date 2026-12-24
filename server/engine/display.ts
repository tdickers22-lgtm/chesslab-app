import { Chess } from 'chess.js';
import { scoreCp } from './uci';
import type { EngineEval } from '../../shared/types';

export interface BoardLine {

  multipv: number;

  cpWhite: number;

  mate: number | null;

  scoreText: string;

  pv: string[];
  pvUci: string[];
  depth: number;
}

export type TerminalKind = 'checkmate' | 'stalemate' | 'insufficient' | '50-move' | 'draw';

export interface TerminalAnswer { terminal: TerminalKind; scoreText: string; cpWhite: number }

export function pvToSan(fen: string, pv: string[]): string[] {
  const out: string[] = [];
  let chess: Chess;
  try { chess = new Chess(fen); } catch { return out; }
  for (const uci of pv) {
    if (!uci || uci.length < 4 || uci === '(none)') break;
    try {
      const m = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
      if (!m) break;
      out.push(m.san);
    } catch { break; }
  }
  return out;
}

export function describeScore(ev: EngineEval, side: 'w' | 'b'): { cpWhite: number; mate: number | null; scoreText: string } {
  const cpWhite = scoreCp(ev, side);
  let scoreText: string;
  let mateWhite: number | null = null;
  if (ev.mate !== null && ev.mate !== undefined) {
    mateWhite = side === 'w' ? ev.mate : -ev.mate;
    scoreText = (mateWhite > 0 ? '+M' : '-M') + Math.abs(mateWhite);
  } else {
    const v = cpWhite / 100;
    scoreText = (v > 0 ? '+' : '') + v.toFixed(2);
  }
  return { cpWhite, mate: mateWhite, scoreText };
}

export function sideOf(fen: string): 'w' | 'b' {
  return fen.trim().split(/\s+/)[1] === 'b' ? 'b' : 'w';
}

export function boardLines(fen: string, evals: EngineEval[]): BoardLine[] {
  const side = sideOf(fen);
  const seen = new Set<string>();
  const out: BoardLine[] = [];
  evals.forEach((ev, i) => {
    if (!ev.pv || !ev.pv.length || ev.pv[0] === '(none)' || ev.depth <= 0) return;
    if (seen.has(ev.pv[0])) return;
    const pv = pvToSan(fen, ev.pv);
    if (!pv.length) return;
    seen.add(ev.pv[0]);
    const d = describeScore(ev, side);
    out.push({ multipv: i + 1, cpWhite: d.cpWhite, mate: d.mate, scoreText: d.scoreText, pv, pvUci: ev.pv, depth: ev.depth });
  });
  return out;
}

export function terminalOf(chess: Chess, side: 'w' | 'b' = chess.turn() as 'w' | 'b'): TerminalAnswer | null {
  if (!chess.isGameOver()) return null;
  if (chess.isCheckmate()) {

    return { terminal: 'checkmate', cpWhite: side === 'w' ? -10000 : 10000, scoreText: side === 'w' ? '0-1' : '1-0' };
  }
  let terminal: TerminalKind = 'draw';
  if (chess.isStalemate()) terminal = 'stalemate';
  else if (chess.isInsufficientMaterial()) terminal = 'insufficient';

  else if (chess.isDrawByFiftyMoves()) terminal = '50-move';
  return { terminal, cpWhite: 0, scoreText: '½, ½' };
}
