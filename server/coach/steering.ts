import { Chess, type Square } from 'chess.js';
import type { Engine } from '../engine/uci';
import { classifyLine, uciToMove } from '../analysis/motifs';
import { endgameTheme } from '../analysis/phase';

export interface Candidate {
  uci: string;
  san: string;
  fenAfter: string;
  loss: number;
  injected?: boolean;
}

export interface SteeredCandidate extends Candidate {
  steering: number;
  hits: string[];
}

const ENDGAME_THEMES = new Set(['endgame', 'rookEndgame', 'queenEndgame', 'queenRookEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame']);

const MIDDLEGAME_THEMES = new Set([
  'fork', 'pin', 'skewer', 'discoveredAttack', 'hangingPiece', 'trappedPiece',
  'sacrifice', 'deflection', 'attraction', 'mate', 'mateIn1', 'mateIn2', 'mateIn3',
  'backRankMate', 'exposedKing', 'kingsideAttack', 'middlegame',
]);

const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

function census(fen: string) {
  const board = fen.split(' ')[0];
  const c = { q: 0, r: 0, b: 0, n: 0, p: 0, wq: 0, bq: 0, wr: 0, br: 0 };
  for (const ch of board) {
    const lower = ch.toLowerCase();
    if (lower === 'q') { c.q++; ch === 'Q' ? c.wq++ : c.bq++; }
    else if (lower === 'r') { c.r++; ch === 'R' ? c.wr++ : c.br++; }
    else if (lower === 'b') c.b++;
    else if (lower === 'n') c.n++;
    else if (lower === 'p') c.p++;
  }
  return c;
}

function isSimplification(fen: string, uci: string): boolean {
  try {
    const chess = new Chess(fen);
    const { from, to } = uciToMove(uci);
    const victim = chess.get(to as Square);
    const mover = chess.get(from as Square);
    if (!victim || !mover || victim.type === 'p') return false;
    const them = chess.turn() === 'w' ? 'b' : 'w';
    const defended = (chess.attackers(to as Square, them) as Square[]).some((s) => s !== to);
    return defended && Math.abs(VAL[victim.type] - VAL[mover.type]) <= 0.5;
  } catch { return false; }
}

export async function steerCandidates(
  engine: Engine,
  fenBefore: string,
  candidates: Candidate[],
  targets: string[],
): Promise<SteeredCandidate[]> {
  const targetSet = new Set(targets);
  const wantsEndgame = targets.filter((t) => ENDGAME_THEMES.has(t));
  const wantsMiddlegame = targets.some((t) => MIDDLEGAME_THEMES.has(t));
  const cBefore = census(fenBefore);
  const bothQueensBefore = cBefore.wq > 0 && cBefore.bq > 0;

  const out: SteeredCandidate[] = [];
  for (const cand of candidates) {
    let steering = 0;
    const hits = new Set<string>();

    try {
      const probe = await engine.evaluate(cand.fenAfter, { depth: 10, multipv: 2 });
      const seen = new Set<string>();
      for (const line of probe) {
        if (!line.pv?.length) continue;
        for (const motif of classifyLine(cand.fenAfter, line.pv)) {
          if (targetSet.has(motif) && !seen.has(motif)) {
            seen.add(motif);
            steering += 2;
            hits.add(motif);
          }
        }
      }
    } catch {  }

    const eg = endgameTheme(cand.fenAfter);
    if (eg && targetSet.has(eg)) { steering += 1; hits.add(eg); }

    const cAfter = census(cand.fenAfter);

    if (wantsMiddlegame && bothQueensBefore && cAfter.wq > 0 && cAfter.bq > 0) steering += 1;

    if (targetSet.has('rookEndgame') && eg !== 'rookEndgame') {
      const minorsQueensBefore = cBefore.q + cBefore.b + cBefore.n;
      const minorsQueensAfter = cAfter.q + cAfter.b + cAfter.n;
      if (minorsQueensAfter < minorsQueensBefore && cAfter.wr > 0 && cAfter.br > 0) steering += 1;
    }

    if (targetSet.has('queenEndgame') && eg !== 'queenEndgame') {
      const heavyKept = cAfter.wq > 0 && cAfter.bq > 0;
      if (heavyKept && cAfter.r + cAfter.b + cAfter.n < cBefore.r + cBefore.b + cBefore.n) steering += 1;
    }

    if (targetSet.has('queenRookEndgame') && eg !== 'queenRookEndgame') {
      const heavyKept = cAfter.wq > 0 && cAfter.bq > 0 && cAfter.wr > 0 && cAfter.br > 0;
      if (heavyKept && cAfter.b + cAfter.n < cBefore.b + cBefore.n) steering += 1;
    }

    if (wantsMiddlegame && wantsEndgame.length === 0 && isSimplification(fenBefore, cand.uci)) steering -= 0.5;

    out.push({ ...cand, steering, hits: [...hits] });
  }
  return out;
}
