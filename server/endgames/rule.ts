import { Chess, type Move } from 'chess.js';
import type { EndgameState, PlayAnswer } from '../../shared/endgames';
import type { Category, TbMove, TbResult } from '../tablebase/types';
import { men, type Know, type Style } from './know';

export const HOLD_MOVES = 20;

export const ENGINE_WON = 100, ENGINE_LOST = -150;

export const RESIGN_CP = 1_000;

export class BadQuestion extends Error {}
export interface Settings { accept: 'any' | 'partial' | 'fastest'; defender: Style;  elo?: number }

const uciOf = (u: string) => ({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] });
const spot = (g: Chess): string => g.fen().split(' ').slice(0, 2).join(' ');

export const valueOf = (c: Category): 1 | 0 | -1 => (c === 'win' ? 1 : c === 'loss' ? -1 : 0);

const long = (m: TbMove): number => (m.mate ? 0 : m.zeroing ? 1 : 1 + Math.abs(m.dtz ?? 0));
export const isFastest = (all: readonly TbMove[], uci: string): boolean => {
  const won = all.filter((m) => m.category === 'loss'), his = won.find((m) => m.uci === uci);

  return !!his && long(his) <= Math.min(...won.map(long)) + 1;
};

function pieces(fen: string) {
  const b = fen.split(' ')[0], n = (re: RegExp) => (b.match(re) ?? []).length;
  return { w: { men: n(/[QRBNP]/g), major: n(/[QR]/g), minor: n(/[BN]/g) }, b: { men: n(/[qrbnp]/g), major: n(/[qr]/g), minor: n(/[bn]/g) }, pawns: n(/p/gi), kinds: b.replace(/[^qrbn]/gi, '') };
}

export function onlyMateLeft(fen: string, his: 'w' | 'b'): boolean {
  const p = pieces(fen), me = p[his], them = p[his === 'w' ? 'b' : 'w'];
  return them.men === 0 && me.major > 0;
}

function queenAndPawns(fen: string, his: 'w' | 'b'): boolean {
  const p = pieces(fen), them = p[his === 'w' ? 'b' : 'w'], queen = his === 'w' ? 'Q' : 'q';
  return them.major + them.minor === 0 && p.kinds.includes(queen);
}

export function deadDraw(fen: string): boolean {
  const p = pieces(fen);
  if (p.pawns || p.w.men > 1 || p.b.men > 1) return false;
  if (p.w.men && p.b.men) return p.kinds.toLowerCase()[0] === p.kinds.toLowerCase()[1];
  return p.w.major + p.b.major === 0;
}

const said = (m: Move, fen: string): string => { const [, turn, , , , no] = fen.split(' '); return `${no}${turn === 'w' ? '.' : '...'}${m.san}`; };
const pawns = (cp: number): string => (Math.abs(cp) > 90_000 ? (cp > 0 ? 'a mate for you' : 'a mate against you') : `${cp < 0 ? '\u2212' : '+'}${(Math.abs(cp) / 100).toFixed(1)}`);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

export function replay(s: Pick<EndgameState, 'start' | 'moves'>): { game: Chess; seen: Map<string, number> } {
  let game: Chess;
  try { game = new Chess(s.start); } catch { throw new BadQuestion('illegal position'); }
  const seen = new Map([[spot(game), 1]]);
  for (const u of s.moves) {
    try { game.move(uciOf(u)); } catch { throw new BadQuestion('illegal move'); }
    seen.set(spot(game), (seen.get(spot(game)) ?? 0) + 1);
  }
  return { game, seen };
}

