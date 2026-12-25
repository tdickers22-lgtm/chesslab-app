import { getMeta, setMeta } from '../db/index';
import { SPAR_META_KEY } from '../coach/book';
import type { LeftLine, ProblemLine } from '../../shared/openings';
import { LOOKED, verdict } from './evals';
import { breather, type Past, type Pos } from './games';
import { choices, COLORS } from './store';
import { applyUci, type Color } from './tree';
import { nameOn, treeOf, type Tree } from './view';

const GAMES = 10, SIGMA = 1.28, SHOWN = 4;

const SAME = 0.5;

const through = (t: Tree, key: string): Past[] => t.games.games.filter((g) => g.color === t.color && g.steps.some((s) => s.key === key));

export const deficit = (p: Pick<Pos, 'n' | 'points' | 'expected'>): number => (p.expected - p.points) / Math.sqrt(p.n * 0.22);

function pathTo(g: Past, key: string): string[] { const out: string[] = []; for (const s of g.steps) { if (s.key === key) break; out.push(s.san); } return out; }

function usualPath(games: readonly Past[], key: string): string[] {
  const n = new Map<string, number>();
  for (const g of games) { const p = pathTo(g, key).join(' '); n.set(p, (n.get(p) ?? 0) + 1); }
  const top = [...n].sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? top.split(' ') : [];
}

export async function problemLines(colors: readonly Color[] = COLORS): Promise<ProblemLine[]> {
  const out: Array<ProblemLine & { z: number }> = [], armed = armedLine(), rest = breather();
  for (const color of colors) {
    const t = await treeOf(color), taken: Array<Set<string>> = [], mine = choices(color);
    const found = [...t.pos.values()].filter((p) => p.mine && p.ply >= 2 && p.ply <= 16 && p.n >= GAMES && deficit(p) >= SIGMA).sort((a, b) => deficit(b) - deficit(a) || a.ply - b.ply);
    for (const p of found) {
      if (taken.length >= SHOWN) break;
      const pause = rest();
      if (pause) await pause;
      const games = through(t, p.key), ids = new Set(games.map((g) => g.id));
      if (taken.some((x) => { let both = 0; for (const id of ids) if (x.has(id)) both++; return both > SAME * Math.min(ids.size, x.size); })) continue;
      taken.push(ids);
      const path = usualPath(games, p.key), at = nameOn(t, path);
      if (!at) continue;

      let instead: ProblemLine['instead'] = null, most = 0;
      const count = new Map<string, number>();
      for (const g of games) { let on = false; for (const s of g.steps) { if (s.key === p.key) on = true; if (on && t.pos.get(s.key)?.mine) { const k = `${s.key}|${s.uci}`; count.set(k, (count.get(k) ?? 0) + 1); } } }
      for (const [k, n] of count) {
        const cut = k.lastIndexOf('|'), key = k.slice(0, cut), uci = k.slice(cut + 1), q = t.pos.get(key)!, m = q.moves.find((x) => x.uci === uci)!;
        const v = t.scores.loss(key, uci, m.next, m.san);
        if (n < 3 || !v || verdict(v) !== 'costly' || !v.best || v.nodes < LOOKED || n * v.loss <= most) continue;
        const pick = mine.get(key), better = applyUci(q.fen, pick && pick.move !== uci ? pick.move : v.best);
        if (!better) continue;
        most = n * v.loss;
        const way = usualPath(games.filter((g) => g.steps.some((s) => s.key === key)), key), to = nameOn(t, way);
        if (to) instead = { path: way, fen: to.fen, san: m.san, move: uci, n, loss: v.loss, better: better.san, betterMove: better.uci, chosen: pick?.move === better.uci };
      }
      const id = `${color}|${p.key}`;
      out.push({ id, color, name: at.name ?? 'Your first moves', path, fen: at.fen, last: at.last, n: p.n, score: p.points / p.n, expected: p.expected / p.n, instead, worth: t.scores.get(p.key)?.nodes ? t.scores.expected(p.key) : null, armed: armed === id, z: deficit(p) });
    }
  }
  return out.sort((a, b) => b.z - a.z).map(({ z: _z, ...p }) => p);
}

interface Armed { system?: string; name?: string; path?: string[]; coachColor?: Color }
const armedNow = (): Armed | null => { try { return JSON.parse(getMeta(SPAR_META_KEY) || 'null') as Armed | null; } catch { return null; } };
const armedLine = (): string | null => armedNow()?.system ?? null;

export function nextSpar(): { name: string; path: string[]; color: Color } | null {
  const a = armedNow();
  return a?.path && a.coachColor ? { name: a.name ?? '', path: a.path, color: a.coachColor === 'white' ? 'black' : 'white' } : null;
}
export async function arm(id: string | null): Promise<boolean> {
  if (id === null) { setMeta(SPAR_META_KEY, ''); return true; }
  const color = id.slice(0, id.indexOf('|')) as Color, key = id.slice(id.indexOf('|') + 1);
  if (!COLORS.includes(color)) return false;
  const t = await treeOf(color), games = through(t, key);
  if (!games.length) return false;

  const n = new Map<string, number>();
  for (const g of games) { const at = g.steps.findIndex((s) => s.key === key), line = g.steps.slice(0, at + 8).map((s) => s.san).join(' '); n.set(line, (n.get(line) ?? 0) + 1); }
  const lines = [...n].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([l]) => l.split(' '));
  const path = usualPath(games, key), name = nameOn(t, path)?.name ?? '';
  setMeta(SPAR_META_KEY, JSON.stringify({ system: id, name, path, coachColor: color === 'white' ? 'black' : 'white', lines, armedAt: Date.now() }));
  return true;
}

export async function leftLines(limit = 30, games = 600): Promise<{ left: LeftLine[]; scanned: number; followed: number }> {
  const rows = new Map<string, LeftLine>();
  let scanned = 0, followed = 0;
  const trees = new Map<Color, Tree>();
  for (const color of COLORS) trees.set(color, await treeOf(color));
  for (const g of trees.get('white')!.games.games.slice(0, games)) {
    const t = trees.get(g.color)!;
    if (!t.nodes.size) continue;
    scanned++;
    let left = false;
    for (const [i, s] of g.steps.entries()) {
      const node = t.nodes.get(s.key);
      if (!node) break;
      if (!node.mine || !node.moves.length) continue;
      if (node.moves.some((m) => m.move === s.uci)) continue;
      left = true;
      const k = `${g.color}|${s.key}|${s.uci}`, had = rows.get(k), path = g.steps.slice(0, i).map((x) => x.san);
      if (had) { had.n++; break; }
      const pos = t.pos.get(s.key), m = pos?.moves.find((x) => x.uci === s.uci), at = nameOn(t, path);
      rows.set(k, { color: g.color, fen: node.fen, path, name: at?.name ?? null, played: { move: s.uci, san: s.san }, line: node.moves.filter((x) => x.mark !== 'costly').map((x) => x.san), n: 1, last: { id: g.id, url: g.url, ts: g.ts }, loss: m ? t.scores.loss(s.key, s.uci, m.next, s.san)?.loss ?? null : null });
      break;
    }
    if (!left) followed++;
  }
  return { left: [...rows.values()].sort((a, b) => b.n - a.n || b.last.ts - a.last.ts).slice(0, limit), scanned, followed };
}
