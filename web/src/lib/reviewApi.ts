import { api } from './api';
import { postSSE, type SSEEvent } from './sse';
import type {
  ClockReading, EngineCard, GatedSentence, KeyMoment, KeyMoments, LineView, ReviewAnswer,
} from '../../../server/review/types';
import type { Judgement } from '../../../shared/types';
import type { MoveClass } from '../../../server/analysis/classify';
import type {
  AccuracyRank, GameRating, RatingNote, GameReport, PhaseReport, PhaseSpan, PlayerReport,
} from '../../../server/analysis/report';

export type { ClockReading, EngineCard, GatedSentence, KeyMoment, KeyMoments, LineView, ReviewAnswer };

export type {
  MoveClass, AccuracyRank, GameRating, RatingNote, GameReport, PhaseReport, PhaseSpan, PlayerReport,
};

export type Severity = 'inaccuracy' | 'mistake' | 'blunder';

export interface EvalRow { ply: number; cp: number; bestMove: string }
export interface MistakeRow {
  id: number; gameId: string; ply: number; fen: string;
  movePlayed: string; bestMove: string;
  evalBefore: number; evalAfter: number; cpLoss: number;
  severity: Severity; phase: string;
  motifs: string[]; bestLine: string[];
}
export interface PlyClass {
  reason?: string;
  ply: number; cls: MoveClass; bestUci: string; playedUci: string;
  isBest: boolean; winBefore: number; winAfter: number; drop: number;
  cpBefore: number; cpAfter: number;

  gift?: number;

  severity?: Severity | null;
}
export interface GameFull {
  id: string; url: string | null; endTime: number; timeClass: string; timeControl: string | null;
  color: 'white' | 'black'; result: 'win' | 'loss' | 'draw' | 'abandoned'; resultDetail: string;
  userRating: number; oppRating: number; oppName: string | null;
  eco: string | null; openingName: string | null; plyCount: number;
  analyzed: 0 | 1; accuracy: number | null; pgn: string;
}
export type Counts = Record<MoveClass, number>;

export interface ReviewPayload {

  provisional?: boolean;

  settled?: number[];

  outdated?: boolean;
  game: GameFull;
  evals: EvalRow[];
  mistakes: MistakeRow[];
  moves?: PlyClass[];
  summary?: { user: Counts; opp: Counts };

  report?: GameReport;
  refined?: boolean;
  reviewed?: boolean;

  drills?: boolean;
  clocks: ClockReading[];
  keyMoments: KeyMoments;

  series: Array<number | null>;
}

export interface ThreatsResult {
  sideToMove: string;
  inCheck: boolean;
  threatBySideNotToMove: { side: string; id: string; sans: string[]; forced: number; eval: string } | string | null;
  capturableWithProfit: Array<{ square: string; piece: string; owner: string; gainForCapturer: number; capturer: string }>;
  lines: Array<{ id: string; fromFen: string; sans: string[] }>;
}

export interface HistoryTurn {
  id: number; ply: number | null; question: string; answer: ReviewAnswer | null;
  backend: string; model: string | null; latencyMs: number; createdTs: number;
}

export const getReview = (id: string) => api<ReviewPayload>(`/games/${encodeURIComponent(id)}`);
export const analyzeGame = (id: string) => api<ReviewPayload>(`/games/${encodeURIComponent(id)}/analyze`, { json: {} });

export const recheckMove = (id: string, ply: number) => api<ReviewPayload>(`/games/${encodeURIComponent(id)}/recheck`, { json: { ply } });
export const markReviewed = (id: string) => api<{ reviewed: boolean }>(`/games/${encodeURIComponent(id)}/reviewed`, { json: {} });

export const getMoments = (id: string) => api<KeyMoments & { waiting?: string | null }>(`/review/${encodeURIComponent(id)}/moments`);
export const getCard = (id: string, ply: number, signal?: AbortSignal) =>
  api<EngineCard>(`/review/${encodeURIComponent(id)}/card?ply=${ply}`, { signal });
export const getThreats = (fen: string, signal?: AbortSignal) =>
  api<ThreatsResult>(`/review/threats?fen=${encodeURIComponent(fen)}`, { signal });
