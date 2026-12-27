import { MODEL } from '../../shared/parity/model';

export const PLAN_ID = 'v3';

export type Pass = 'sketch' | 'settle' | 'confirm' | 'threat';

export interface Budget { nodes: number; lines: number }
export interface Plan {
  sketch: Budget;

  chunk: number;

  rounds: readonly number[];

  runs: number;

  doubt: number;

  doubtShare: number;

  swing: number;

  confirm: number;

  confirmBelow: number;

  maxConfirmed: number;

  confirmWeight: number;

  judge: Budget;

  maxJudged: number;

  depths: number;

  maxOffers: number;
  maxTricks: number;
}

export const PLAN: Readonly<Plan> = Object.freeze({
  sketch: { nodes: 8_000, lines: 2 },
  chunk: 8,
  rounds: [34_000, 34_000],
  runs: 8,
  doubt: 120_000,
  doubtShare: 1 / 3,
  swing: 0.04,
  confirm: 100_000,
  confirmBelow: 0.16,
  maxConfirmed: 24,
  confirmWeight: 0.75,
  judge: { nodes: 50_000, lines: 2 },
  maxJudged: 10,
  depths: 5,
  maxOffers: 2,
  maxTricks: 4,
});

export interface Step { index: number; nodes: number; lines: number; discard?: boolean;

  second?: boolean;
}
export interface Unit {
  key: string;
  pass: Pass;

  own: number[];

  next: number | null;

  judged?: readonly number[];
}

export interface PlanPosition {

  exact: boolean;

  over: boolean;
}

export interface PlanMove {
  uci: string;

  book: boolean;

  choice: () => boolean;

  recapture: boolean;

  offer: () => boolean;
}

export interface Found {
  cp: number;
  cp2: number | null;
  best: string;

  swing?: number;
}

export interface PlanGame {
  pos: readonly PlanPosition[];
  moves: readonly PlanMove[];

  first: 'w' | 'b';

  points: (side: 'w' | 'b', cp: number) => number;
}

type Game = Pick<PlanGame, 'first' | 'points'>;
const moverOf = (m: number, first: 'w' | 'b'): 'w' | 'b' => ((m % 2 === 0) === (first === 'w') ? 'w' : 'b');

const worth = (g: Game, m: number, cp: number): number => { const s = moverOf(m, g.first); return g.points(s, s === 'w' ? cp : -cp); };

const lossAt = (g: Game, m: number, at: (i: number) => Found): number => Math.max(0, worth(g, m, at(m).cp) - worth(g, m, at(m + 1).cp));

export function sketchUnits(pos: readonly PlanPosition[], plan: Plan = PLAN): Unit[] {
  const out: Unit[] = [];
  for (let from = 0; from < pos.length; from += plan.chunk) {
    const to = Math.min(pos.length, from + plan.chunk);
    const own = Array.from({ length: to - from }, (_, i) => from + i).filter((i) => !pos[i].over);
    if (own.length) out.push({ key: `sketch${from}`, pass: 'sketch', own, next: to < pos.length && !pos[to].over ? to : null });
  }
  return out;
}

export function decided(before: number, after: number): boolean {
  return (before < 0.015 && after < 0.015) || (before > 0.985 && after > 0.985);
}

export function settleIndexes(game: PlanGame, sketch: readonly Found[]): number[] {
  const { pos, moves } = game;
  const matters = (m: number) => m >= 0 && m < moves.length && !moves[m].book && !decided(worth(game, m, sketch[m].cp), worth(game, m, sketch[m + 1].cp));
  return pos.flatMap((p, i) => (!p.over && !p.exact && (matters(i - 1) || matters(i)) ? [i] : []));
}