export async function play(s: EndgameState & {  uci?: string }, set: Settings, know: Know): Promise<PlayAnswer> {
  const { game, seen } = replay(s), before = game.fen(), won = s.goal === 'W' || s.goal === 'L';
  if (game.isGameOver()) throw new BadQuestion('it is over');
  const his = s.uci ? game.turn() : game.turn() === 'w' ? 'b' : 'w';

  const n = Math.ceil((s.moves.length + (s.uci ? 1 : 0)) / 2);
  let table: TbResult | null = null, by: PlayAnswer['by'] = 'tables', seenCp: number | null = null, pv: string[] = [], find = 0;

  if (s.uci) {
    let m: Move;
    try { m = game.move(uciOf(s.uci)); } catch { throw new BadQuestion('illegal move'); }
    const at = seen.get(spot(game)) ?? 0;
    seen.set(spot(game), at + 1);
    if (game.isCheckmate()) return { ok: true, by, end: { how: 'mate', title: 'Checkmate', body: `In ${plural(n, 'move')}.` } };
    let want: number = won ? 1 : 0;
    if (s.goal === 'M') { const t = await know.table(before); if (!t) throw new BadQuestion('not in the tables'); want = find = valueOf(t.category); }
    if (game.isStalemate()) return want === 1 ? { ok: false, by, slip: { title: 'Stalemate. This was won, now it is a draw' } } : { ok: true, by, end: { how: 'draw', title: 'Stalemate, a draw' } };
    if (at >= 2) return want === 1 ? { ok: false, by, slip: { title: 'The same position for the third time: a draw', body: 'It is still won, but you have to get on.' } } : { ok: true, by, end: { how: 'draw', title: 'The same position three times, a draw' } };
    table = await know.table(game.fen());

    let v: number;
    if (table) v = -valueOf(table.category);
    else {
      by = 'engine';
      const e = await know.search(game.fen());
      seenCp = -e.cp; pv = e.pv;
      v = seenCp >= ENGINE_WON ? 1 : seenCp <= ENGINE_LOST ? -1 : 0;
      if (v < want) {
        const r = new Chess(game.fen()).move(uciOf(pv[0]));
        return { ok: false, by, slip: { title: want === 1 ? 'This was won, and most of it is gone' : 'This was a draw, now it is lost', body: `${said(r, game.fen())}, and Stockfish gives ${pawns(seenCp)}.`, reply: pv[0] } };
      }
    }
    if (table && v < want) {
      const r = await answerTo(game.fen(), table, know);
      const what = `This was ${want === 1 ? 'won' : 'a draw'}, now it is ${v === 0 ? 'a draw' : 'lost'}`;
      return { ok: false, by, slip: { title: what, body: r ? `${said(r, game.fen())} ${v === 0 ? 'holds' : 'wins'}.` : 'Nobody can win any more.', reply: r?.lan } };
    }
    if (set.accept === 'fastest' && s.goal === 'W' && table) {
      const all = await know.table(before);
      if (all && !isFastest(all.moves, s.uci)) return { ok: false, by, slip: { title: `${m.san} wins too, but slower`, body: 'Only the fastest move counts now. You can change that in the settings of this page.' } };
    }
    if (s.goal === 'M') return { ok: true, by, end: { how: 'found', title: `${m.san} is right`, body: find === 1 ? 'It wins.' : 'It holds the draw.' } };
    const end = await ending(s, game, n, seenCp, know, his);
    if (end) return { ok: true, by, end };
  }

  const old = [...seen.keys()], fen = game.fen();
  let reply: string | undefined;
  if (s.spar && set.elo) reply = await know.weaker(fen, set.elo);
  else if (men(fen) <= 5) {
    const all = await know.replies({ fen, goal: won ? 'W' : 'H', seen: old, style: set.defender });

    const fixed = (s.goal === 'L' || s.goal === 'P') && set.defender === 'stubborn';
    if (all?.length) reply = all[fixed ? 0 : Math.floor(Math.random() * all.length)];
  } else if (set.defender === 'random') { const all = game.moves({ verbose: true }); reply = all[Math.floor(Math.random() * all.length)].lan; }
  reply ??= table?.moves[0]?.uci ?? (pv.length ? pv : (await know.search(fen)).pv)[0];
  const was = s.uci ? await know.reached(before) : [];
  const mid = await know.reached(fen);
  const r = game.move(uciOf(reply));
  seen.set(spot(game), (seen.get(spot(game)) ?? 0) + 1);
  if (game.isCheckmate()) throw new Error(`mated after a right move: ${before} ${s.uci}`);
  const now = await know.reached(game.fen());
  const out: PlayAnswer = { ok: true, by, reply: r.lan };
  const mine = (x: Array<'L' | 'P'>) => x.includes(won ? 'L' : 'P');
  if (s.goal === 'L' || s.goal === 'P') {
    if (mine(now)) return { ...out, end: setup(s.goal, n) };
  } else if (s.uci && !mine(was) && (mine(mid) || mine(now))) out.note = won ? 'Lucena reached' : 'Philidor reached';

  const draw = await drawn(game, seen, know);
  if (draw && !won) return { ...out, end: draw };

  if (draw) return { ...out, ok: false, slip: { title: draw.title, body: 'It was won, but it took too long.' } };
  return out;
}