export const getHistory = (id: string) => api<{ turns: HistoryTurn[] }>(`/review/${encodeURIComponent(id)}/history`);

export const judgeMove = (fen: string, uci: string, o: { rating?: number | null; target?: 'mate' | null; puzzleId?: string; signal?: AbortSignal } = {}) =>
  api<Judgement>('/model/srs/judge', { json: { fen, uci, rating: o.rating ?? undefined, target: o.target ?? undefined, puzzleId: o.puzzleId }, signal: o.signal });

export const prioritizeMissed = (gameId: string, plies: number[]) =>
  api<{ results?: unknown }>('/model/srs/prioritize', { json: { gameId, plies } });

export type AskTarget =
  | { mode: 'game'; gameId: string; ply: number | null; line?: string[] }
  | { mode: 'position'; fen: string; line?: string[] }
  | { mode: 'stats' };

export interface AskHistoryItem { question: string; answer: string }

export function askPath(t: AskTarget): string {
  if (t.mode === 'game') return `/api/review/${encodeURIComponent(t.gameId)}/ask`;
  if (t.mode === 'position') return '/api/review/position/ask';
  return '/api/review/stats/ask';
}

export function askBody(t: AskTarget, question: string, history: AskHistoryItem[]): Record<string, unknown> {
  const h = history.slice(-4);
  if (t.mode === 'game') return t.line?.length ? { question, ply: t.ply ?? 0, line: t.line, history: h } : { question, ply: t.ply, history: h };
  if (t.mode === 'position') return { question, fen: t.fen, line: t.line ?? [], history: h };
  return { question, history: h };
}

export type AskEvent =
  | { type: 'status'; message: string }
  | { type: 'tool'; tool: string; id?: string; ok?: boolean; ms?: number }
  | { type: 'engine_card'; card: EngineCard }
  | { type: 'answer'; answer: ReviewAnswer }
  | { type: 'error'; message: string; kind?: string };

export function toAskEvent(e: SSEEvent): AskEvent | null {
  let data: unknown = null;
  try { data = e.data ? JSON.parse(e.data) : null; } catch { return null; }
  const d = (data ?? {}) as Record<string, unknown>;
  switch (e.event) {
    case 'status': return { type: 'status', message: String(d.message ?? '') };
    case 'tool': return { type: 'tool', tool: String(d.tool ?? ''), id: d.id as string | undefined, ok: d.ok as boolean | undefined, ms: d.ms as number | undefined };
    case 'engine_card': return { type: 'engine_card', card: data as EngineCard };
    case 'answer': return { type: 'answer', answer: data as ReviewAnswer };
    case 'error': return { type: 'error', message: String(d.message ?? 'The Coach failed.'), kind: d.kind as string | undefined };
    default: return null;
  }
}

export async function ask(t: AskTarget, question: string, history: AskHistoryItem[], opts: { signal?: AbortSignal; onEvent?: (e: AskEvent) => void } = {}): Promise<ReviewAnswer> {
  let answer: ReviewAnswer | null = null;
  let failure: string | null = null;
  await postSSE(askPath(t), askBody(t, question, history), {
    signal: opts.signal,
    onEvent: (raw) => {
      const e = toAskEvent(raw);
      if (!e) return;
      if (e.type === 'answer') answer = e.answer;
      if (e.type === 'error') failure = e.message;
      opts.onEvent?.(e);
    },
  });
  if (answer) return answer;
  throw new Error(failure ?? 'The Coach did not answer.');
}

export function moveLabel(ply: number, san: string, startFen?: string): string {
  const parts = (startFen ?? '').split(' ');
  const startNo = Number(parts[5]) || 1;
  const blackFirst = parts[1] === 'b';
  const idx = ply - 1 + (blackFirst ? 1 : 0);
  const moveNo = startNo + Math.floor(idx / 2);
  return idx % 2 === 0 ? `${moveNo}.${san}` : `${moveNo}...${san}`;
}

export function answerText(a: ReviewAnswer | null): string {
  if (!a) return '';
  return a.sentences.map((s) => s.text).join(' ');
}
