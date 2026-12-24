import { Chess } from 'chess.js';
import { detect, type Theme } from '../chess/detectors';
import { idxOf, nullMoveFen, parseFen } from '../chess/attackgraph';
import { bestCaptureOn, see } from '../chess/see';
import { judgeSacrifice, offered, type SacrificeVerdict } from './sacrifice';

export interface AskedLine { cp: number; pv: string[]; mate: number | null }
export type Ask = (fen: string, o: { nodes: number; lines?: number; moves?: string[] }) => Promise<AskedLine[]>;

export interface OfferFacts {
  piece: 'n' | 'b' | 'r' | 'q';
  square: string;
  net: number;

  cp: number;

  two: SacrificeVerdict;
  one: SacrificeVerdict;

  line: string[];
}

const BELOW = 1200;

export const isReal = (o: OfferFacts | null | undefined, rating: number): boolean =>
  !!o && (o.two === 'mate' || o.one === 'mate' || (rating < BELOW ? o.one : o.two) === 'real');

export const OFFER_NODES = 100_000;

const play = (fen: string, line: readonly string[]): Chess | null => {
  const c = new Chess(fen);
  try { for (const u of line) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { return null; }
  return c;
};

export async function probeOffer(ask: Ask, fen: string, uci: string, nodes = OFFER_NODES): Promise<OfferFacts | null> {
  const offer = offered(fen, uci);
  const next = offer && play(fen, [uci]);
  if (!offer || !next || next.isGameOver()) return null;
  const [top] = await ask(next.fen(), { nodes, moves: offer.takes });
  if (!top?.pv.length) return null;
  const line = [uci, ...top.pv].slice(0, 12);

  for (let i = 0; i < 2 && judgeSacrifice(fen, line) === 'short'; i++) {
    const end = play(fen, line);
    if (!end || end.isGameOver()) break;
    const [more] = await ask(end.fen(), { nodes: nodes / 2 });
    if (!more?.pv.length) break;
    line.push(...more.pv.slice(0, 12 - Math.min(11, line.length)));
  }
  return { ...offer, cp: -top.cp, two: judgeSacrifice(fen, line), one: judgeSacrifice(fen, line, 1), line };
}

export const THREATS: readonly Theme[] = ['fork', 'discoveredAttack', 'pin', 'skewer', 'doubleCheck', 'mateIn1', 'mateIn2', 'mateIn3'];

export interface Threat {
  themes: Theme[];

  first: string;

  cp: number;
}

export interface TrickyFacts {

  plain: 'only move' | 'recapture' | 'retreat' | 'saves a piece' | 'takes a loose piece' | 'trade' | null;

  obvious?: boolean;
  threat?: Threat | null;

  old?: boolean;
  offer?: OfferFacts | null;

  answers?: number[];
  replies?: number;

  bestThreat?: Threat | null;
  bestOffers?: boolean;
}

export const GLANCE_NODES = 10_000;
export const PASS_NODES = 20_000;
export const ANSWER_NODES = 60_000;

export function plainMove(fen: string, uci: string, previousUci?: string): TrickyFacts['plain'] {
  const c = new Chess(fen);
  if (c.moves().length < 2) return 'only move';
  const from = uci.slice(0, 2), to = uci.slice(2, 4);
  if (previousUci?.slice(2, 4) === to) return 'recapture';
  const { cells, turn } = parseFen(fen);
  const up = (Number(to[1]) - Number(from[1])) * (turn === 'w' ? 1 : -1);
  if (up < 0) return 'retreat';
  if (cells[idxOf(from)]?.type !== 'k' && (bestCaptureOn(cells, idxOf(from))?.see ?? 0) > 0) return 'saves a piece';
  const victim = cells[idxOf(to)];
  if (victim && victim.type !== 'p' && see(fen, from, to) >= { n: 3, b: 3, r: 5, q: 9, k: 0 }[victim.type]) return 'takes a loose piece';

  if (victim && !offered(fen, uci)) {
    const next = play(fen, [uci]);
    if (next?.moves({ verbose: true }).some((m) => m.to === to)) return 'trade';
  }
  return null;
}

async function threatAfter(ask: Ask, fen: string, uci: string): Promise<Threat | null> {
  const c = play(fen, [uci]);
  if (!c || c.isGameOver() || c.inCheck()) return null;
  const pass = nullMoveFen(c.fen());
  try { new Chess(pass); } catch { return null; }
  const [top] = await ask(pass, { nodes: PASS_NODES });
  if (!top?.pv.length) return null;
  const me = parseFen(fen).turn;
  return { themes: detect(pass, top.pv, me, { themes: THREATS, engineMate: top.mate }).map((d) => d.theme), first: top.pv[0], cp: top.cp };
}

export interface TrickyInput { fen: string; uci: string; previousUci?: string; best: string; bestLine: readonly string[];

  goOn?: (f: TrickyFacts) => boolean }

export async function probeTricky(ask: Ask, m: TrickyInput): Promise<TrickyFacts> {
  const f: TrickyFacts = { plain: plainMove(m.fen, m.uci, m.previousUci) };
  const stop = () => m.goOn && !m.goOn(f);
  if (f.plain) return f;
  f.obvious = (await ask(m.fen, { nodes: GLANCE_NODES, lines: 3 })).some((l) => l.pv[0] === m.uci);
  if (stop()) return f;
  f.threat = await threatAfter(ask, m.fen, m.uci);
  const before = m.bestLine.length ? detect(m.fen, m.bestLine, parseFen(m.fen).turn, { themes: THREATS }).map((d) => d.theme) : [];
  f.old = !!f.threat && m.best === f.threat.first && f.threat.themes.some((t) => before.includes(t));
  f.offer = await probeOffer(ask, m.fen, m.uci, ANSWER_NODES);
  if (stop()) return f;
  const next = play(m.fen, [m.uci])!;
  f.replies = next.moves().length;
  f.answers = (await ask(next.fen(), { nodes: ANSWER_NODES, lines: 4 })).map((l) => -l.cp);
  if (stop()) return f;
  f.bestThreat = await threatAfter(ask, m.fen, m.best);
  f.bestOffers = !!offered(m.fen, m.best);
  return f;
}
