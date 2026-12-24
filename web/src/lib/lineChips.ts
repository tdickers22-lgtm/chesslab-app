import { Chess } from 'chess.js';

export type Side = 'w' | 'b';

const SAN = String.raw`(?:O-O-O|O-O|[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8](?:=?[QRBN])?)[+#]?[!?]{0,2}`;

const START_RE = new RegExp(String.raw`(?<![\w.])(\d{1,3})(\.{3}|…|\.)(\s?)(${SAN})(?![\w-])`, 'g');
const NEXT_RE = new RegExp(String.raw`^(\s+)(?:(\d{1,3})(\.{3}|…|\.)(\s?))?(${SAN})(?![\w-])`);

export interface SanRun {

  start: number;
  end: number;
  text: string;
  moveNo: number;
  side: Side;
  sans: string[];
}

export interface ChipLine { id?: string; fromFen: string; sans: string[] }

export interface ChipContext {

  game?: { startFen: string; sans: string[] } | null;

  positionFen?: string | null;

  lines?: ChipLine[] | null;
}

export interface BoundRun extends SanRun {
  fromFen: string;

  played: string[];
  uci: string[];

  fens: string[];

  source: 'line' | 'game' | 'position';

  gamePly?: number;
  lineId?: string;
}

export type Segment = { kind: 'text'; text: string } | { kind: 'line'; text: string; run: BoundRun };

const strip = (san: string) => san.replace(/[!?]+$/, '');
const moveNoOf = (fen: string) => Number(fen.split(' ')[5]) || 1;
const sideOf = (fen: string): Side => (fen.split(' ')[1] === 'b' ? 'b' : 'w');

export function findSanRuns(text: string): SanRun[] {
  const out: SanRun[] = [];
  START_RE.lastIndex = 0;
  for (let m = START_RE.exec(text); m; m = START_RE.exec(text)) {
    const dots = m[2];
    const side: Side = dots === '.' ? 'w' : 'b';

    if (side === 'w' && m[3]) continue;
    const moveNo = Number(m[1]);
    const sans = [m[4]];
    let end = m.index + m[0].length;
    let curNo = moveNo;
    let curSide: Side = side;
    for (;;) {
      const nm = NEXT_RE.exec(text.slice(end));
      if (!nm) break;
      const nextSide: Side = curSide === 'w' ? 'b' : 'w';
      const nextNo = nextSide === 'w' ? curNo + 1 : curNo;
      if (nm[2] !== undefined) {
        const s: Side = nm[3] === '.' ? 'w' : 'b';
        if (Number(nm[2]) !== nextNo || s !== nextSide) break;
        if (s === 'w' && nm[4]) break;
      } else if (nextSide === 'w') {

        break;
      }
      sans.push(nm[5]);
      end += nm[0].length;
      curNo = nextNo;
      curSide = nextSide;
    }
    out.push({ start: m.index, end, text: text.slice(m.index, end), moveNo, side, sans });
    START_RE.lastIndex = end;
  }
  return out;
}

export function replay(fen: string, sans: string[]): { played: string[]; uci: string[]; fens: string[] } | null {
  let c: Chess;
  try { c = new Chess(fen); } catch { return null; }
  const played: string[] = [];
  const uci: string[] = [];
  const fens: string[] = [];
  for (const s of sans) {
    try {
      const mv = c.move(strip(s));
      played.push(mv.san);
      uci.push(mv.from + mv.to + (mv.promotion ?? ''));
      fens.push(c.fen());
    } catch { return null; }
  }
  return { played, uci, fens };
}

export function gameIndex(startFen: string, moveNo: number, side: Side): number {
  const idx = (moveNo - moveNoOf(startFen)) * 2 + (side === 'b' ? 1 : 0) - (sideOf(startFen) === 'b' ? 1 : 0);
  return idx;
}

export function bindRun(run: SanRun, ctx: ChipContext): BoundRun | null {
  for (const l of ctx.lines ?? []) {
    if (moveNoOf(l.fromFen) !== run.moveNo || sideOf(l.fromFen) !== run.side) continue;
    const r = replay(l.fromFen, run.sans);
    if (r) return { ...run, ...r, fromFen: l.fromFen, source: 'line', lineId: l.id };
  }
  if (ctx.game) {
    const idx = gameIndex(ctx.game.startFen, run.moveNo, run.side);
    if (idx >= 0 && idx <= ctx.game.sans.length) {
      const before = replay(ctx.game.startFen, ctx.game.sans.slice(0, idx));
      const fen = idx === 0 ? ctx.game.startFen : before?.fens[before.fens.length - 1];
      if (fen) {
        const r = replay(fen, run.sans);
        if (r) return { ...run, ...r, fromFen: fen, source: 'game', gamePly: idx + 1 };
      }
    }
  }
  if (ctx.positionFen && moveNoOf(ctx.positionFen) === run.moveNo && sideOf(ctx.positionFen) === run.side) {
    const r = replay(ctx.positionFen, run.sans);
    if (r) return { ...run, ...r, fromFen: ctx.positionFen, source: 'position' };
  }
  return null;
}

export function segmentSentence(text: string, ctx: ChipContext): Segment[] {
  const segs: Segment[] = [];
  let at = 0;
  for (const run of findSanRuns(text)) {
    const bound = bindRun(run, ctx);
    if (!bound) continue;
    if (run.start > at) segs.push({ kind: 'text', text: text.slice(at, run.start) });
    segs.push({ kind: 'line', text: run.text, run: bound });
    at = run.end;
  }
  if (at < text.length) segs.push({ kind: 'text', text: text.slice(at) });
  return segs;
}

export function gameOfPgn(pgn: string): { startFen: string; sans: string[] } | null {
  try {
    const c = new Chess();
    c.loadPgn(pgn);
    const h = c.history({ verbose: true });
    return { startFen: h.length ? h[0].before : c.fen(), sans: h.map((x) => x.san) };
  } catch { return null; }
}
