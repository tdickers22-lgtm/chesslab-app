import { getConfig } from '../config';
import { coachChain, REVIEW_MODEL } from '../review/status';
import type { Walls } from '../review/walls';
import type { BackendName } from '../review/types';

export type ExplainBackend = 'api' | 'cli' | 'codex' | 'key' | 'ollama' | 'deterministic' | 'fake';

export function explainBackend(walls: Walls = {}): ExplainBackend {
  const b: BackendName = coachChain(getConfig().review, process.env, walls).links[0]?.backend ?? 'card';
  return b === 'card' ? 'deterministic' : b;
}

export const EXPLAIN_MODEL = process.env.CHESSLAB_EXPLAIN_MODEL || REVIEW_MODEL;

export function explainIdOf(backend: BackendName | ExplainBackend, model?: string | null): string {
  if (backend === 'card' || backend === 'deterministic') return 'deterministic:stockfish';
  if (backend === 'ollama') return `ollama:${process.env.CHESSLAB_EXPLAIN_MODEL || 'llama3.1:8b'}`;
  if (backend === 'key') return `key:${model || 'unknown'}`;
  if (backend === 'codex') return `codex:${model || 'gpt-6.2-astra'}`;
  return `${backend}:${EXPLAIN_MODEL}`;
}

export function explainId(walls: Walls = {}): string {
  const b = explainBackend(walls);
  if (b === 'codex' || b === 'key') return explainIdOf(b, coachChain(getConfig().review, process.env, walls).links[0]?.model);
  return explainIdOf(b);
}

export class BackendUnavailableError extends Error {
  userMessage: string;
  constructor(userMessage: string) { super(userMessage); this.name = 'BackendUnavailableError'; this.userMessage = userMessage; }
}

export interface ExplainResult {
  text: string;
  model: string;

  cacheable?: boolean;
}

export function explainQuestion(san: string, moveNo: number, mover: 'w' | 'b'): string {
  return `Why was ${moveNo}${mover === 'w' ? '.' : '...'}${san} good or bad?`;
}

export async function explainMove(gameId: string, ply: number): Promise<ExplainResult> {
  const [{ ask }, { loadReviewContext, defaultDeps, storedTagsFor }, { planAsk }, { db }] = await Promise.all([
    import('../review/pipeline'), import('../review/prewarm'), import('../routes/review'), import('../db/index'),
  ]);
  const l = loadReviewContext(gameId, ply);
  if (!l) throw new BackendUnavailableError('That game cannot be read.');
  const p = l.ctx.plies[ply - 1];
  if (!p) throw new BackendUnavailableError(`ply must be 1 to ${l.ctx.plies.length}`);
  const cfg = getConfig().review;
  const a = await ask(
    { kind: 'game', gameId, ply, question: explainQuestion(p.san, p.moveNo, p.mover) },
    { ...planAsk(cfg), deps: defaultDeps({ storedTags: storedTagsFor(l.rows) }), db, effort: cfg.effort },
  );

  if (!a.fallback) return { text: a.sentences.map((s) => s.text).join(' '), model: explainIdOf(a.backend, a.model), cacheable: true };
  if (a.card) return { text: a.card.sentences.join(' '), model: explainIdOf('card'), cacheable: false };
  throw new BackendUnavailableError(a.error?.message ?? 'Neither the Coach nor the engine could explain this move. Try again in a moment.');
}
