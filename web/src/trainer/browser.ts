import { useEffect, useRef, useSyncExternalStore } from 'react';
import { api, newClientId } from '../lib/api';
import { judgeMove } from '../lib/reviewApi';
import { pref } from '../lib/settings';
import { sfx } from '../lib/sound';
import { takeMoved } from '../lib/ratings';
import { Outbox, type OutboxItem } from './outbox';
import { Trainer, type TrainerDeps, type TrainerState } from './trainer';

const KEY = 'chesslab.outbox.v1';

let held: OutboxItem[] = [];
const later = (fn: () => void, ms: number) => { const t = window.setTimeout(fn, ms); return () => window.clearTimeout(t); };

export const outbox = new Outbox({
  read: () => { try { const v = localStorage.getItem(KEY); return v ? JSON.parse(v) as OutboxItem[] : held; } catch { return held; } },
  write: (items) => {
    held = items;
    try { if (items.length) localStorage.setItem(KEY, JSON.stringify(items)); else localStorage.removeItem(KEY); } catch {

      try { localStorage.removeItem(KEY); } catch {  }
    }
  },
  post: async (path, body) => {
    try { const answer = await api(path, { json: body, signal: AbortSignal.timeout(20_000) }); takeMoved(answer); return answer; } catch (e) {
      const status = /^(\d{3}):/.exec((e as Error).message)?.[1];
      throw Object.assign(e as Error, status ? { status: Number(status) } : {});
    }
  },
  later, now: Date.now, newId: newClientId,
});

export async function sent(): Promise<void> {
  for (let k = 0; k < 20 && outbox.waiting && !outbox.stuck; k++) { void outbox.flush(); await new Promise((r) => { window.setTimeout(r, 100); }); }
}

export function startOutbox(): void {
  const go = () => { if (document.visibilityState !== 'hidden') void outbox.flush(); };
  window.addEventListener('online', go);
  document.addEventListener('visibilitychange', go);
  go();
}

export const useUnsent = (): number => useSyncExternalStore(outbox.subscribe, () => (outbox.stuck ? outbox.waiting : 0), () => 0);

export function useTrainer(report: TrainerDeps['report'], own: Partial<TrainerDeps> = {}): [Trainer, TrainerState] {
  const tell = useRef(report);
  tell.current = report;
  const t = useRef<Trainer | null>(null);
  t.current ??= new Trainer({
    judge: ({ fen, uci, puzzleId }) => judgeMove(fen, uci, { puzzleId, signal: AbortSignal.timeout(15_000) }),
    report: (task, a) => { (a.ok ? sfx.success : sfx.error)(); tell.current(task, a); },
    guess: () => pref('calc.replies') === 'guess',
    reply: ({ fen, uci }) => api('/modes/reply', { json: { fen, uci }, signal: AbortSignal.timeout(15_000) }),
    play: (q) => api('/tablebase/play', { json: q, signal: AbortSignal.timeout(30_000) }),
    line: async (q) => (await api<{ moves: string[] }>('/tablebase/line', { json: q, signal: AbortSignal.timeout(30_000) })).moves,
    matesToo: () => pref('endgames.stopAtMate') === 'play',
    later, now: () => Date.now(), acceptGood: () => pref('puzzles.acceptGood'), showWhy: () => pref('puzzles.onWrong') === 'why',
    ...own,
  });
  const trainer = t.current;
  useEffect(() => () => trainer.stop(), [trainer]);
  return [trainer, useSyncExternalStore(trainer.subscribe, trainer.get, trainer.get)];
}
