import type { KeyMoment, PlyClass } from './reviewApi';

export type RedoStage =

  | 'ask'

  | 'checking'

  | 'wrong'

  | 'shown'
  | 'right'

  | 'done';

export interface Redone {

  misses: number;

  shown: boolean;

  san: string | null;
  grade: 'best' | 'equal' | 'good' | null;
}
export interface Refusal {
  san: string;

  fen: string;
  reply: { uci: string; sans: string[]; line: string } | null;
  idea: string | null;

  esBest: number | null;
  esTry: number | null;
}
export interface Redo {

  all: readonly number[];

  queue: readonly number[];

  again: readonly number[];
  by: Readonly<Record<number, Redone>>;
  stage: RedoStage;

  tried: { san: string; uci: string; fen: string } | null;
  refused: Refusal | null;

  noEngine: boolean;

  single: boolean;

  parked: Redo | null;
}

export type RedoAction =
  | { type: 'start'; plies: readonly number[]; single?: boolean }
  | { type: 'play'; tried: NonNullable<Redo['tried']> }
  | { type: 'right'; grade: 'best' | 'equal' | 'good' }
  | { type: 'wrong'; refused: Refusal }
  | { type: 'noEngine' }
  | { type: 'again' }
  | { type: 'show' }
  | { type: 'next' }

  | { type: 'close' }

  | { type: 'list'; plies: readonly number[] };

export const fresh = (): Redone => ({ misses: 0, shown: false, san: null, grade: null });

const patch = (s: Redo, f: (x: Redone) => Partial<Redone>): Redo['by'] => {
  const x = s.by[s.queue[0]] ?? fresh();
  return { ...s.by, [s.queue[0]]: { ...x, ...f(x) } };
};
const clear = { tried: null, refused: null, noEngine: false } as const;

export function redo(s: Redo | null, a: RedoAction): Redo | null {
  if (a.type === 'start') {
    const waits = !a.single ? null : s?.single ? s.parked : s;

    const parked = waits?.stage === 'checking' ? { ...waits, ...clear, stage: 'ask' as const } : waits;
    return a.plies.length ? { all: a.plies, queue: a.plies, again: [], by: {}, stage: 'ask', single: !!a.single, parked, ...clear } : s;
  }
  if (a.type === 'close') return s?.single ? s.parked : s;
  if (!s || s.stage === 'done') return s;
  switch (a.type) {
    case 'play': return s.stage === 'ask' || s.stage === 'shown' ? { ...s, ...clear, stage: 'checking', tried: a.tried } : s;
    case 'right': return s.stage === 'checking' ? { ...s, stage: 'right', by: patch(s, () => ({ san: s.tried!.san, grade: a.grade })) } : s;
    case 'wrong': return s.stage === 'checking' ? { ...s, stage: 'wrong', refused: a.refused, by: patch(s, (x) => ({ misses: x.misses + 1 })) } : s;
    case 'noEngine': return s.stage === 'checking' ? { ...s, ...clear, stage: 'ask', noEngine: true } : s;
    case 'again': return s.stage === 'wrong' ? { ...s, ...clear, stage: 'ask' } : s;
    case 'show': return s.stage === 'ask' || s.stage === 'wrong' ? { ...s, ...clear, stage: 'shown', by: patch(s, () => ({ shown: true })) } : s;
    case 'next': {
      if (s.stage !== 'right') return s;
      const [ply, ...rest] = s.queue;

      const back = !s.single && !!s.by[ply]?.shown && !s.again.includes(ply);
      const queue = back ? [...rest, ply] : rest;
      const again = back ? [...s.again, ply] : s.again;
      return { ...s, ...clear, queue, again, stage: queue.length ? 'ask' : 'done' };
    }
    case 'list': {
      if (s.single) return s.parked ? { ...s, parked: redo(s.parked, a) } : s;
      const here = s.queue[0];
      const keep = (p: number) => p === here || a.plies.includes(p) || s.by[p]?.san != null;
      const added = a.plies.filter((p) => !s.all.includes(p));
      if (!added.length && s.all.every(keep)) return s;
      const all = [...s.all.filter(keep), ...added].sort((x, y) => x - y);
      return { ...s, all, queue: [here, ...[...s.queue.slice(1).filter(keep), ...added]] };
    }
    default: return s;
  }
}

export const redoPly = (s: Redo): number | null => s.queue[0] ?? null;

export const isAgain = (s: Redo): boolean => s.queue.length > 0 && s.again.includes(s.queue[0]) && s.stage !== 'done';

export function redoAt(s: Redo): { at: number; of: number } {
  const ply = redoPly(s);
  return { at: ply === null ? s.all.length : s.all.indexOf(ply) + 1, of: s.all.length };
}

export type RedoMark = 'first' | 'later' | 'shown' | 'open';
export const markOf = (x: Redone | undefined): RedoMark => (!x || x.san === null ? 'open' : x.shown ? 'shown' : x.misses ? 'later' : 'first');

export const neededHelp = (s: Redo): number[] => s.all.filter((p) => s.by[p]?.shown);

export function redoSummary(s: Redo): string {
  const n = (m: RedoMark) => s.all.filter((p) => markOf(s.by[p]) === m).length;
  const of = s.all.length, first = n('first'), shown = n('shown');
  const head = first === of ? (of === 1 ? 'Found at the first try.' : `All ${of} at the first try.`) : first ? `${first} of ${of} at the first try.` : `${of - shown} of ${of} found.`;
  return shown ? `${head} ${shown} had to be shown.` : head;
}

export function plainMoment(m: PlyClass, o: { fenBefore: string; fenAfter: string; san: string; bestSan: string | null; esBefore: number | null; esAfter: number | null }): KeyMoment {
  const before = o.esBefore ?? m.winBefore / 100, after = o.esAfter ?? m.winAfter / 100;
  return {
    ply: m.ply, kind: 'mine', moveNo: Number(o.fenBefore.split(' ')[5]) || 1, san: o.san, fenBefore: o.fenBefore, fenAfter: o.fenAfter,
    esBefore: before, esAfter: after, drop: before - after, bestSan: o.bestSan, bestLine: [], bestForced: 0,
    refutation: [], refutationForced: 0, materialDelta: 0, tags: [], verified: false, depth: 0,
  };
}
