import type Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import { ToolSession, type SessionDeps } from './tools/index';
import { renderAnswer, sourceOf, findLine } from './render';
import { gateAnswer, gateSummary, type GateOptions } from './gate';
import { parseAnswer, ANSWER_SCHEMA } from './schema';
import { SYSTEM_PROMPT, gamePrompt, positionPrompt, statsPrompt, repairPrompt, type HistoryTurn } from './prompt';
import { engineCard, lineView } from './deterministic';
import { replayVariation, type Variation } from './context';
import { backendLabel } from './labels';
import { namedMove } from '../../shared/chess/namedMove';
import { clearWall, recordWall, standDownText, type Wall } from './walls';
import type {
  Answer, BackendName, EngineCard, GateResult, LineView, ReviewAnswer, ReviewContext, ReviewEffortLevel, Rerouted, Runner, RunnerError, RunnerResult,
} from './types';

export const COULD_NOT_VERIFY = 'I could not verify an answer to that.';

export interface AskRequest {
  kind: 'game' | 'position' | 'stats';
  gameId?: string;

  ply?: number | null;
  fen?: string;

  line?: string[];
  question: string;
  history?: HistoryTurn[];
}

export type PipelineEvent =
  | { type: 'status'; message: string }
  | { type: 'tool'; tool: string; id?: string; ok?: boolean; ms?: number }
  | { type: 'engine_card'; card: EngineCard }
  | { type: 'answer'; answer: ReviewAnswer }
  | { type: 'error'; error: { kind: string; message: string } };

export interface FallbackLink { backend: BackendName; runner: Runner; label?: string }

export const FALL_THROUGH: ReadonlySet<string> = new Set(['quota', 'auth', 'unavailable']);

export interface AskOptions {

  runner: Runner | null;
  backend: BackendName;

  label?: string;

  fallbacks?: FallbackLink[];

  skipped?: Array<{ backend: BackendName; label: string; wall: Wall }>;
  deps: SessionDeps;

  db?: Database.Database | null;
  effort?: ReviewEffortLevel;
  signal?: AbortSignal;
  onEvent?: (e: PipelineEvent) => void;

  loadContext?: (gameId: string, ply: number | null) => { ctx: ReviewContext; storedTags?: (ply: number) => string[] | null } | null;

  unavailableReason?: string | null;

  repairs?: number;
}

export class AskError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

interface TurnRecord { prompt: string; result: RunnerResult; gate: GateResult | null; backend: BackendName }