export function settleUnits(indexes: readonly number[], pos: readonly PlanPosition[], plan: Plan = PLAN, judged: readonly number[] = []): Unit[] {
  const k = Math.min(plan.runs, Math.ceil(indexes.length / 4));
  return Array.from({ length: k }, (_, u) => {
    const own = indexes.slice(Math.round((u * indexes.length) / k), Math.round(((u + 1) * indexes.length) / k));
    const after = own[own.length - 1] + 1;
    return { key: `settle${own[0]}`, pass: 'settle' as const, own, next: after < pos.length && !pos[after].over && !pos[after].exact ? after : null, judged: judged.filter((i) => own.includes(i)) };
  });
}

const LINES = [MODEL.lines.excellent, MODEL.lines.inaccuracy, MODEL.lines.mistake, MODEL.lines.blunder];

export const LINE_MARGIN = 0.025;

function doubts(unit: Unit, game: PlanGame, seen: ReadonlyMap<number, Found>, plan: Plan): number[] {
  const { moves } = game;
  const at = (i: number) => seen.get(i)!;
  const close = unit.own.flatMap((m) => {
    if (m >= moves.length || !seen.has(m + 1) || moves[m].book || at(m).best === moves[m].uci || decided(worth(game, m, at(m).cp), worth(game, m, at(m + 1).cp))) return [];
    const loss = lossAt(game, m, at);
    const far = Math.min(...LINES.map((l) => Math.abs(loss - l)));

    const unsure = Math.max(at(m).swing ?? 0, at(m + 1).swing ?? 0) >= plan.swing;
    return far <= LINE_MARGIN || unsure ? [{ m, far: unsure ? 0 : far }] : [];
  }).sort((a, b) => a.far - b.far || a.m - b.m);
  const max = Math.ceil(plan.doubtShare * unit.own.length);
  const out = new Set<number>();
  for (const { m } of close) {
    const more = [m, m + 1].filter((i) => !out.has(i));
    if (out.size + more.length <= max) for (const i of more) out.add(i);
  }
  return [...out];
}

export function stageSteps(unit: Unit, stage: number, game: PlanGame, seen: ReadonlyMap<number, Found>, plan: Plan = PLAN): Step[] | null {
  const steps = (indexes: readonly number[], b: Budget): Step[] => [...indexes].sort((a, z) => z - a)
    .map((index) => ({ index, ...b, ...(index === unit.next && { discard: true }) }));
  const all = unit.next === null ? unit.own : [...unit.own, unit.next];
  if (unit.pass === 'sketch') return stage === 0 ? steps(all, plan.sketch) : null;
  if (unit.pass === 'confirm') return stage === 0 ? steps(all, { nodes: plan.confirm, lines: 1 }) : null;
  const rounds = plan.rounds.length;
  if (stage === rounds) return steps(doubts(unit, game, seen, plan), { nodes: plan.doubt, lines: 1 });
  if (stage === rounds + 1) return steps(unit.judged ?? [], plan.judge).map((s) => ({ ...s, second: true }));
  if (stage > rounds) return null;

  const best = (m: number) => m < 0 || m >= game.moves.length || (seen.has(m) && seen.get(m)!.best === game.moves[m].uci);
  const again = stage === 0 ? all : all.filter((i) => i === unit.next || i === unit.own[0] || !best(i - 1) || !best(i));
  return steps(again, { nodes: plan.rounds[stage], lines: 1 });
}

const THREAT_NODES = 40_000;

export function unitNodes(unit: Unit, plan: Plan = PLAN): number {
  const n = unit.own.length + (unit.next === null ? 0 : 1);
  if (unit.pass === 'threat') return THREAT_NODES;
  if (unit.pass === 'sketch') return n * plan.sketch.nodes;
  if (unit.pass === 'confirm') return n * plan.confirm;
  return n * plan.rounds.reduce((a, b) => a + b, 0) + (unit.judged?.length ?? 0) * plan.judge.nodes + Math.ceil(plan.doubtShare * unit.own.length) * plan.doubt;
}

