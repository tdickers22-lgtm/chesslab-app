import { Chess, type Square } from 'chess.js';
import { classifyTactic, sideToMove, type Color } from '../../shared/chess/detectors';

const VAL: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };

export function uciToMove(uci: string): { from: string; to: string; promotion?: string } {
  return { from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined };
}

function squaresOf(chess: Chess, color: 'w' | 'b', types?: string[]): Square[] {
  const out: Square[] = [];
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.color === color && (!types || types.includes(cell.type))) out.push(cell.square as Square);
    }
  }
  return out;
}

function attacksFrom(chess: Chess, attackerSq: Square, targetSq: Square, color: 'w' | 'b'): boolean {
  return (chess.attackers(targetSq, color) as Square[]).includes(attackerSq);
}

const RAY_DIRS: Record<string, [number, number][]> = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[0, 1], [0, -1], [1, 0], [-1, 0]],
  q: [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 1], [0, -1], [1, 0], [-1, 0]],
};
const FILES = 'abcdefgh';
function sqAt(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 1 || r > 8) return null;
  return (FILES[f] + r) as Square;
}
function coords(sq: string): [number, number] { return [FILES.indexOf(sq[0]), parseInt(sq[1])]; }

function rayPieces(chess: Chess, sq: Square, dir: [number, number]): { square: Square; type: string; color: 'w' | 'b' }[] {
  const out: { square: Square; type: string; color: 'w' | 'b' }[] = [];
  let [f, r] = coords(sq);
  for (;;) {
    f += dir[0]; r += dir[1];
    const s = sqAt(f, r);
    if (!s) break;
    const p = chess.get(s);
    if (p) out.push({ square: s, type: p.type, color: p.color });
    if (out.length >= 2) break;
  }
  return out;
}

function onSegment(a: string, b: string, x: string): boolean {
  const [af, ar] = coords(a), [bf, br] = coords(b), [xf, xr] = coords(x);
  const df = Math.sign(bf - af), dr = Math.sign(br - ar);
  if (Math.abs(bf - af) !== Math.abs(br - ar) && bf !== af && br !== ar) return false;
  let f = af + df, r = ar + dr;
  while (f !== bf || r !== br) {
    if (f === xf && r === xr) return true;
    f += df; r += dr;
  }
  return false;
}

function geometricMotifs(pos: Chess, uci: string, us: 'w' | 'b', them: 'w' | 'b'): Set<string> {
  const motifs = new Set<string>();
  const { from, to, promotion } = uciToMove(uci);
  const captured = pos.get(to as Square);
  const mover = pos.get(from as Square);
  if (!mover) return motifs;

  let after: Chess;
  try {
    after = new Chess(pos.fen());
    after.move({ from, to, promotion });
  } catch { return motifs; }

  if (VAL[mover.type] >= 3) {
    const atk = (after.attackers(to as Square, them) as Square[]).length;
    const def = (after.attackers(to as Square, us) as Square[]).length;
    const capturedVal = captured ? VAL[captured.type] : 0;
    if (atk > 0 && atk > def && capturedVal < VAL[mover.type]) motifs.add('sacrifice');
  }

  {
    const targets = squaresOf(after, them).filter((sq) => {
      const p = after.get(sq)!;
      if (!attacksFrom(after, to as Square, sq, us)) return false;
      if (p.type === 'k' || p.type === 'q' || p.type === 'r') return true;
      const defended = (after.attackers(sq, them) as Square[]).length > 0;
      return VAL[p.type] > VAL[mover.type] || !defended;
    });
    if (targets.length >= 2) motifs.add('fork');
  }

  const effType = promotion ?? mover.type;
  if (RAY_DIRS[effType]) {
    for (const dir of RAY_DIRS[effType]) {
      const ray = rayPieces(after, to as Square, dir);
      if (ray.length === 2 && ray[0].color === them && ray[1].color === them) {
        const [frontV, backV] = [VAL[ray[0].type], VAL[ray[1].type]];
        if (ray[1].type === 'k' || backV > frontV) motifs.add('pin');
        else if (frontV > backV && ray[0].type !== 'p') motifs.add('skewer');
      }
    }
  }

  for (const lp of squaresOf(after, us, ['b', 'r', 'q'])) {
    if (lp === to) continue;
    for (const t of squaresOf(after, them, ['q', 'k', 'r'])) {
      if (attacksFrom(after, lp, t, us) && onSegment(lp, t, from)) motifs.add('discoveredAttack');
    }
  }
  return motifs;
}

