import { Chess } from 'chess.js';
import type { Played, Pos } from './games';
import { LOOKED, verdict, type Scores } from './evals';
import { applyUci, posKey, START_FEN, type Color } from './tree';

export const MIN_GAMES = 3, MOST = 0.6, MOST_GAMES = 5, SOME = 0.2, RARE = 0.01, FIRST_PLIES = 16;

export type Source = 'games' | 'choice' | 'import' | 'engine' | 'masters';
export type Mark = 'costly' | 'better' | null;
export interface Line { color: Color; fen: string; move: string; san: string; parent_fen: string; source: Source; n: number; share: number | null; loss: number | null; nodes: number; mark: Mark;  path: string[] }
export interface Pick { move: string; san: string }
export interface Added { fen: string; move: string; san: string }
export interface MasterReply { san: string; share: number }
export interface BuildInput {
  color: Color;
  games: Map<string, Pos>;
  scores: Scores;

  choices?: Map<string, Pick>;

  added?: readonly Added[];

  masters?: (sans: string[]) => Promise<MasterReply[] | null>;
}

export const counts = (p: Pos): boolean => p.n >= MIN_GAMES || (p.recent > 0 && p.ply < FIRST_PLIES);

export function usual(p: Pos): Played | null {
  if (p.n >= MOST_GAMES && p.moves[0].n / p.n >= MOST) return p.moves[0];
  if (p.recent < MOST_GAMES) return null;
  const late = [...p.moves].sort((a, b) => b.recent - a.recent)[0];
  return late.recent / p.recent >= MOST ? late : null;
}

type Own = Pick & { source: Source; mark: Mark; n: number; share: number | null; loss: number | null; nodes: number };

export function decide(p: Pos, scores: Scores): Own[] {
  const own = (m: Played, mark: Mark = null): Own => {
    const v = scores.loss(p.key, m.uci, m.next, m.san);
    return { move: m.uci, san: m.san, source: 'games', mark, n: m.n, share: m.n / p.n, loss: v?.loss ?? null, nodes: v?.nodes ?? 0 };
  };

  const sound = (m: Own) => (p.n < MIN_GAMES ? verdict(m) === 'sound' : verdict(m) !== 'costly');
  const lots = p.recent >= MOST_GAMES;
  const often = p.moves.filter((m) => (lots ? m.recent / p.recent : m.n / p.n) >= SOME).map((m) => own(m)).filter(sound);
  const top = usual(p), first = top ? own(top) : null;
  if (first && sound(first)) return p.moves[0].n / p.n >= MOST && p.n >= MOST_GAMES ? [first] : [first, ...often.filter((m) => m.move !== first.move)];
  if (!first && often.length) return often;

  if (!first && p.n < MIN_GAMES) return [];
  const costly = first ?? own(p.moves[0]);
  costly.mark = 'costly';
  const other = often.find((m) => m.move !== costly.move && m.loss !== null);
  if (other) return [costly, { ...other, mark: 'better' }];
  const best = scores.get(p.key)?.best, to = best && best !== costly.move ? applyUci(p.fen, best) : null;
  if (!to) return [costly];
  const his = p.moves.find((m) => m.uci === to.uci);
  return [costly, { move: to.uci, san: to.san, source: his ? 'games' : 'engine', mark: 'better', n: his?.n ?? 0, share: his ? his.n / p.n : 0, loss: 0, nodes: costly.nodes }];
}

export async function buildLines(q: BuildInput): Promise<Line[]> {
  const { color, games, scores } = q, me = color === 'white' ? 'w' : 'b';
  const added = new Map<string, Added[]>();
  for (const a of q.added ?? []) (added.get(posKey(a.fen)) ?? added.set(posKey(a.fen), []).get(posKey(a.fen))!).push(a);
  const out: Line[] = [], done = new Set<string>();
  const todo: Array<{ fen: string; parent: string; sans: string[] }> = [{ fen: START_FEN, parent: '', sans: [] }];
  const lossOf = (fen: string, move: string, san: string) => { const to = applyUci(fen, move); return to ? scores.loss(posKey(fen), move, posKey(to.fen), san) : null; };
  for (let at = todo.shift(); at; at = todo.shift()) {
    const key = posKey(at.fen);
    if (done.has(key)) continue;
    done.add(key);
    const p = games.get(key), extra = added.get(key) ?? [], base = { color, fen: at.fen, parent_fen: at.parent, path: at.sans };
    const put = (l: Omit<Line, 'color' | 'fen' | 'parent_fen' | 'path'>, on = true) => {
      out.push({ ...base, ...l });
      if (!on) return;
      const to = applyUci(at!.fen, l.move);
      if (to) todo.push({ fen: to.fen, parent: at!.fen, sans: [...at!.sans, l.san] });
    };
    if (at.fen.split(' ')[1] === me) {
      const pick = q.choices?.get(key), mine = pick ?? extra[0];
      if (mine) {
        const m = p?.moves.find((x) => x.uci === mine.move), v = lossOf(at.fen, mine.move, mine.san);
        put({ move: mine.move, san: mine.san, source: pick ? 'choice' : 'import', mark: v && v.nodes >= LOOKED && verdict(v) === 'costly' ? 'costly' : null, n: m?.n ?? 0, share: p ? (m?.n ?? 0) / p.n : null, loss: v?.loss ?? null, nodes: v?.nodes ?? 0 });
      } else if (p && counts(p)) for (const m of decide(p, scores)) put(m);
      continue;
    }
    const met = (p?.moves ?? []).filter((m) => m.n / p!.n >= RARE || (m.recent > 0 && at!.sans.length < FIRST_PLIES));
    for (const m of met) put({ move: m.uci, san: m.san, source: 'games', mark: null, n: m.n, share: m.n / p!.n, loss: null, nodes: 0 });
    for (const a of extra) if (!met.some((m) => m.uci === a.move)) put({ move: a.move, san: a.san, source: 'import', mark: null, n: 0, share: 0, loss: null, nodes: 0 });

    if (q.masters && p && p.n >= MIN_GAMES && at.sans.length < FIRST_PLIES) {
      const known = new Set([...met.map((m) => m.san), ...extra.map((a) => a.san)]);
      for (const r of (await q.masters(at.sans)) ?? []) {
        if (r.share < RARE || known.has(r.san)) continue;
        try { const m = new Chess(at.fen).move(r.san); put({ move: m.from + m.to + (m.promotion ?? ''), san: m.san, source: 'masters', mark: null, n: 0, share: r.share, loss: null, nodes: 0 }, games.has(posKey(m.after))); } catch {  }
      }
    }
  }
  return out;
}

export function coverage(games: ReadonlyArray<{ color: Color; steps: ReadonlyArray<{ key: string; uci: string }> }>, lines: readonly Line[], moves = 6): { asked: number; followed: number; known: number } {
  const right = new Map<string, Set<string>>();
  for (const l of lines) { const k = `${l.color}|${posKey(l.fen)}`; (right.get(k) ?? right.set(k, new Set()).get(k)!).add(l.move); }
  let asked = 0, followed = 0, known = 0;
  for (const g of games) {
    const own = g.steps.filter((_, i) => (i % 2 === 0) === (g.color === 'white')).slice(0, moves);
    for (const s of own) {
      const r = right.get(`${g.color}|${s.key}`);
      asked++;
      if (r) known++;
      if (r?.has(s.uci)) followed++;
    }
  }
  return { asked, followed, known };
}
