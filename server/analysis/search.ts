import os from 'node:os';
import { Chess } from 'chess.js';
import { AbortError, scoreCp, type SearchHooks, type SearchOpts } from '../engine/uci';
import { MAX_BURST, type WithPool } from '../engine/pool';
import { slot, type SlotPriority } from '../engine/slot';
import { freeCores, readRecording } from '../engine/machine';
import { syzygyOptions } from '../tablebase/local';
import { getConfig } from '../config';
import { bookMoves } from './classify';
import { labelInputs, type GameRatings, type ProbeFacts } from './labelGame';
import {
  confirmUnits, contested, judgedIndexes, refuted, settleIndexes, settleUnits, secondNumber, sketchUnits, stageSteps, steady, unitNodes,
  type Found, type Plan, type PlanGame, type Unit,
} from './plan';
import { UnitQueue } from './queue';
import { expectedPoints, ratingOr } from '../../shared/parity/expected';
import { labelMoves, wantsProbe, type LabelledMove, type LabelMove } from '../../shared/parity/labels';
import { probeOffer, probeTricky, type Ask } from '../../shared/parity/probe';
import { offersItself } from '../../shared/parity/sacrifice';
import { mayBeTricky } from '../../shared/parity/tricky';
import type { AnalysisProgress, AnalysisStage, StageRow } from './inflight';
import type { EngineEval } from '../../shared/types';

export function burstFor(configured: number, load1: number, cores: number, free: number | null = null, recording = false): number {
  let k = Math.floor(Number(configured));
  if (!Number.isFinite(k) || k < 1) k = 1;
  k = Math.min(k, MAX_BURST);
  if (recording) k = Math.min(k, 2);
  if (Number.isFinite(load1) && cores > 0 && load1 >= cores && free !== null) k = Math.min(k, Math.max(2, Math.round(free)));
  return k;
}

function configuredBurst(): number {
  const fromEnv = Math.floor(Number(process.env.ENGINE_BURST));
  if (Number.isFinite(fromEnv) && fromEnv >= 1) return fromEnv;
  return getConfig().engine.burst;
}

async function currentBurst(): Promise<number> {
  const load = os.loadavg()[0], cores = os.cpus().length;
  const free = load >= cores ? await freeCores() : null;
  return burstFor(configuredBurst(), load, cores, free, readRecording() !== null);
}

export interface SearchInput {

  moves: ReadonlyArray<{ fen: string; uci: string }>;
  finalFen: string;

  terminalCp: number | null;

  ratings?: GameRatings;
}

export interface SearchHowTo {
  plan: Plan;
  pool: WithPool;
  priority: SlotPriority;

  burst?: number;
  urgent?: () => boolean;

  wanted?: () => boolean;
  signal?: AbortSignal;
  onProgress?: (p: AnalysisProgress) => void;
  onStage?: (s: AnalysisStage) => void;

  onSearch?: SearchHooks['onEnd'];
}

interface AnalysisEngine {
  evaluate: (fen: string, o: SearchOpts, h?: SearchHooks) => Promise<EngineEval[]>;
}
type Gate = <T>(fn: () => Promise<T>) => Promise<T>;

interface Searched { evs: EngineEval[]; nodes: number }

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new AbortError('analysis aborted');
}

const RANK = { sketch: 0, settle: 1, confirm: 2, threat: 3 } as const;

const PUT_DOWN = Symbol('put down');

const worse = (stm: 'w' | 'b', best: number, second: number) => (stm === 'w' ? Math.min(best, second) : Math.max(best, second));

class Depths {
  private readonly lines: Array<Map<number, number>> = [];
  constructor(private readonly stm: 'w' | 'b') {}
  readonly add = ({ lines }: { lines: EngineEval[] }) => lines.forEach((l, k) => {
    if (l.cp !== null || l.mate !== null) (this.lines[k] ??= new Map()).set(l.depth, scoreCp(l, this.stm));
  });

  number(k: number, final: EngineEval, n: number): number {
    return Math.round(steady([...(this.lines[k] ?? new Map()).values(), ...(this.lines[k] ? [] : [scoreCp(final, this.stm)])], n));
  }
}

export class GameSearch {
  readonly queue = new UnitQueue();
  readonly total: number;
  readonly terminalCp: number | null;
  private readonly fens: string[];
  private readonly ucis: string[];
  private readonly game: PlanGame;
  private readonly found: Record<'sketch' | 'settle', Array<(Found & Searched) | undefined>> = { sketch: [], settle: [] };

  private readonly sure = new Set<number>();

  private readonly told = new Map<string, number>();
  private sketching: number;
  private settling = 0;