export function classifyLineLegacy(
  fen: string,
  line: string[],
  maxPlies = 8,
  engineScore?: { mate: number | null },
): string[] {
  const motifs = new Set<string>();
  let chess: Chess;
  try { chess = new Chess(fen); } catch { return []; }
  const us = chess.turn();
  const them = us === 'w' ? 'b' : 'w';

  const first = line[0];
  if (!first) return [];

  const { from: firstFrom, to: firstTo } = uciToMove(first);
  if (!chess.get(firstFrom as Square)) return [];
  const captured = chess.get(firstTo as Square);

  if (captured && captured.type !== 'p') {
    const defended = (chess.attackers(firstTo as Square, them) as Square[]).length > 0;
    if (!defended) motifs.add('hangingPiece');
  }
  if (line.some((m, i) => i % 2 === 0 && m.length > 4)) motifs.add('promotion');

  const advantageFor = (c: Chess): number => {
    let adv = 0;
    for (const row of c.board()) for (const cell of row) {
      if (!cell || cell.type === 'k') continue;
      adv += (cell.color === us ? 1 : -1) * (VAL[cell.type] || 0);
    }
    return adv;
  };
  const baseAdv = advantageFor(chess);
  let maxAdv = baseAdv;
  const walker = new Chess(fen);
  let plies = 0;
  let lastTo: Square | null = null;
  for (const uci of line) {

    if (plies % 2 === 0 && plies < maxPlies) {
      for (const m of geometricMotifs(walker, uci, us, them)) motifs.add(m);
    }
    try { walker.move(uciToMove(uci)); } catch { break; }
    plies++;
    lastTo = uciToMove(uci).to as Square;
    if (plies % 2 === 0) maxAdv = Math.max(maxAdv, advantageFor(walker));
    if (walker.isCheckmate()) {
      if (plies % 2 === 1) {
        const n = Math.ceil(plies / 2);
        motifs.add('mate');
        if (n <= 3) motifs.add(`mateIn${n}`);

        const kSq = squaresOf(walker, them, ['k'])[0];
        const homeRank = them === 'b' ? '8' : '1';
        if (kSq && kSq[1] === homeRank) {
          const fwd = homeRank === '1' ? 2 : 7;
          const f = FILES.indexOf(kSq[0]);
          const frontSqs = [f - 1, f, f + 1].map((ff) => sqAt(ff, fwd)).filter(Boolean) as Square[];
          const trapped = frontSqs.length > 0 && frontSqs.every((s) => {
            const p = walker.get(s);
            return p && p.color === them && (walker.attackers(s, us) as Square[]).length === 0;
          });
          const checkerOnBackRank = (walker.attackers(kSq, us) as Square[]).some((c) => c[1] === kSq[1]);
          if (trapped && checkerOnBackRank) motifs.add('backRankMate');
        }
      }
      break;
    }
  }

  if (plies % 2 === 1 && !walker.isCheckmate() && lastTo) {
    let adv = advantageFor(walker);
    const moved = walker.get(lastTo);
    if (moved) {
      const atk = walker.attackers(lastTo, them) as Square[];
      if (atk.length > 0) {
        const minAtk = Math.min(...atk.map((sq) => VAL[walker.get(sq)!.type]));
        const defended = (walker.attackers(lastTo, us) as Square[]).length > 0;
        if (!defended || minAtk < VAL[moved.type]) adv -= VAL[moved.type];
      }
    }
    maxAdv = Math.max(maxAdv, adv);
  }

  const forcedMate = engineScore?.mate != null && engineScore.mate > 0;
  if (!forcedMate && !motifs.has('mate') && maxAdv - baseAdv < 2) {
    for (const t of ['fork', 'pin', 'skewer', 'discoveredAttack']) motifs.delete(t);
  }

  return [...motifs];
}

export function classifyLine(
  fen: string,
  line: string[],
  maxPlies = 8,
  engineScore?: { mate: number | null },
): string[] {
  let ben: Color;
  try { ben = sideToMove(fen); new Chess(fen); } catch { return []; }
  if (!line.length) return [];
  return classifyTactic(fen, line, ben, { maxPlies, engineMate: engineScore?.mate ?? null });
}

export interface MistakeInput {

  fen: string;

  played: string;

  bestLine: readonly string[];

  prev?: { fen: string; move: string } | null;

  refuteLine: readonly string[];

  mateForHim?: number | null;

  mateAgainstHim?: number | null;
  maxPlies?: number;
}

export function classifyMistake(m: MistakeInput): string[] {
  const out: string[] = [];
  let me: Color;
  try { me = sideToMove(m.fen); } catch { return out; }
  const them: Color = me === 'w' ? 'b' : 'w';
  const maxPlies = m.maxPlies ?? 8;
  if (m.bestLine.length) {
    const missed = m.prev && m.prev.move
      ? classifyTactic(m.prev.fen, [m.prev.move, ...m.bestLine], me, { maxPlies, engineMate: m.mateForHim ?? null })
      : classifyTactic(m.fen, m.bestLine, me, { maxPlies, engineMate: m.mateForHim ?? null });
    out.push(...missed);
  }
  if (m.played && m.refuteLine.length) {
    const allowed = classifyTactic(m.fen, [m.played, ...m.refuteLine], them, { maxPlies, engineMate: m.mateAgainstHim ?? null });
    out.push(...allowed.map((t) => `allowed:${t}`));
  }
  return out;
}
