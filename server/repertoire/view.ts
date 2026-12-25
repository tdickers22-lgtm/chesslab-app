import { db } from '../db/index';
import { openingSection } from '../../shared/ratings';
import type { DrillCard, LinesView, Named, Place, PlaceMove, ToPick } from '../../shared/openings';
import type { Mark, Source } from './build';
import { dueOpenings, openingCards, type DeckCard } from './deck';
import type { Scores } from './evals';
import { gamesStamp, Moves, openingGames, type OpeningGames, type Played, type Pos } from './games';
import { namesByPosition, nameParts } from './names';
import { planAfter } from './plan';
import { cardRef, linesVersion, scoresOf } from './store';
import { posKey, START_FEN, type Color } from './tree';

export interface Move { move: string; san: string; next: string; nextFen: string; source: Source; n: number; share: number | null; loss: number | null; mark: Mark }
export interface Node { key: string; fen: string; path: string[]; ply: number; mine: boolean; parent: Node | null; by: Move | null; name: string | null; moves: Move[] }
export interface Tree { color: Color; nodes: Map<string, Node>; games: OpeningGames; pos: Map<string, Pos>; scores: Scores; names: Map<string, string> }

const known = new Moves();
const trees = new Map<Color, { stamp: string; tree: Promise<Tree> }>();

export function treeOf(color: Color): Promise<Tree> {
  const rows = db.prepare("SELECT COUNT(*) || ':' || COALESCE(MAX(id), 0) FROM repertoire_moves WHERE active = 1").pluck().get() as string;
  const looked = db.prepare("SELECT COUNT(*) || ':' || COALESCE(SUM(nodes), 0) FROM opening_evals").pluck().get() as string;
  const stamp = [linesVersion(), rows, looked, gamesStamp()].join('|'), had = trees.get(color);
  if (had?.stamp === stamp) return had.tree;
  const tree = makeTree(color);
  trees.set(color, { stamp, tree });
  tree.catch(() => { if (trees.get(color)?.tree === tree) trees.delete(color); });
  return tree;
}
async function makeTree(color: Color): Promise<Tree> {
  const games = await openingGames(), [names, scores] = await Promise.all([namesByPosition(), scoresOf(games)]);
  const edges = new Map<string, Array<{ move: string; san: string; source: Source; n: number; share: number | null; loss: number | null; mark: Mark }>>();
  for (const r of db.prepare('SELECT fen, move, san, source, COALESCE(n, 0) n, share, loss, mark FROM repertoire_moves WHERE color = ? AND active = 1 ORDER BY n DESC, id').all(color) as Array<{ fen: string; move: string; san: string; source: Source; n: number; share: number | null; loss: number | null; mark: Mark }>) {
    const k = posKey(r.fen), list = edges.get(k) ?? edges.set(k, []).get(k)!;
    if (!list.some((x) => x.move === r.move)) list.push(r);
  }
  const me = color === 'white' ? 'w' : 'b', nodes = new Map<string, Node>();
  const make = (fen: string, parent: Node | null, by: Move | null): Node => {
    const key = posKey(fen), node: Node = { key, fen, path: parent ? [...parent.path, by!.san] : [], ply: parent ? parent.ply + 1 : 0, mine: fen.split(' ')[1] === me, parent, by, name: names.get(key) ?? parent?.name ?? null, moves: [] };
    nodes.set(key, node);
    return node;
  };
  const todo: Node[] = [];
  if (edges.size) todo.push(make(START_FEN, null, null));
  for (let at = todo.shift(); at; at = todo.shift()) {
    for (const e of edges.get(at.key) ?? []) {
      const to = known.play(at.fen, e.san);
      if (!to) continue;
      const m: Move = { ...e, next: posKey(to.fen), nextFen: to.fen };
      at.moves.push(m);
      if (!nodes.has(m.next)) todo.push(make(to.fen, at, m));
    }
  }
  return { color, nodes, games, pos: games[color], scores, names };
}

const score = (p: Pick<Pos | Played, 'n' | 'points'> | undefined): number | null => (p?.n ? p.points / p.n : null);

export function sectionOf(color: Color, name: string | null): string {
  const n = name ? nameParts(name) : null;
  return openingSection(color, n?.family, n?.variation);
}

export function nameOn(t: Tree, path: readonly string[]): { fen: string; key: string; name: string | null; last: [string, string] | null; from: string | null; move: string | null } | null {
  let fen = START_FEN, name: string | null = null, last: [string, string] | null = null, from: string | null = null, move: string | null = null;
  for (const san of path) {
    const to = known.play(fen, san);
    if (!to) return null;
    from = fen; move = to.uci; fen = to.fen; last = [to.uci.slice(0, 2), to.uci.slice(2, 4)];
    name = t.names.get(posKey(fen)) ?? name;
  }
  return { fen, key: posKey(fen), name, last, from, move };
}