export function contested(game: PlanGame, at: (i: number) => Found, plan: Plan = PLAN): number[] {
  const { pos, moves } = game, weak = moves.flatMap((mv, m) => {
    if (mv.book || pos[m].exact || pos[m + 1].exact || pos[m].over || at(m).best === mv.uci) return [];
    const loss = lossAt(game, m, at);
    return loss >= MODEL.lines.inaccuracy && loss < plan.confirmBelow ? [{ m, loss }] : [];
  }).sort((a, b) => a.loss - b.loss || a.m - b.m);
  const taken = new Set<number>(), out: number[] = [];
  for (const { m } of weak) {
    const more = [m, m + 1].filter((i) => !taken.has(i) && !pos[i].over);
    if (taken.size + more.length > plan.maxConfirmed) continue;
    for (const i of more) taken.add(i);
    out.push(m);
  }
  return out.sort((a, b) => a - b);
}

export function refuted(own: readonly number[], game: PlanGame, first: (i: number) => Found, second: (i: number) => Found): number[] {
  const line = MODEL.lines.inaccuracy, out = new Set<number>(), has = new Set(own);
  for (const m of own) {
    const mv = game.moves[m];
    if (!mv || mv.book || first(m).best === mv.uci || lossAt(game, m, first) < line) continue;
    if (second(m).best !== mv.uci && lossAt(game, m, second) >= line) continue;
    for (const i of [m, m + 1]) if (has.has(i)) out.add(i);
  }
  return [...out].sort((a, b) => a - b);
}

export function confirmUnits(weak: readonly number[], pos: readonly PlanPosition[]): Unit[] {
  const own = [...new Set(weak.flatMap((m) => [m, m + 1]))].filter((i) => !pos[i].over).sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const i of own) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === i - 1) last.push(i); else runs.push([i]);
  }
  return runs.map((r) => ({ key: `confirm${r[0]}`, pass: 'confirm' as const, own: r, next: null }));
}

export const CANDIDATE_GAP = 0.05;

export const CANDIDATE_LOSS = 0.02;
const OFFER_LOSS = 0.05;

export function judgedIndexes(game: PlanGame, sketch: readonly Found[], plan: Plan = PLAN): number[] {
  const { pos, moves } = game;
  const at = (i: number) => sketch[i];
  const found = moves.flatMap((mv, m) => {
    if (mv.book || mv.recapture) return [];
    const e = worth(game, m, at(m).cp);
    const second = at(m).cp2 === null ? null : worth(game, m, at(m).cp2!);
    if (e < 0.03 || (second ?? e) > 0.97) return [];
    const loss = at(m).best === mv.uci ? 0 : lossAt(game, m, at);
    if (loss <= OFFER_LOSS && e - loss >= 0.35 && mv.offer()) return [{ need: [m], rank: 2 }];
    const gap = second === null ? 0 : e - second;
    return gap >= CANDIDATE_GAP && loss <= CANDIDATE_LOSS && mv.choice() ? [{ need: [m], rank: gap }] : [];
  }).sort((a, b) => b.rank - a.rank || a.need[0] - b.need[0]);
  const taken = new Set<number>();
  for (const { need } of found) {
    const own = need.filter((i) => !taken.has(i) && !pos[i].over && !pos[i].exact);
    if (!own.length || taken.size + own.length > plan.maxJudged) continue;
    for (const i of own) taken.add(i);
  }
  return [...taken].sort((a, b) => a - b);
}

const DECISIVE = 2500;

export function steady(depths: readonly number[], n: number): number {
  const last = depths[depths.length - 1];
  const some = depths.slice(-Math.max(1, n));
  return some.some((x) => Math.abs(x) >= DECISIVE) ? last : some.reduce((a, b) => a + b, 0) / some.length;
}

export function secondNumber(cp: number, one: number, two: number): number {
  return [cp, one, two].some((x) => Math.abs(x) >= DECISIVE) ? two : cp - (one - two);
}