function persist(db: Database.Database | null | undefined, req: AskRequest, ans: ReviewAnswer, gate: GateResult | null, session: ToolSession | null, turns: TurnRecord[]): number | null {
  if (!db) return null;
  try {
    const trace = session ? {
      calls: session.trace.calls,
      results: session.trace.results.map((r) => ({ id: r.id, tool: r.tool, ok: r.ok, output: r.output, fields: r.fields, ms: r.ms })),
      turns: turns.map((t) => ({ backend: t.backend, raw: t.result.raw, error: t.result.error, ms: t.result.ms, usage: t.result.usage ?? null })),
    } : null;
    const gameId = req.kind === 'game' ? req.gameId! : req.kind === 'position' ? `fen:${req.fen}` : 'stats';
    const info = db.prepare(`INSERT INTO review_turns (game_id, ply, question, answer_json, gate_json, trace_json, backend, model, latency_ms, created_ts)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
      gameId, req.kind === 'game' && req.line?.length ? null : req.ply ?? null, req.question,
      JSON.stringify({ ...ans, card: ans.card ? { ...ans.card, sentences: ans.card.sentences } : null }),
      gate ? JSON.stringify({ sentences: gate.sentences, claimsChecked: gate.claimsChecked, reports: gate.reports }) : null,
      trace ? JSON.stringify(trace) : null,
      ans.backend, ans.model, ans.latencyMs, Date.now(),
    );
    return Number(info.lastInsertRowid);
  } catch (err) {
    console.warn(`[review] could not persist the turn: ${(err as Error).message}`);
    return null;
  }
}

export function currentRapid(db: Database.Database | null | undefined): number | null {
  if (!db) return null;
  try {
    const r = db.prepare("SELECT user_rating r FROM rated_games WHERE time_class = 'rapid' AND user_rating IS NOT NULL ORDER BY end_time DESC LIMIT 1").get() as { r: number } | undefined;
    return r?.r ?? null;
  } catch { return null; }
}

export async function ask(req: AskRequest, opts: AskOptions): Promise<ReviewAnswer> {
  const t0 = Date.now();
  const emit = (e: PipelineEvent) => { try { opts.onEvent?.(e); } catch {  } };
  const question = String(req.question ?? '').trim();
  if (!question) throw new AskError('Ask a question.');
  if (question.length > 2000) throw new AskError('That question is too long.');

  let ctx: ReviewContext | null = null;
  let storedTags: ((ply: number) => string[] | null) | undefined;
  let aboutFen: string | null = null;
  let prompt: string;
  let allow: string[] | undefined;

  let varLine = req.kind === 'game' && Array.isArray(req.line) && req.line.length ? req.line.map(String) : null;
  let ply = req.kind === 'game' && !varLine && Number.isInteger(req.ply) ? (req.ply as number) : null;
  let variation: Variation | null = null;
  const rating = currentRapid(opts.db);
  if (req.kind === 'game') {
    if (!req.gameId) throw new AskError('No game given.');
    const loader = opts.loadContext ?? (await import('./prewarm')).loadReviewContextForAsk;
    let l = loader(req.gameId, ply);
    if (!l) throw new AskError('Game not found or not readable.', 404);
    if (varLine) {
      try { variation = replayVariation(l.ctx, req.ply ?? 0, varLine); } catch (err) { throw new AskError(`That line does not fit the game: ${(err as Error).message}.`); }
    }
    const named = namedMove(question, l.ctx.plies, Number.isInteger(req.ply) ? req.ply! : null,
      variation && { sans: variation.sans, fens: [variation.fenBefore, variation.fenAfter] });
    if (named && (variation || named.ply !== ply)) {
      varLine = null;
      variation = null;
      ply = named.ply;
      req = { ...req, ply, line: undefined };
      l = loader(req.gameId!, ply) ?? l;
    }
    ctx = l.ctx;
    storedTags = l.storedTags;
    if (variation) {
      aboutFen = variation.fenBefore;
      prompt = gamePrompt(ctx, question, null, req.history, variation, rating);
    } else {
      if (ply !== null && (ply < 1 || ply > ctx.plies.length)) throw new AskError(`ply must be 1 to ${ctx.plies.length}`);
      aboutFen = ply ? ctx.plies[ply - 1].fenBefore : null;
      prompt = gamePrompt(ctx, question, ply, req.history, null, rating);
    }
  } else if (req.kind === 'position') {
    try { aboutFen = new Chess(String(req.fen ?? '')).fen(); } catch { throw new AskError('That FEN is not a legal position.'); }
    const line = Array.isArray(req.line) ? req.line.map(String).slice(0, 24) : [];
    prompt = positionPrompt(aboutFen, question, line, req.history, rating);
  } else {
    allow = ['my_history'];
    prompt = statsPrompt(question, req.history, rating);
  }
  const deps: SessionDeps = { ...opts.deps, ...(storedTags ? { storedTags } : {}) };

  let card: EngineCard | null = null;
  const cardJob = ctx && ply ? engineCard(ctx, ply, deps).then((c) => { card = c; if (c) emit({ type: 'engine_card', card: c }); return c; }).catch(() => null) : Promise.resolve(null);

  const gateOpts: GateOptions = {
    defaultAbout: ply ? { ply } : null, positionFen: req.kind === 'position' || variation ? aboutFen : null, userColor: ctx?.userColor ?? (aboutFen?.split(' ')[1] === 'b' ? 'b' : 'w'),

    earlier: (Array.isArray(req.history) ? req.history.slice(-4) : []).map((h) => String(h?.answer ?? '')),
  };

  const links: Array<{ backend: BackendName; runner: Runner; label: string }> = opts.runner
    ? [{ backend: opts.backend, runner: opts.runner, label: opts.label ?? backendLabel(opts.backend, opts.runner.model) },
      ...(opts.fallbacks ?? []).map((l) => ({ backend: l.backend, runner: l.runner, label: l.label ?? backendLabel(l.backend, l.runner.model) }))]
    : [];

  let rerouted: Rerouted | null = null;
  const firstSkip = opts.skipped?.[0];
  if (firstSkip) {
    rerouted = {
      from: firstSkip.backend, fromLabel: firstSkip.label, kind: 'walled',
      reason: standDownText(firstSkip.label, 'walled', firstSkip.wall), until: firstSkip.wall.stated ?? firstSkip.wall.until,
    };
  }

  const standDowns: string[] = (opts.skipped ?? []).map((s) => standDownText(s.label, 'walled', s.wall));

  type Parts = { gate: GateResult | null; session: ToolSession | null; answer: Answer | null; error: RunnerError | null; repaired: boolean; turns: TurnRecord[]; model: string | null; backend: BackendName };
  const finish = async (parts: Parts): Promise<ReviewAnswer> => {
    await cardJob;
    const g = parts.gate;
    const kept = g ? g.kept : [];
    const hasChecked = kept.some((s) => s.label === 'checked');
    const fallback = !hasChecked;
    const sentences = fallback
      ? [{ text: COULD_NOT_VERIFY, about: null, label: 'general' as const, reasons: [], claims: 0, lineIds: [] }]
      : kept;
    const src = parts.session ? sourceOf(parts.session.trace, ctx) : null;
    const ids = new Set<string>();
    if (!fallback) for (const s of kept) for (const id of s.lineIds) ids.add(id);
    let showLine: string | null = null;
    if (!fallback && parts.answer?.showLine && src && findLine(src, parts.answer.showLine)) showLine = parts.answer.showLine;
    else if (!fallback) showLine = [...ids][0] ?? null;
    if (showLine) ids.add(showLine);
    const lines: LineView[] = [];
    if (src) for (const id of ids) { const l = findLine(src, id); if (l) lines.push(lineView(l)); }
    const ans: ReviewAnswer = {
      turnId: null, question, sentences, showLine, lines, card,
      footer: {
        claimsChecked: g ? g.kept.reduce((a, s) => a + s.claims, 0) : 0, sentencesCut: g ? g.dropped.length : 0, repaired: parts.repaired,
        reasons: g ? [...new Set(g.dropped.flatMap((s) => s.reasons))].slice(0, 12) : [],
      },
      fallback,
      backend: parts.backend,
      model: parts.backend === 'card' ? null : parts.model,
      answeredBy: parts.backend === 'card' ? null : backendLabel(parts.backend, parts.model),
      latencyMs: Date.now() - t0,
      toolCalls: parts.session?.trace.calls.length ?? 0,
      error: parts.error ? { kind: parts.error.kind, message: parts.error.message } : null,
      rerouted,
    };
    ans.turnId = parts.error?.kind === 'aborted' ? null : persist(opts.db, req, ans, g, parts.session, parts.turns);
    emit({ type: 'answer', answer: ans });
    return ans;
  };

  if (!links.length) {
    return finish({ gate: null, session: null, answer: null, error: { kind: 'unavailable', message: opts.unavailableReason ?? 'No Coach backend is available.' }, repaired: false, turns: [], model: null, backend: 'card' });
  }

  const newSession = (): ToolSession => {
    const s = new ToolSession({ ctx, aboutFen, deps, allow });
    s.setChecker((draft) => {
      const a = parseAnswer(draft);
      if (!a) return { passed: false, note: 'The draft is not an answer object: {"sentences": [{"text": ..., "about": ...}], "showLine": ...}' };
      return gateSummary(gateAnswer(renderAnswer(a, sourceOf(s.trace, ctx)), ctx, s.trace, gateOpts));
    });
    return s;
  };
  const runTurn = async (link: typeof links[number], session: ToolSession, p: string): Promise<RunnerResult> => link.runner.run({
    system: SYSTEM_PROMPT, prompt: p, schema: ANSWER_SCHEMA as unknown as Record<string, unknown>,
    session, model: link.runner.model, effort: opts.effort ?? 'medium', signal: opts.signal,
    onEvent: (e) => emit(e.type === 'tool' ? { type: 'tool', tool: e.tool ?? '', id: e.id, ok: e.ok, ms: e.ms } : { type: 'status', message: e.message ?? '' }),
  });

  if (rerouted) emit({ type: 'status', message: `${rerouted.reason}, asking ${links[0].label}` });
  emit({ type: 'status', message: 'thinking' });
  const turns: TurnRecord[] = [];
  let at = 0;
  let session = newSession();
  let first = await runTurn(links[0], session, prompt);
  turns.push({ prompt, result: first, gate: null, backend: links[0].backend });

  while (first.error && FALL_THROUGH.has(first.error.kind) && !opts.signal?.aborted) {
    const failed = links[at];

    const wall = recordWall(opts.db ?? null, failed.backend, first.error);
    const why = standDownText(failed.label, first.error.kind, wall);
    standDowns.push(why);
    if (at + 1 >= links.length) break;
    rerouted ??= { from: failed.backend, fromLabel: failed.label, kind: first.error.kind, reason: why, until: wall ? (wall.stated ?? wall.until) : null };
    at++;
    emit({ type: 'status', message: `${why}, asking ${links[at].label}` });
    session = newSession();
    first = await runTurn(links[at], session, prompt);
    turns.push({ prompt, result: first, gate: null, backend: links[at].backend });
  }
  const link = links[at];
  if (first.error || !first.answer) {
    const err = first.error ?? { kind: 'error' as const, message: 'no answer' };

    const allWalled = FALL_THROUGH.has(err.kind);
    const error: RunnerError = allWalled && standDowns.length ? { kind: err.kind, message: `${standDowns.join(', and ')}.` } : err;
    return finish({ gate: null, session, answer: null, error, repaired: false, turns, model: first.model, backend: allWalled ? 'card' : link.backend });
  }
  clearWall(opts.db ?? null, link.backend);
  let answer = first.answer;
  let gate = gateAnswer(renderAnswer(answer, sourceOf(session.trace, ctx)), ctx, session.trace, gateOpts);
  turns[turns.length - 1].gate = gate;
  let repaired = false;
  const repairs = opts.repairs ?? 1;
  for (let i = 0; i < repairs && gate.dropped.length > 0 && !opts.signal?.aborted; i++) {
    emit({ type: 'status', message: 'checking' });
    const rp = repairPrompt(prompt, answer, gate.dropped, session.trace.results);

    const second = await runTurn(link, session, rp);
    turns.push({ prompt: rp, result: second, gate: null, backend: link.backend });
    if (second.error || !second.answer) break;
    const g2 = gateAnswer(renderAnswer(second.answer, sourceOf(session.trace, ctx)), ctx, session.trace, gateOpts);
    turns[turns.length - 1].gate = g2;
    repaired = true;

    if (g2.kept.filter((s) => s.label === 'checked').length >= gate.kept.filter((s) => s.label === 'checked').length) {
      answer = second.answer;
      gate = g2;
    }
  }
  return finish({ gate, session, answer, error: null, repaired, turns, model: first.model, backend: link.backend });
}