  private confirming: number | null = null;
  private readonly ratings: GameRatings;
  private readonly book: boolean[];

  private readonly facts = new Map<number, ProbeFacts>();
  private asking: Set<number> | null = null;
  private numbered = 0;
  private nodesPlanned: number;
  private nodesDone = 0;
  private share = 0;

  constructor(input: SearchInput, private readonly how: SearchHowTo) {
    const { moves, finalFen, terminalCp } = input;
    this.terminalCp = terminalCp;
    this.fens = [...moves.map((m) => m.fen), finalFen];
    this.total = this.fens.length;
    this.ratings = input.ratings ?? { white: null, black: null };
    this.book = bookMoves(this.fens.slice(1));
    this.ucis = moves.map((m) => m.uci);
    const tables = Object.keys(syzygyOptions()).length > 0;
    this.game = {
      first: this.sideAt(0),
      points: (side, cp) => expectedPoints(cp, side === 'w' ? this.ratings.white : this.ratings.black),
      pos: this.fens.map((f, i) => ({
        over: terminalCp !== null && i === this.total - 1,
        exact: tables && f.split(' ')[0].replace(/[^a-zA-Z]/g, '').length <= 5,
      })),
      moves: moves.map((m, i) => ({
        uci: m.uci,
        book: this.book[i],
        choice: () => new Chess(m.fen).moves().length > 1,
        recapture: i > 0 && moves[i - 1].uci.slice(2, 4) === m.uci.slice(2, 4),
        offer: () => offersItself(m.fen, m.uci),
      })),
    };
    const { plan } = how;
    if (terminalCp !== null) this.note('sketch', this.total - 1, { cp: terminalCp, cp2: null, best: '', evs: [], nodes: 0 });
    const units = sketchUnits(this.game.pos, plan);
    this.sketching = units.length;

    const later = this.game.pos.flatMap((p, i) => (p.over || (this.game.moves[i]?.book ?? false) ? [] : [i]));
    this.nodesPlanned = [...units, ...settleUnits(later, this.game.pos, plan)].reduce((n, u) => n + unitNodes(u, plan), 0);
    this.queue.add(units, RANK.sketch);
  }

  private sideAt(i: number): 'w' | 'b' { return this.fens[i].split(' ')[1] as 'w' | 'b'; }

  async run(engine: AnalysisEngine, unit: Unit, gate: Gate, go: () => boolean): Promise<boolean> {
    const { signal, onSearch, plan } = this.how;
    if (unit.pass === 'threat') return this.probe(engine, unit, gate, go);
    const seen = new Map<number, Found & Searched>();
    let n = 0;
    for (let stage = 0, steps = stageSteps(unit, 0, this.game, seen, plan); steps; steps = stageSteps(unit, ++stage, this.game, seen, plan)) {
      for (const step of steps) {
        if (!go()) return false;
        throwIfAborted(signal);
        const stm = this.sideAt(step.index);
        const depths = new Depths(stm);
        const evs = await gate(() => engine.evaluate(this.fens[step.index],
          { nodes: step.nodes, multipv: step.lines, fresh: n === 0 }, { signal, onInfo: depths.add, onEnd: onSearch }));
        throwIfAborted(signal);
        this.nodesDone += step.nodes;
        n++;
        const one = depths.number(0, evs[0], plan.depths);
        const two = step.lines > 1 && evs[1] ? depths.number(1, evs[1], plan.depths) : null;
        const old = seen.get(step.index);
        const base = step.second && old ? old : { cp: one, best: evs[0].bestMove, evs };
        const cp2 = two === null ? null : step.second ? secondNumber(base.cp, one, two) : two;
        const f = {
          ...base,
          cp2: cp2 === null ? null : worse(stm, base.cp, cp2),
          swing: old ? Math.abs(this.game.points('w', old.cp) - this.game.points('w', base.cp)) : 0,
          nodes: (old?.nodes ?? 0) + step.nodes,
        };
        seen.set(step.index, f);
        if (step.discard || n <= (this.told.get(unit.key) ?? 0)) continue;
        this.told.set(unit.key, n);
        if (unit.pass !== 'confirm') this.note(unit.pass, step.index, f, unit.pass === 'settle' && stage >= plan.rounds.length);
      }
      if (unit.pass === 'settle' && stage === plan.rounds.length - 1) this.settledBut(unit, seen);
    }
    if (unit.pass === 'confirm') this.weigh(unit, seen);
    this.finished(unit);
    return true;
  }

