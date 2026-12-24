import { useCallback, useEffect, useRef, useState } from 'react';
import { getSSE } from './sse';
import {
  debounceFor, LIVE_DEPTH, LIVE_MULTIPV, WARM_EVERY_MS, liveCache, liveUrl, parseLiveEvent, planSearches, snapFor, stepSatisfied, type LiveSnapshot,
} from './liveEngine';
import { VERDICT_MIN_DEPTH } from './verdict';

export type LiveStatus = 'off' | 'waiting' | 'searching' | 'done' | 'paused' | 'preempted' | 'error';

export interface LiveState {

  snap: LiveSnapshot | null;
  status: LiveStatus;
  error: string | null;

  rev: number;
  resume(): void;
}

function pageVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}

export function useLiveEngine(fen: string | null, opts: { enabled: boolean; multipv?: number; depth?: number; prereq?: string | null }): LiveState {
  const multipv = opts.multipv ?? LIVE_MULTIPV;
  const depth = opts.depth ?? LIVE_DEPTH;
  const prereq = opts.prereq ?? null;
  const enabled = opts.enabled && !!fen;
  const [snap, setSnap] = useState<LiveSnapshot | null>(() => (fen ? liveCache.get(fen, multipv)?.snap ?? null : null));
  const [status, setStatus] = useState<LiveStatus>('off');
  const [error, setError] = useState<string | null>(null);
  const [rev, setRev] = useState(0);
  const [visible, setVisible] = useState(pageVisible);
  const [kick, setKick] = useState(0);
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    const onVis = () => setVisible(pageVisible());
    const onFocus = () => { if (statusRef.current === 'preempted') setKick((k) => k + 1); };
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('focus', onFocus);
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const lastAsk = useRef(-Infinity);

  useEffect(() => {
    if (!visible) return;
    const warm = () => { void fetch('/api/analysis/warm', { method: 'POST' }).catch(() => {  }); };
    warm();
    const t = window.setInterval(warm, WARM_EVERY_MS);
    return () => window.clearInterval(t);
  }, [visible]);

  useEffect(() => {
    setSnap(fen ? liveCache.get(fen, multipv)?.snap ?? null : null);
    setError(null);
    if (!enabled || !fen) { setStatus('off'); return; }
    const steps = planSearches(liveCache, fen, prereq, multipv, depth, VERDICT_MIN_DEPTH);
    if (!steps.length) { setStatus('done'); return; }
    if (!visible) { setStatus('paused'); return; }
    setStatus('waiting');
    let dead = false;
    let ac: AbortController | null = null;
    let timer: number | undefined;
    const run = async () => {
      for (const step of steps) {
        if (dead) return;
        if (stepSatisfied(liveCache, step, multipv, VERDICT_MIN_DEPTH)) continue;
        const mine = new AbortController();
        ac = mine;
        let early = false;
        const stopEarly = () => { early = true; mine.abort(); };
        if (step.until) timer = window.setTimeout(stopEarly, step.until.ms);

        setStatus(step.role === 'primary' || !liveCache.complete(fen, multipv, depth) ? 'searching' : 'done');
        let stop: 'preempted' | 'error' | null = null;
        try {
          await getSSE(liveUrl(step.fen, { multipv, depth: step.depth }), {
            signal: mine.signal,
            onEvent: (raw) => {
              if (dead || early) return;
              const e = parseLiveEvent(raw);
              if (!e) return;
              if (e.type === 'info' || e.type === 'done') {
                liveCache.put(step.fen, multipv, e.snap, { final: e.type === 'done', target: step.depth });
                setRev((r) => r + 1);
                if (step.fen === fen) setSnap(liveCache.get(fen, multipv)?.snap ?? e.snap);
                if (step.until && e.snap.depth >= step.until.depth) stopEarly();
              } else if (e.type === 'error') {
                stop = 'error';
                setError(e.message);
              } else {
                stop = 'preempted';
              }
            },
          });
        } catch (err) {
          if (dead) return;
          if (!early) {
            if ((err as Error)?.name === 'AbortError') return;
            stop = 'error';
            setError('The engine connection dropped.');
          }
        } finally {
          window.clearTimeout(timer);
        }
        if (dead) return;
        if (stop) { setStatus(stop); return; }
      }
      if (!dead) setStatus('done');
    };
    const now = performance.now();
    const wait = debounceFor(now - lastAsk.current);
    lastAsk.current = now;
    const t = window.setTimeout(() => { void run(); }, wait);
    return () => {
      dead = true;
      window.clearTimeout(t);
      window.clearTimeout(timer);
      ac?.abort();
    };
  }, [fen, enabled, multipv, depth, prereq, visible, kick]);

  const resume = useCallback(() => setKick((k) => k + 1), []);

  return { snap: snapFor(snap, fen, liveCache, multipv), status, error, rev, resume };
}
