import { slot } from '../engine/slot';
import type { Pass } from './plan';
import type { ProbeFacts } from './labelGame';

export interface AnalysisProgress {

  done: number;

  total: number;

  share: number;

  pass: Pass;

  ply: number;

  cpWhite: number;

  cp2White: number | null;

  best: string;
}

export interface StageRow { ply: number; cp: number; eval2: number | null;

  eval2Rough: number | null; bestMove: string; nodes: number }

export interface AnalysisStage {
  pass: 'sketch' | 'settle';
  rows: StageRow[];
  sure: number[];

  open: number[];

  probes: ReadonlyMap<number, ProbeFacts>;
}

export type ProgressListener = (p: AnalysisProgress) => void;
export type StageListener = (s: AnalysisStage) => void;

export interface RunControl {
  onProgress: ProgressListener;
  onStage: StageListener;

  urgent: () => boolean;

  wanted: () => boolean;
}

interface Run {
  job: Promise<number>;
  events: AnalysisProgress[];
  listeners: Set<ProgressListener>;
  stage: AnalysisStage | null;
  stageListeners: Set<StageListener>;
  urgent: boolean;

  kept: boolean;
}

const running = new Map<string, Run>();

export function analysisInFlight(gameId: string): boolean {
  return running.has(gameId);
}

export function analysesInFlight(): string[] {
  return [...running.keys()];
}

export function runAnalysis(
  gameId: string,
  fn: (ctl: RunControl) => Promise<number>,
  opts: { urgent?: boolean; watched?: boolean } = {},
): { job: Promise<number>; joined: boolean } {
  const current = running.get(gameId);
  if (current) {
    if (opts.urgent) escalateAnalysis(gameId, opts);
    return { job: current.job, joined: true };
  }
  const run: Run = {
    job: null as unknown as Promise<number>, events: [], listeners: new Set(), stage: null, stageListeners: new Set(), urgent: !!opts.urgent, kept: !!opts.urgent && !opts.watched,
  };
  const tell = <T>(listeners: Set<(x: T) => void>, x: T) => {
    for (const l of [...listeners]) {
      try { l(x); } catch {  }
    }
  };
  const ctl: RunControl = {
    onProgress: (p) => { run.events.push(p); tell(run.listeners, p); },
    onStage: (s) => { run.stage = s; tell(run.stageListeners, s); },
    urgent: () => run.urgent,
    wanted: () => run.kept || run.listeners.size > 0,
  };

  running.set(gameId, run);
  const job: Promise<number> = (async () => fn(ctl))().finally(() => {
    if (running.get(gameId) === run) running.delete(gameId);
    run.listeners.clear();
    run.stageListeners.clear();
  });
  run.job = job;
  return { job, joined: false };
}

export function escalateAnalysis(gameId: string, opts: { watched?: boolean } = {}): boolean {
  const r = running.get(gameId);
  if (r) {
    r.urgent = true;
    if (!opts.watched) r.kept = true;
    slot.wake();
  }
  return !!r;
}

export function watchAnalysis(
  gameId: string, listener: ProgressListener, onStage?: StageListener,
): { seen: AnalysisProgress[]; stage: AnalysisStage | null; stop: () => void } | null {
  const r = running.get(gameId);
  if (!r) return null;
  r.listeners.add(listener);
  if (onStage) r.stageListeners.add(onStage);

  slot.wake();
  return {
    seen: [...r.events],
    stage: r.stage,
    stop: () => { r.listeners.delete(listener); if (onStage) r.stageListeners.delete(onStage); },
  };
}
