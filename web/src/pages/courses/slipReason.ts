import { Chess, type Move } from 'chess.js';
import { materialAfterLine } from '../../../../shared/chess/material';
import { replyIdea } from '../../../../shared/chess/replyIdea';
import type { Say } from '../../../../shared/lessonShape';
import type { TrainerState } from '../../trainer/trainer';
import { moveOf, pct } from '../../trainer/say';

const NAME: Record<string, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

const SHOWN = 6;

function walk(fen: string, uci: readonly string[]): Move[] {
  const c = new Chess(fen), out: Move[] = [];
  try { for (const u of uci) out.push(c.move(moveOf(u))); } catch {  }
  return out;
}

function pieces(list: readonly string[]): string {
  const said = ['q', 'r', 'b', 'n', 'p'].flatMap((p) => { const n = list.filter((x) => x === p).length; return n ? [n === 1 ? `a ${NAME[p]}` : `${['two', 'three', 'four', 'five', 'six', 'seven', 'eight'][n - 2]} ${NAME[p]}s`] : []; });
  return said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said[said.length - 1]}` : said[0] ?? '';
}

export interface Balance {  at: number;  gain: number; text: string }

export function balance(fen: string, uci: readonly string[]): Balance | null {
  const moves = walk(fen, uci), after = moves.map((_, i) => materialAfterLine(fen, uci.slice(0, i + 1) as string[]));
  let best: { at: number; gain: number } | null = null;
  for (let i = 0; i < Math.min(SHOWN, moves.length); i++) {
    const gain = after[i].delta;

    if (Math.abs(gain) < 1 || after[i].haircut !== 0 || moves[i + 1]?.captured || moves.slice(0, i + 1).some((m) => m.promotion)) continue;
    if (after.slice(i).every((x) => x.delta * Math.sign(gain) >= Math.abs(gain)) && Math.abs(gain) > Math.abs(best?.gain ?? 0)) best = { at: i + 1, gain };
  }
  if (!best) return null;
  const { at, gain } = best, end = at;
  const took = moves.slice(0, end).flatMap((m, i) => (m.captured && i % 2 === 0 ? [m.captured] : [])), gave = moves.slice(0, end).flatMap((m, i) => (m.captured && i % 2 === 1 ? [m.captured] : []));
  const cancel = (same: (a: string, b: string) => boolean) => { for (let i = took.length - 1; i >= 0; i--) { const j = gave.findIndex((g) => same(took[i], g)); if (j >= 0) { took.splice(i, 1); gave.splice(j, 1); } } };
  cancel((a, b) => a === b); cancel((a, b) => 'nb'.includes(a) && 'nb'.includes(b));
  const [more, less] = gain > 0 ? [took, gave] : [gave, took];
  if (!more.length) return null;
  return { at, gain, text: more.join() === 'r' && /^[nb]$/.test(less.join()) ? 'the exchange' : `${pieces(more)}${less.length ? ` for ${pieces(less)}` : ''}` };
}

export interface Answers {  was?: readonly string[] | null; best?: readonly string[] | null;  before?: number | null; after?: number | null }

export function slipReasons(fen: string, was: string, best: string, a: Answers): Say[] {
  const his = walk(fen, [was, ...(a.was ?? [])]), good = walk(fen, [best, ...(a.best ?? [])]), out: Say[] = [];
  const say = (text: string, moves: Move[], n: number) => { out.push({ text, proof: [], show: { line: moves.slice(0, Math.max(2, n)).map((m) => m.san) } }); };
  const him = fen.split(' ')[1] === 'b' ? 'White' : 'Black', reply = his[1], mateIn = (l: Move[]) => l.findIndex((m) => m.san.endsWith('#')), bare = (m: Move) => m.san.replace('#', '');
  if (!his[0] || !good[0]) return out;
  if (reply) {
    const mate = mateIn(his), lost = balance(fen, [was, ...a.was!]), idea = replyIdea(his[0].after, a.was!);
    if (mate === 1) say(`After ${his[0].san} ${him} mates with ${bare(reply)}.`, his, 2);
    else if (mate > 1 && mate % 2 === 1) say(`After ${his[0].san} ${him} plays ${reply.san} and mates.`, his, mate + 1);
    else if (lost && lost.gain < 0) say(`After ${his[0].san} ${him} has ${reply.san}${idea ? `, ${idea}` : ''}, and you lose ${lost.text}.`, his, lost.at);
    else if (idea) say(`After ${his[0].san} ${him} has ${reply.san}, ${idea}.`, his, 4);
    else say(`After ${his[0].san} ${him} has ${reply.san}.${typeof a.before === 'number' && typeof a.after === 'number' ? ` From there you score about ${pct(a.after)}. With ${good[0].san} it is ${pct(a.before)}.` : ''}`, his, 4);
  }
  const m = good[0], mate = mateIn(good), won = balance(fen, [best, ...(a.best ?? [])]);

  const now = new Chess(m.after), can = !!reply && now.moves({ verbose: true }).some((x) => x.from === reply.from && x.to === reply.to);
  if (mate === 0) say(`${bare(m)} is mate.`, good, 1);
  else if (mate > 0 && mate % 2 === 0) say(`${m.san} mates in ${mate / 2 + 1}.`, good, mate + 1);
  else if (won && won.gain > 0) say(`${m.san} wins ${won.text}.`, good, won.at);
  else if (reply && m.captured && m.to === reply.from) say(`${m.san} takes that ${NAME[m.captured]} first.`, good, 4);
  else if (reply?.captured && m.from === reply.to) say(`${m.san} gets the ${NAME[m.piece]} out of the way first.`, good, 4);

  else if (reply?.piece === 'p' && !reply.captured && m.to === reply.to && Math.abs(+reply.to[1] - +reply.from[1]) === 1) say(`${m.san} blocks that pawn.`, good, 4);

  else if (reply && !can && !now.isCheck() && reply.to !== his[0].to) say(`After ${m.san} there is no ${bare(reply)}.`, good, 4);
  else if (good[1]) say(`After ${m.san} best play goes ${good.slice(1, 4).map((x) => x.san).join(' ')}.`, good, 4);
  return out;
}

export function trapOf<T extends { uci: string }>(s: Pick<TrainerState, 'side'>, traps: readonly T[] | undefined): T | undefined {
  const his = s.side?.frames[0]?.last;
  return his && traps?.find((x) => x.uci.slice(0, 4) === his[0] + his[1]);
}

export function warned(s: TrainerState, traps: readonly { uci: string; say: Say }[] | undefined): TrainerState {
  const trap = trapOf(s, traps);
  return trap && s.phase !== 'done' && s.said?.tone === 'wrong' ? { ...s, said: { ...s.said, body: trap.say.text.replace(/\u2026(?=\w)/g, '\u2026\u2060') } } : s;
}