  private weigh(unit: Unit, seen: ReadonlyMap<number, Found & Searched>): void {
    const { plan } = this.how, first = (i: number) => this.deepest(i);
    const cleared = refuted(unit.own, this.game, first, (i) => seen.get(i) ?? first(i));
    for (const i of cleared) {
      const old = first(i), f = seen.get(i)!, cp = Math.round((1 - plan.confirmWeight) * old.cp + plan.confirmWeight * f.cp);

      const cp2 = old.cp2 === null ? null : worse(this.sideAt(i), cp, secondNumber(cp, old.cp, old.cp2));
      this.note('confirm', i, { ...f, cp, cp2, nodes: old.nodes + f.nodes });
    }
  }

  private settledBut(unit: Unit, seen: ReadonlyMap<number, Found>): void {
    const open = new Set(stageSteps(unit, this.how.plan.rounds.length, this.game, seen, this.how.plan)!.map((s) => s.index));
    for (const i of unit.own) if (!open.has(i)) this.sure.add(i);
    this.stage('settle');
  }

  private note(pass: 'sketch' | 'settle' | 'confirm', index: number, f: Found & Searched, last = false): void {
    if (pass === 'sketch') this.numbered++;
    this.found[pass === 'sketch' ? 'sketch' : 'settle'][index] = f;
    this.tell(pass, index, f);
    if (last) this.sure.add(index);
    if (pass !== 'sketch') this.stage('settle');
  }

  private tell(pass: 'sketch' | 'settle' | 'confirm', index: number, f: Found): void {
    if (!this.how.onProgress) return;
    this.share = Math.max(this.share, Math.min(1, this.nodesDone / (this.nodesPlanned || 1)));
    try {
      this.how.onProgress({
        done: this.numbered, total: this.total, share: this.share, pass, ply: index + 1, cpWhite: f.cp, cp2White: f.cp2, best: f.best,
      });
    } catch {  }
  }

  private finished(unit: Unit): void {
    const { plan } = this.how;
    if (unit.pass === 'threat') { this.asking!.delete(unit.own[0] + 1); this.stage('settle'); return; }
    if (unit.pass === 'settle') {
      for (const i of unit.own) this.sure.add(i);
      if (--this.settling === 0) this.lookAgain();
      this.stage('settle');
      return;
    }
    if (unit.pass === 'confirm') {
      if (--this.confirming! === 0) this.askAbout();
      this.stage('settle');
      return;
    }
    if (--this.sketching > 0) return;
    const sketch = this.found.sketch as Found[];
    const need = settleIndexes(this.game, sketch);
    const settle = settleUnits(need, this.game.pos, plan, judgedIndexes(this.game, sketch, plan));
    for (let i = 0; i < this.total; i++) if (!need.includes(i)) this.sure.add(i);
    this.nodesPlanned = this.nodesDone + settle.reduce((n, u) => n + unitNodes(u, plan), 0);
    this.stage('sketch');
    this.settling = settle.length;
    this.queue.add(settle, RANK.settle);
    if (!settle.length) this.lookAgain();
  }

  private lookAgain(): void {
    const units = confirmUnits(contested(this.game, (i) => this.deepest(i), this.how.plan), this.game.pos);
    this.confirming = units.length;
    this.nodesPlanned = this.nodesDone + units.reduce((n, u) => n + unitNodes(u, this.how.plan), 0);
    this.queue.add(units, RANK.confirm);
    if (!units.length) this.askAbout();
  }

  private labelled(): Array<{ m: LabelMove; l: LabelledMove; want: 'offer' | 'tricky' | null }> {
    const input = labelInputs({ fens: this.fens, ucis: this.ucis }, this.rows(), this.ratings, this.facts, this.book);
    return labelMoves(input).map((l, i) => ({ m: input[i], l, want: this.facts.has(l.ply) ? null : wantsProbe(input[i], l) }));
  }

  private askAbout(): void {
    const { plan } = this.how, all = this.labelled();
    const offers = all.filter((x) => x.want === 'offer').sort((a, b) => a.l.loss - b.l.loss || a.l.ply - b.l.ply).slice(0, plan.maxOffers);
    const tricks = all.filter((x) => x.want === 'tricky').sort((a, b) => b.l.loss - a.l.loss || a.l.ply - b.l.ply).slice(0, plan.maxTricks);
    const units = [...offers, ...tricks].map(({ l }): Unit => ({ key: `threat${l.ply}`, pass: 'threat', own: [l.ply - 1], next: null }));
    this.asking = new Set(units.map((u) => u.own[0] + 1));
    this.nodesPlanned = this.nodesDone + units.reduce((n, u) => n + unitNodes(u, plan), 0);
    this.queue.add(units, RANK.threat);
    this.queue.close();
  }