function answersAt(t: Tree, key: string): string[] {
  const node = t.nodes.get(key);
  if (node?.mine && node.moves.length) return node.moves.filter((m) => m.mark !== 'better').map((m) => m.san);
  const p = t.pos.get(key);
  return p?.mine && p.moves[0] ? [p.moves[0].san] : [];
}

export async function place(color: Color, path: readonly string[]): Promise<Place | null> {
  const t = await treeOf(color), at = nameOn(t, path);
  if (!at) return null;
  const node = t.nodes.get(at.key), pos = t.pos.get(at.key), mine = (at.fen.split(' ')[1] === 'w') === (color === 'white');
  const moves: PlaceMove[] = [], named = (next: string) => { const n = t.names.get(next); return n && n !== at.name ? n : undefined; };
  const own = (move: string) => pos?.moves.find((m) => m.uci === move);
  for (const m of node?.moves ?? []) {
    const p = own(m.move);
    if (m.source === 'masters') { moves.push({ move: m.move, san: m.san, kind: 'masters', n: 0, share: m.share, score: null, loss: null, name: named(m.next) }); continue; }
    moves.push({
      move: m.move, san: m.san, kind: !mine ? 'reply' : m.mark === 'better' ? 'better' : 'line', n: p?.n ?? 0, share: pos ? (p?.n ?? 0) / pos.n : null, score: score(p), loss: mine ? m.loss : null,
      costly: m.mark === 'costly' || undefined, own: m.source === 'choice' || m.source === 'import' ? m.source : undefined, name: named(m.next), answer: mine ? undefined : answersAt(t, m.next),
    });
  }
  for (const p of pos?.moves ?? []) if (!moves.some((m) => m.move === p.uci)) {
    moves.push({ move: p.uci, san: p.san, kind: mine ? 'also' : 'reply', n: p.n, share: p.n / pos!.n, score: score(p), loss: mine ? t.scores.loss(at.key, p.uci, p.next, p.san)?.loss ?? null : null, name: named(p.next), answer: mine ? undefined : answersAt(t, p.next) });
  }
  const line = moves.filter((m) => m.kind === 'line');

  const from = !mine && at.from ? t.nodes.get(posKey(at.from)) : undefined, his = from?.moves.filter((m) => m.mark !== 'better') ?? [];
  const other = from && !his.some((m) => m.move === at.move) ? { fen: from.fen, move: at.move!, san: path[path.length - 1], line: his.map((m) => m.san) } : undefined;
  return {
    color, key: at.key, fen: at.fen, path: [...path], mine, name: at.name, n: pos?.n ?? 0, score: score(pos), expected: pos?.n ? pos.expected / pos.n : null, moves,
    pick: !mine || line.some((m) => m.own) ? null : line.some((m) => m.costly) ? 'costly' : line.length > 1 ? 'several' : null,
    other, plan: await planAfter(path, at.fen, !mine, t.games.games.filter((g) => g.color === color)),
  };
}

export async function linesView(color: Color, now = Date.now()): Promise<LinesView> {
  const t = await treeOf(color), cards = openingCards(color), due = new Map<string, number>(), pick: ToPick[] = [];
  const at = (c: DeckCard) => t.nodes.get(c.ref.slice(color.length + 1));
  for (const c of dueOpenings(now)) { const n = c.data.color === color ? at(c) : undefined; if (n?.name) { const p = nameParts(n.name); for (const k of new Set([p.family, `${p.family}|${p.variation ?? ''}`])) due.set(k, (due.get(k) ?? 0) + 1); } }
  const family = new Map<string, Named>(), parts = new Map<string, Named>();
  for (const n of t.nodes.values()) {
    const pos = t.pos.get(n.key), costly = n.mine ? n.moves.find((m) => m.mark === 'costly') : undefined, better = n.moves.find((m) => m.mark === 'better');
    if (costly && better) pick.push({ key: n.key, path: n.path, name: n.name, n: pos?.n ?? 0, san: costly.san, loss: costly.loss, better: better.san });
    if (!n.name || !pos || pos.n < 3 || n.name === n.parent?.name) continue;
    const { family: f, variation: v } = nameParts(n.name), key = `${f}|${v ?? ''}`;

    const after = n.mine ? null : pos.moves[0];
    const one: Named = { id: sectionOf(color, n.name), name: v ?? f, path: n.path, n: pos.n, score: pos.points / pos.n, expected: pos.expected / pos.n, due: due.get(v ? key : f) ?? 0, reply: after ? { san: after.san, share: after.n / pos.n } : null, parts: [] };
    if (!family.has(f)) family.set(f, { ...one, id: openingSection(color, f), name: f, due: due.get(f) ?? 0, parts: [] });
    if (v) { const had = parts.get(key); if (!had || had.n < one.n) parts.set(key, one); }
  }
  for (const [key, p] of parts) family.get(key.split('|')[0])!.parts.push(p);
  const byGames = (a: { n: number }, b: { n: number }) => b.n - a.n;
  for (const f of family.values()) f.parts.sort(byGames);
  return {
    color, games: t.games.games.filter((g) => g.color === color).length, openings: [...family.values()].sort(byGames), pick: pick.filter((p) => p.n >= 3).sort(byGames),
    positions: cards.length, learned: cards.filter((c) => c.reps > 0).length,
    added: db.prepare("SELECT COUNT(*) FROM repertoire_moves WHERE color = ? AND source = 'import' AND active = 1").pluck().get(color) as number,
  };
}

