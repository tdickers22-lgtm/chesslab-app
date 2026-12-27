import { Chess } from 'chess.js';
import { MODEL, boosted } from './model';
import { expectedPoints, ladder, ratingOr, severityOf, type Severity } from './expected';
import { isReal, plainMove, type OfferFacts, type TrickyFacts } from './probe';
import { offersItself } from './sacrifice';
import { isTricky } from './tricky';

export type MoveLabel = 'brilliant' | 'great' | 'tricky' | 'best' | 'excellent' | 'good' | 'book' | 'inaccuracy' | 'mistake' | 'miss' | 'blunder';

export const MOVE_LABELS: readonly MoveLabel[] = ['brilliant', 'great', 'tricky', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

export interface LabelMove {
  ply: number;

  fen: string;
  uci: string;
  previousUci?: string;
  best: string;

  before: number;
  after: number | null;

  second: number | null;

  book: boolean;

  rating: number | null;
  offer?: OfferFacts | null;
  tricky?: TrickyFacts | null;
}

export interface LabelledMove {
  ply: number;
  label: MoveLabel;
  isBest: boolean;

  severity: Severity | null;

  before: number;
  after: number;
  loss: number;

  gift: number;

  gap: number | null;

  reason: string | null;
}

const pct = (x: number) => Math.round(x * 100);
const NAME = { n: 'knight', b: 'bishop', r: 'rook', q: 'queen' } as const;

function shown(fen: string, line: readonly string[], n = 5): string {
  const c = new Chess(fen), out: string[] = [];
  for (const u of line.slice(0, n)) {
    const no = Number(c.fen().split(' ')[5]), white = c.turn() === 'w';
    try { out.push(`${white ? `${no}.` : out.length ? '' : `${no}...`}${c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san}`); } catch { break; }
  }
  return out.join(' ');
}

const BRILLIANT = { loss: 0.02, after: 0.45, already: 0.97 };

const FEW_MEN = 5;
const men = (fen: string) => fen.split(' ')[0].replace(/[^a-zA-Z]/g, '').length;
export function greatScore(x: { before: number; after: number; second: number; gap: number; gift: number; legal: number; capture: boolean; check: boolean; rating: number }): number {
  const s = boosted(MODEL.great, [x.before, x.after, x.second, x.gap, x.gift, Math.min(60, x.legal), Number(x.capture), Number(x.check), (x.rating - 1500) / 1000]);
  return 1 / (1 + Math.exp(-s));
}

export function labelMove(m: LabelMove, gift = 0): LabelledMove {
  const rating = ratingOr(m.rating), sign = m.fen.split(' ')[1] === 'w' ? 1 : -1;
  const isBest = m.uci === m.best;
  const before = expectedPoints(sign * m.before, rating), after = m.after === null ? before : expectedPoints(sign * m.after, rating);
  const loss = isBest ? 0 : Math.max(0, before - after);
  const second = m.second === null ? null : expectedPoints(sign * m.second, rating);
  const gap = second === null ? null : Math.max(0, before - second);
  const severity = isBest ? null : severityOf(loss);
  const as = (label: MoveLabel, reason: string | null = null): LabelledMove => ({ ply: m.ply, label, isBest, severity, before, after, loss, gift, gap, reason });
  if (m.book) return as('book');

  const recapture = m.previousUci?.slice(2, 4) === m.uci.slice(2, 4);
  const legal = () => new Chess(m.fen).moves().length;
  if (m.offer?.square === m.uci.slice(2, 4) && loss <= BRILLIANT.loss && after >= BRILLIANT.after && (second ?? before) < BRILLIANT.already && isReal(m.offer, rating) && legal() > 1
    && (men(m.fen) > FEW_MEN || (gap !== null && gap >= MODEL.great.gap))) {
    return as('brilliant', `Offers the ${NAME[m.offer.piece]} on ${m.offer.square}. If it is taken, the engine goes ${shown(m.fen, m.offer.line)}.`);
  }
  if (gap !== null && gap >= MODEL.great.gap && (isBest || loss <= MODEL.great.loss) && !recapture) {
    const all = legal(), mine = all > 1 ? moveOf(m) : null;
    if (mine && greatScore({ before, after, second: second!, gap, gift, legal: all, capture: !!mine.captured, check: /[+#]$/.test(mine.san), rating }) >= MODEL.great.cut) {
      return as('great', `Any other move would have lowered the chances by at least ${pct(gap)} points.`);
    }
  }
  if (m.tricky && isTricky(m.tricky, { loss, after, rating })) {
    const t = m.tricky;
    return as('tricky', isReal(t.offer, rating) ? `Not the best move, but it offers the ${NAME[t.offer!.piece]} on ${t.offer!.square} and few answers hold.`
      : `Not the best move, but it threatens ${shown(passFen(m.fen, m.uci), [t.threat!.first], 1).replace(/^\d+\.+/, '')} and few answers hold.`);
  }
  if (severity !== 'inaccuracy' && severity !== null && gift >= MODEL.miss.gift && after >= MODEL.miss.after) {
    return as('miss', `The move before it had raised the chances by ${pct(gift)} points. This one gives up ${pct(loss)}.`);
  }
  return as(ladder(loss, isBest || loss <= MODEL.lines.same));
}

function moveOf(m: LabelMove) {
  try { return new Chess(m.fen).move({ from: m.uci.slice(0, 2), to: m.uci.slice(2, 4), promotion: m.uci[4] }); } catch { return null; }
}

function passFen(fen: string, uci: string): string {
  const c = new Chess(fen);
  c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  const p = c.fen().split(' ');
  p[1] = p[1] === 'w' ? 'b' : 'w'; p[3] = '-';
  return p.join(' ');
}

export function wantsProbe(m: LabelMove, l: LabelledMove): 'offer' | 'tricky' | null {
  if (l.label === 'book' || l.label === 'miss') return null;
  if (l.loss <= BRILLIANT.loss && l.after >= BRILLIANT.after) {
    return (l.gap === null ? l.before : l.before - l.gap) < BRILLIANT.already && offersItself(m.fen, m.uci) ? 'offer' : null;
  }
  return (l.label === 'good' || l.label === 'inaccuracy') && !plainMove(m.fen, m.uci, m.previousUci) ? 'tricky' : null;
}

export function labelMoves(moves: readonly LabelMove[]): LabelledMove[] {
  const out: LabelledMove[] = [];
  for (const m of moves) {
    const prev = out[out.length - 1];
    out.push(labelMove(m, prev?.ply === m.ply - 1 ? prev.loss : 0));
  }
  return out;
}