  private async probe(engine: AnalysisEngine, unit: Unit, gate: Gate, go: () => boolean): Promise<boolean> {
    const { signal, onSearch } = this.how, i = unit.own[0];
    const at = this.labelled().find((x) => x.l.ply === i + 1)!;
    const ask: Ask = async (fen, o) => {
      if (!go()) throw PUT_DOWN;
      throwIfAborted(signal);
      const evs = await gate(() => engine.evaluate(fen, { nodes: o.nodes, multipv: o.lines ?? 1, searchmoves: o.moves, fresh: true }, { signal, onEnd: onSearch }));
      throwIfAborted(signal);
      this.nodesDone += o.nodes;
      const side = fen.split(' ')[1] as 'w' | 'b';
      return evs.map((l) => ({ cp: (side === 'w' ? 1 : -1) * scoreCp(l, side), pv: l.pv, mate: l.mate }));
    };
    try {
      if (at.want === 'offer') this.facts.set(i + 1, { offer: await probeOffer(ask, at.m.fen, at.m.uci) });
      else {
        const best = { loss: at.l.loss, after: at.l.after, rating: ratingOr(at.m.rating) };
        this.facts.set(i + 1, { tricky: await probeTricky(ask, {
          fen: at.m.fen, uci: at.m.uci, previousUci: at.m.previousUci, best: at.m.best,
          bestLine: this.deepest(i).evs[0]?.pv ?? [], goOn: (f) => mayBeTricky(f, best),
        }) });
      }
    } catch (err) {
      if (err === PUT_DOWN) return false;
      throw err;
    }
    this.finished(unit);
    return true;
  }

  probes(): ReadonlyMap<number, ProbeFacts> { return this.facts; }

  private open(): number[] {
    if (this.asking) return [...this.asking];
    const weak = this.confirming === 0 ? [] : contested(this.game, (i) => this.deepest(i), this.how.plan).map((m) => m + 1);
    return [...new Set([...weak, ...this.labelled().filter((x) => x.want !== null).map((x) => x.l.ply)])];
  }

  private stage(pass: 'sketch' | 'settle'): void {
    if (!this.how.onStage) return;

    let open: number[] | null = null;
    const pending = () => (open ??= this.open());
    try { this.how.onStage({ pass, rows: this.rows(), sure: [...this.sure].map((i) => i + 1).sort((a, b) => a - b), get open() { return pending(); }, probes: this.facts }); } catch {  }
  }

  rows(): StageRow[] {
    return this.fens.map((_, i) => {
      const f = this.deepest(i);
      return { ply: i + 1, cp: f.cp, eval2: f.cp2, eval2Rough: this.rough(i, f), bestMove: f.best, nodes: f.nodes };
    });
  }

  private rough(i: number, f: Found): number | null {
    const s = this.found.sketch[i];
    if (f.cp2 !== null || !s || s.cp2 === null) return f.cp2;
    return worse(this.sideAt(i), f.cp, secondNumber(f.cp, s.cp, s.cp2));
  }

  deepest(i: number): Found & Searched { return (this.found.settle[i] ?? this.found.sketch[i])!; }
}

async function work(g: GameSearch, pool: WithPool, gate: Gate, go: () => boolean): Promise<void> {
  let more = true;
  while (more) {
    await pool.lease(async (engine: AnalysisEngine) => {
      for (;;) {
        const unit = go() ? await g.queue.next() : null;
        if (!unit) { more = false; return; }
        try {
          if (await g.run(engine, unit, gate, go)) g.queue.done();
          else g.queue.putBack(unit);
        } catch (err) {
          if (err instanceof AbortError) { g.queue.done(); g.queue.fail(err); } else g.queue.putBack(unit, err);
          return;
        }
      }
    });
  }
}

export async function searchGame(input: SearchInput, how: SearchHowTo): Promise<GameSearch> {
  const g = new GameSearch(input, how);
  if (how.priority === 'background') {

    await slot.background(() => work(g, how.pool, (fn) => slot.run(fn), () => !how.urgent?.()));
  }
  const wanted = how.wanted ?? (() => true);
  const go = () => wanted() || !slot.burstWanted();
  while (g.queue.error === null && !g.queue.empty) {
    throwIfAborted(how.signal);
    await slot.interactive(() => slot.share(async () => {
      if (!go()) return;
      const k = how.burst ?? await currentBurst();
      await Promise.all(Array.from({ length: k }, () => work(g, how.pool, (fn) => fn(), go)));
    }, wanted));
  }
  if (g.queue.error !== null) throw g.queue.error;
  throwIfAborted(how.signal);
  return g;
}
