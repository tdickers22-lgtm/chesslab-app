import crypto from 'node:crypto';
import { Chess } from 'chess.js';
import type Database from 'better-sqlite3';
import type { ToolLine } from '../../../shared/claims';
import type { EngineEval } from '../../../shared/types';
import type { FactCache } from '../../engine/budget';
import type { SearchOpts } from '../../engine/uci';
import type { TbResult } from '../../tablebase/types';
import type { EvidenceReport } from '../../model/evidence';
import type { ReviewContext, ToolResult, Trace } from '../types';
import { gameContextTool } from './game_context';
import { positionTool } from './position';
import { evaluateTool } from './evaluate';
import { refuteTool } from './refute';
import { compareTool } from './compare';
import { threatsTool } from './threats';
import { motifsTool } from './motifs';
import { tablebaseTool } from './tablebase';
import { masterGamesTool } from './master_games';
import { myHistoryTool } from './my_history';
import { checkAnswerTool } from './check_answer';

export const TOOL_TIMEOUT_MS = 15_000;
export const MAX_CALLS = 12;
export const BRIDGE_TTL_MS = 180_000;

export interface ToolDef {
  name: string;

  prefix: string;
  description: string;
  inputSchema: Record<string, unknown>;
  run(input: Record<string, unknown>, env: ToolEnv, id: string): Promise<ToolResult>;
}

export interface SessionDeps {

  run(fen: string, opts: SearchOpts): Promise<EngineEval[]>;
  cache?: FactCache | null;

  tb?: (fen: string) => Promise<TbResult | null>;
  offline?: () => boolean;
  masters?: () => Database.Database | null;
  evidence?: () => Promise<EvidenceReport | null>;

  storedTags?: (ply: number) => string[] | null;
  now?: () => number;
}

export interface ToolEnv extends SessionDeps {
  ctx: ReviewContext | null;

  deadline?: number;
  trace: Trace;
  resolveFen(input: unknown): string;
  fail(id: string, tool: string, fen: string | null, error: string): ToolResult;
  lineById(id: string): ToolLine | null;
  checkAnswer?: (input: unknown) => Record<string, unknown>;
}

export const TOOLS: ToolDef[] = [
  gameContextTool, positionTool, evaluateTool, refuteTool, compareTool, threatsTool,
  motifsTool, tablebaseTool, masterGamesTool, myHistoryTool, checkAnswerTool,
];
export const TOOL_NAMES = TOOLS.map((t) => t.name);
export const toolByName = (name: string): ToolDef | undefined => TOOLS.find((t) => t.name === name);

export function toolSpecs(allow?: string[]): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return TOOLS.filter((t) => !allow || allow.includes(t.name)).map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema }));
}

export class ToolInputError extends Error {}

export interface SessionOptions {
  ctx: ReviewContext | null;

  aboutFen?: string | null;
  deps: SessionDeps;
  maxCalls?: number;
  timeoutMs?: number;

  allow?: string[];
}

export interface CallOutcome { result: ToolResult; text: string }
export interface CallProgress { phase: 'start' | 'end'; tool: string; id?: string; ok?: boolean; ms?: number }

export class ToolSession {
  readonly trace: Trace = { results: [], calls: [] };
  private readonly counters = new Map<string, number>();
  private chain: Promise<unknown> = Promise.resolve();
  private checker: ((input: unknown) => Record<string, unknown>) | null = null;
  readonly maxCalls: number;
  readonly timeoutMs: number;

  constructor(readonly opts: SessionOptions) {
    this.maxCalls = opts.maxCalls ?? MAX_CALLS;
    this.timeoutMs = opts.timeoutMs ?? TOOL_TIMEOUT_MS;
  }

  onCall: ((e: CallProgress) => void) | null = null;

  get calls(): number { return this.trace.calls.length; }
  allowed(): string[] { return this.opts.allow ?? TOOL_NAMES; }
  setChecker(fn: (input: unknown) => Record<string, unknown>): void { this.checker = fn; }

  call(name: string, input: unknown): Promise<CallOutcome> {
    const run = async (): Promise<CallOutcome> => {
      this.progress({ phase: 'start', tool: name });
      const out = await this.callNow(name, input);
      this.progress({ phase: 'end', tool: name, id: out.result.id, ok: out.result.ok, ms: out.result.ms });
      return out;
    };
    const p = this.chain.then(run, run);
    this.chain = p.catch(() => {});
    return p;
  }

  private progress(e: CallProgress): void {
    try { this.onCall?.(e); } catch {  }
  }

  private nextId(prefix: string): string {
    const n = (this.counters.get(prefix) ?? 0) + 1;
    this.counters.set(prefix, n);
    return `${prefix}${n}`;
  }