export interface AskFor { color?: Color;  line?: string;  from?: string[];  after?: string;  seen?: string[];  again?: string[];  extra?: boolean }
const under = (n: Node, key: string): boolean => { for (let at: Node | null = n; at; at = at.parent) if (at.key === key) return true; return false; };

export async function nextCard(q: AskFor, now = Date.now()): Promise<DrillCard | null> {
  const trees = new Map<Color, Tree>();
  for (const color of ['white', 'black'] as const) if (!q.color || q.color === color) trees.set(color, await treeOf(color));
  const from = q.from && q.color ? nameOn(trees.get(q.color)!, q.from)?.key : undefined;
  if (q.from && !from) return null;
  const node = (c: DeckCard) => trees.get(c.data.color)?.nodes.get(c.ref.slice(c.data.color.length + 1));
  const wanted = (c: DeckCard) => {
    const n = node(c);
    if (!n || !n.moves.length || (from && !under(n, from))) return false;
    if (!q.line) return true;
    const id = sectionOf(c.data.color, n.name).slice(`openings.${c.data.color}.`.length);
    return id === q.line || id.startsWith(`${q.line}.`);
  };
  const seen = new Set(q.seen ?? []), again = new Set(q.again ?? []), now0 = dueOpenings(now), is = new Set(now0.map((c) => c.ref));
  const due = [...(again.size ? openingCards(q.color).filter((c) => again.has(c.ref) && !is.has(c.ref)) : []), ...now0].filter(wanted), dueRefs = new Set(due.map((c) => c.ref));
  let pool = due.filter((c) => !seen.has(c.ref));
  if (!pool.length && q.extra) pool = openingCards(q.color).filter((c) => !seen.has(c.ref) && wanted(c)).sort((a, b) => b.data.n - a.data.n);
  if (!pool.length) return null;

  const below = (n: Node, color: Color): DeckCard[] => {
    const t = trees.get(color)!, to = new Set(n.moves.flatMap((m) => t.nodes.get(m.next)?.moves ?? []).map((r) => cardRef(color, r.next)));
    return pool.filter((c) => to.has(c.ref));
  };
  let card: DeckCard | undefined;
  if (q.after) {
    const cut = q.after.indexOf('|'), color = q.after.slice(0, cut) as Color, n = trees.get(color)?.nodes.get(q.after.slice(cut + 1));
    if (n) card = below(n, color).sort((a, b) => b.data.n - a.data.n)[0];
  }
  card ??= pool[0];
  const t = trees.get(card.data.color)!, n = node(card)!, pos = t.pos.get(n.key);
  const right = n.moves.filter((m) => m.mark !== 'better'), reply = t.nodes.get(right[0].next), answers = reply?.moves.filter((m) => m.source !== 'masters') ?? [], sum = t.pos.get(right[0].next)?.n ?? 0;
  const setup = n.parent && n.by ? { fen: n.parent.fen, move: n.by.move } : null;
  return {
    ref: card.ref, color: card.data.color, fen: n.fen, path: n.path, setup, moves: right.map((m) => ({ move: m.move, san: m.san })), name: n.name, section: sectionOf(card.data.color, n.name),
    n: pos?.n ?? 0, stats: (pos?.moves ?? []).slice(0, 6).map((m) => ({ san: m.san, n: m.n, score: score(m), costly: n.moves.some((x) => x.move === m.uci && x.mark === 'costly') || undefined })), masters: null,
    after: answers.slice(0, 3).map((m) => ({ san: m.san, share: sum ? m.n / sum : 0, answer: answersAt(t, m.next) })),
    plan: await planAfter([...n.path, right[0].san], right[0].nextFen, true, t.games.games.filter((g) => g.color === t.color)),
    last: !(reply?.moves ?? []).some((r) => t.nodes.get(r.next)?.moves.length), extra: !dueRefs.has(card.ref), left: due.filter((c) => !seen.has(c.ref)).length,
  };
}
