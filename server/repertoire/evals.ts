import fs from 'node:fs';
import path from 'node:path';
import { db } from '../db/index';
import { DATA_DIR } from '../db/paths';
import { analysisPool } from '../engine/pool';
import { slot } from '../engine/slot';
import { expectedPoints, type Rating } from '../../shared/parity/expected';
import { breather, type OpeningGames, type Pos } from './games';

export const NODES = 1_000_000;

export const LOOKED = 150_000;

export const MAX_LOSS = 0.04;

export const DEEP = 5_000_000, SURELY = 0.08;
export type Verdict = 'sound' | 'maybe' | 'costly';
export const verdict = (v: { loss: number | null; nodes: number } | null): Verdict =>
  !v || v.loss === null || v.loss <= MAX_LOSS ? 'sound' : v.loss > SURELY || v.nodes >= DEEP ? 'costly' : 'maybe';

export interface Score {  cp: number; best: string | null;  nodes: number }
export interface Loss { loss: number; best: string | null; nodes: number }

export class Scores {
  constructor(private at: Map<string, Score>, private rating: Rating) {}
  get(key: string): Score | undefined { return this.at.get(key); }

  loss(key: string, uci: string, next: string, san = ''): Loss | null {
    if (san.endsWith('#')) return { loss: 0, best: uci, nodes: NODES };
    const a = this.at.get(key), b = this.at.get(next);
    if (a && a.best === uci) return { loss: 0, best: uci, nodes: a.nodes };
    if (!a || !b) return null;
    const side = key.split(' ')[1] === 'w' ? 1 : -1;
    const loss = Math.max(0, expectedPoints(side * a.cp, this.rating) - expectedPoints(side * b.cp, this.rating));
    return { loss, best: a.best, nodes: Math.min(a.nodes, b.nodes) };
  }

  expected(key: string): number | null {
    const a = this.at.get(key);
    return a ? expectedPoints((key.split(' ')[1] === 'w' ? 1 : -1) * a.cp, this.rating) : null;
  }
}

const middle = (xs: number[]): number => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
export async function loadScores(games: OpeningGames, rating: Rating): Promise<Scores> {
  const found = new Map<string, { cps: number[]; best: Map<string, number> }>(), rest = breather();

  const rows = db.prepare('SELECT ply, cp, best_move best FROM evals WHERE game_id = ? AND ply <= 25 AND cp IS NOT NULL ORDER BY ply');
  for (const g of games.games) {
    for (const r of rows.all(g.id) as Array<{ ply: number; cp: number; best: string | null }>) {
      const key = g.steps[r.ply - 1]?.key;
      if (!key) continue;
      const f = found.get(key) ?? found.set(key, { cps: [], best: new Map() }).get(key)!;
      f.cps.push(r.cp);
      if (r.best) f.best.set(r.best, (f.best.get(r.best) ?? 0) + 1);
    }
    const pause = rest();
    if (pause) await pause;
  }
  const at = new Map<string, Score>();
  for (const [key, f] of found) at.set(key, { cp: middle(f.cps), best: [...f.best].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null, nodes: 0 });
  for (const r of db.prepare('SELECT pos, cp, best, nodes FROM opening_evals').all() as Array<Score & { pos: string }>) at.set(r.pos, { cp: r.cp, best: r.best, nodes: r.nodes });
  return new Scores(at, rating);
}

export interface EvalRow { pos: string; nodes: number; cp: number; best: string | null }

export function saveEval(r: EvalRow): boolean {
  return db.prepare(`INSERT INTO opening_evals (pos, nodes, cp, best, ts) VALUES (@pos, @nodes, @cp, @best, @ts)
    ON CONFLICT(pos) DO UPDATE SET nodes = excluded.nodes, cp = excluded.cp, best = excluded.best, ts = excluded.ts WHERE excluded.nodes > nodes`).run({ ...r, ts: Date.now() }).changes > 0;
}

export function unseen(keys: Iterable<string>, nodes = NODES): string[] {
  const has = db.prepare('SELECT 1 FROM opening_evals WHERE pos = ? AND nodes >= ?');
  return [...new Set(keys)].filter((k) => !has.get(k, nodes));
}

export function wanted(games: OpeningGames, counts: (p: Pos) => boolean, some: number): string[] {
  const out: Array<[number, string]> = [];
  for (const book of [games.white, games.black]) for (const p of book.values()) {
    if (!p.mine || !counts(p)) continue;
    const often = p.moves.filter((m, i) => i === 0 || m.n / p.n >= some || (p.recent > 0 && m.recent / p.recent >= some));
    out.push([p.n, p.key], ...often.filter((m) => !m.san.endsWith('#')).map((m): [number, string] => [p.n, m.next]));
  }
  return [...new Set(out.sort((a, b) => b[0] - a[0]).map(([, k]) => k))];
}
const MATE_CP = 10_000;

export async function look(key: string, nodes = NODES, fast = false): Promise<EvalRow | null> {
  const search = () => analysisPool().with((e) => e.evaluate(`${key} 0 1`, { nodes, multipv: 1, fresh: true }));
  const [top] = await slot.background(() => (fast ? slot.interactiveEngines(search) : search()));
  if (!top) return null;
  const own = top.mate !== null ? (top.mate > 0 ? MATE_CP - top.mate : -MATE_CP - top.mate) : top.cp ?? 0;
  const row = { pos: key, nodes, cp: (key.split(' ')[1] === 'w' ? 1 : -1) * own, best: top.bestMove && top.bestMove !== '(none)' ? top.bestMove : null };
  saveEval(row);
  return row;
}

export const evalFile = (): string => path.join(DATA_DIR, 'opening-evals.jsonl');
export function readEvalFile(file = evalFile()): number {
  if (!fs.existsSync(file)) return 0;
  let n = 0;
  db.transaction(() => {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      try { const r = JSON.parse(line) as EvalRow; if (typeof r.pos === 'string' && Number.isInteger(r.nodes) && Number.isInteger(r.cp)) { if (saveEval(r)) n++; } } catch {  }
    }
  })();
  return n;
}