  private env(): ToolEnv {
    const { ctx, deps } = this.opts;
    const trace = this.trace;
    const lineById = (id: string): ToolLine | null => {
      for (const r of trace.results) for (const l of r.lines) if (l.id === id) return l;
      return null;
    };
    const resolveFen = (input: unknown): string => {
      const inp = (input ?? {}) as { fen?: unknown; ply?: unknown; call?: unknown };
      if (typeof inp.fen === 'string' && inp.fen.trim()) {
        try { return new Chess(inp.fen.trim()).fen(); } catch { throw new ToolInputError('that FEN is not a legal position'); }
      }
      if (inp.ply !== undefined && inp.ply !== null) {
        const ply = Number(inp.ply);
        if (!ctx) throw new ToolInputError('a ply needs a game; give a FEN');
        if (!Number.isInteger(ply) || ply < 1 || ply > ctx.plies.length + 1) throw new ToolInputError(`ply must be 1 to ${ctx.plies.length + 1}`);
        return ply <= ctx.plies.length ? ctx.plies[ply - 1].fenBefore : ctx.plies[ctx.plies.length - 1].fenAfter;
      }
      if (typeof inp.call === 'string' && inp.call.trim()) {
        const want = inp.call.trim();
        const l = lineById(want);
        if (l) return l.fromFen;
        const r = trace.results.find((x) => x.id === want);
        if (r?.fen) return r.fen;
        throw new ToolInputError(`no earlier call ${want} with a position`);
      }
      if (this.opts.aboutFen) return this.opts.aboutFen;
      const f = ctx?.focus[0];
      if (ctx && f) return ctx.plies[f.ply - 1].fenBefore;
      throw new ToolInputError('give a ply or a FEN');
    };
    const fail = (id: string, tool: string, fen: string | null, error: string): ToolResult => ({
      id, tool, ok: false, output: { id, error }, facts: [], lines: [], fen, fields: {}, evalOf: null, error, ms: 0,
    });
    return { ...deps, ctx, trace, resolveFen, fail, lineById, checkAnswer: this.checker ?? undefined };
  }

  private async callNow(name: string, input: unknown): Promise<CallOutcome> {
    const def = toolByName(name);
    const t0 = Date.now();
    const prefix = def?.prefix ?? 'x';
    const id = this.nextId(prefix);
    const env = { ...this.env(), deadline: t0 + this.timeoutMs };
    let result: ToolResult;
    if (!def || !this.allowed().includes(name)) {
      result = env.fail(id, name, null, `unknown tool ${name}; tools: ${this.allowed().join(', ')}`);
    } else if (this.trace.calls.length >= this.maxCalls) {
      result = env.fail(id, name, null, `call cap reached (${this.maxCalls} calls per answer): write the answer now`);
    } else {
      const obj = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const timeout = new Promise<ToolResult>((resolve) => {
        timer = setTimeout(() => resolve(env.fail(id, name, null, 'budget_unmet: the search did not finish within 15 seconds')), this.timeoutMs);
      });
      try {
        result = await Promise.race([def.run(obj, env, id), timeout]);
      } catch (err) {
        result = env.fail(id, name, null, err instanceof ToolInputError ? err.message : `tool error: ${(err as Error).message}`);
      } finally {
        if (timer) clearTimeout(timer);
      }
    }
    result.ms = Date.now() - t0;

    this.trace.calls.push({ id, tool: name, input, ms: result.ms, ok: result.ok });
    if (result.ok) this.trace.results.push(result);
    return { result, text: JSON.stringify(result.ok ? result.output : { id, error: result.error }) };
  }
}

interface BridgeEntry { session: ToolSession; calls: number; maxCalls: number; expires: number }
const bridges = new Map<string, BridgeEntry>();

export function openBridge(session: ToolSession, opts: { maxCalls?: number; ttlMs?: number; now?: number } = {}): string {
  const token = crypto.randomBytes(24).toString('hex');
  bridges.set(token, { session, calls: 0, maxCalls: opts.maxCalls ?? MAX_CALLS, expires: (opts.now ?? Date.now()) + (opts.ttlMs ?? BRIDGE_TTL_MS) });
  return token;
}

export function closeBridge(token: string): void { bridges.delete(token); }

export interface BridgeReply { status: number; body: { ok: boolean; text?: string; error?: string } }

export async function bridgeCall(token: string, name: string, input: unknown, now: number = Date.now()): Promise<BridgeReply> {
  const b = bridges.get(token);
  if (!b) return { status: 401, body: { ok: false, error: 'unknown or expired token' } };
  if (now > b.expires) { bridges.delete(token); return { status: 401, body: { ok: false, error: 'token expired' } }; }
  if (!toolByName(name) || !b.session.allowed().includes(name)) return { status: 404, body: { ok: false, error: `unknown tool ${name}` } };
  if (b.calls >= b.maxCalls) return { status: 429, body: { ok: false, error: `call cap reached (${b.maxCalls} calls per answer): write the answer now` } };
  b.calls++;
  const out = await b.session.call(name, input);
  return { status: 200, body: { ok: out.result.ok, text: out.text } };
}

export function bridgeCount(): number { return bridges.size; }