const setup = (goal: 'L' | 'P', n: number): NonNullable<PlayAnswer['end']> => ({ how: 'setup', title: goal === 'L' ? 'Lucena reached' : 'Philidor reached', body: `In ${plural(n, 'move')}.` });
async function drawn(game: Chess, seen: Map<string, number>, know: Know): Promise<NonNullable<PlayAnswer['end']> | null> {
  if (game.isStalemate()) return { how: 'draw', title: 'Stalemate, a draw' };
  if (game.isInsufficientMaterial() || (deadDraw(game.fen()) && valueOf((await know.table(game.fen()))?.category ?? 'draw') === 0)) return { how: 'draw', title: 'A dead draw', body: 'Nobody can win any more. You held it.' };
  if (Number(game.fen().split(' ')[4]) >= 100) return { how: 'draw', title: '50 moves without a capture or a pawn move, a draw' };
  return (seen.get(spot(game)) ?? 0) >= 3 ? { how: 'draw', title: 'The same position three times, a draw' } : null;
}
async function ending(s: EndgameState, game: Chess, n: number, cp: number | null, know: Know, his: 'w' | 'b'): Promise<PlayAnswer['end'] | null> {
  const fen = game.fen();
  if ((s.goal === 'L' || s.goal === 'P') && (await know.reached(fen)).includes(s.goal)) return setup(s.goal, n);
  if (s.goal === 'W' || s.goal === 'L') {
    if (s.mate) return null;
    if (onlyMateLeft(fen, his)) return s.goal === 'L' ? { how: 'other', title: 'Won another way', body: 'You did not need the Lucena.', goOn: true } : { how: 'bare', title: 'You won it', body: `Only the mate is left, after ${plural(n, 'move')}.`, goOn: true };
    if (cp !== null && cp >= RESIGN_CP && (s.spar || queenAndPawns(fen, his))) return { how: 'resign', title: 'You won it', body: `Stockfish gives you ${pawns(cp)} and would resign here.`, goOn: true };
    return null;
  }
  const d = await drawn(game, new Map(), know);
  if (d) return d;
  return n >= HOLD_MOVES ? { how: s.goal === 'P' ? 'other' : 'held', title: `Held for ${n} moves`, body: s.goal === 'P' ? 'You did not need the Philidor.' : 'The draw is still there.' } : null;
}

async function answerTo(fen: string, t: TbResult, know: Know): Promise<Move | null> {
  const now = valueOf(t.category), good = t.moves.filter((m) => -valueOf(m.category) === now);
  if (!good.length) return null;
  const hard = now === 0 && men(fen) <= 5 ? await know.replies({ fen, goal: 'H', seen: [], style: 'stubborn' }) : null;
  return new Chess(fen).move(uciOf(hard?.[0] ?? good[0].uci));
}
