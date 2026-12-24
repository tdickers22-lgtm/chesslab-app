import { postSSE, type SSEEvent } from './sse';
import type { ReviewPayload } from './reviewApi';

export interface StreamedEval { ply: number; cp: number; bestMove: string }

export interface AnalyzeProgress {
  status: 'running' | 'done' | 'error';

  done: number;
  total: number;

  share: number;

  evals: StreamedEval[];
  payload: ReviewPayload | null;
  error: string | null;
}

export const startProgress = (): AnalyzeProgress => ({ status: 'running', done: 0, total: 0, share: 0, evals: [], payload: null, error: null });

export function reduceAnalyze(state: AnalyzeProgress, e: SSEEvent): AnalyzeProgress {
  let d: Record<string, unknown> = {};
  try { d = e.data ? JSON.parse(e.data) : {}; } catch { return state; }
  switch (e.event) {
    case 'eval': {
      const ply = Number(d.ply);
      const cp = Number(d.cp);
      if (!Number.isInteger(ply) || ply < 1 || !Number.isFinite(cp)) return state;
      const row = { ply, cp, bestMove: typeof d.bestMove === 'string' ? d.bestMove : '' };
      const evals = state.evals.filter((x) => x.ply !== ply);
      evals.push(row);
      evals.sort((a, b) => a.ply - b.ply);
      return { ...state, evals };
    }
    case 'preview':
      if (state.status !== 'running' || !d.game || !d.provisional || !Array.isArray(d.moves)) return state;
      return { ...state, payload: d as unknown as ReviewPayload };
    case 'progress': {
      const done = Number(d.done);
      const total = Number(d.total);
      if (!Number.isFinite(done) || !Number.isFinite(total)) return state;
      const share = Math.min(1, Number(d.share) || 0);
      return { ...state, done: Math.max(state.done, done), total, share: Math.max(state.share, share) };
    }
    case 'done':
      return { ...state, status: 'done', done: Math.max(state.done, state.total), share: 1, payload: d as unknown as ReviewPayload };
    case 'error':
      return { ...state, status: 'error', error: typeof d.message === 'string' ? d.message : 'The analysis failed.' };
    case 'answer':

      return d && typeof d === 'object' && 'game' in d
        ? { ...state, status: 'done', payload: d as unknown as ReviewPayload }
        : state;
    default:
      return state;
  }
}

export async function streamAnalysis(id: string, onState: (s: AnalyzeProgress) => void, signal?: AbortSignal): Promise<AnalyzeProgress> {
  let state = startProgress();
  onState(state);

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      await postSSE('/api/games/' + encodeURIComponent(id) + '/analyze?stream=1', {}, {
        signal,
        onEvent: e => {
          const next = reduceAnalyze(state, e);
          if (next !== state) { state = next; onState(state); }
        },
      });
    } catch (err) {
      if ((err as Error)?.name === 'AbortError' || signal?.aborted) return state;
    }
    if (state.status !== 'running' || signal?.aborted) return state;
    if (!attempt) await new Promise(resolve => setTimeout(resolve, 700));
    if (signal?.aborted) return state;
  }
  state = { ...state, status: 'error', error: 'The connection to the analysis dropped.' };
  onState(state);
  return state;
}
