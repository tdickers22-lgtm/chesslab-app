import { Router, type Request, type Response } from 'express';
import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';
import { localDate, recordAsk, type AskItem, type DayAsk, type PlanKind } from '../model/plandebt';
import {
  buildCandidates, buildContext, clockFlagStats, computeLeakInventory, withBlockId,
} from '../model/session/context';
import { allocate, allocationAssumptions } from '../model/session/allocate';
import {
  DEFAULT_PARAMS, MV, SRS_TIME_CRITICAL_THRESHOLD, clockCeilingElo, lcbFactor, mv0,
  paramAssumptions, playMV, withRelativeLabFloor,
} from '../model/session/value';
import {
  ONE_RULE_BY_LEAK, activeBlock, activeSession, createSession, finishBlock, finishSession,
  getSession, history, oneRuleFor, planHash, realizedForBlock, reconcilePlay, replan, startBlock,
  writeDebrief,
} from '../model/session/store';
import {
  designMatrixRank, fitTransfer, leakStateMachine, learningProgress, maybeWriteTransferCheckpoint,
  readActivityCalib, type LeakDiagnosis,
} from '../model/session/learn';
import type { BlockRealization } from '../model/session/store';
import type {
  ActivityCalib, ActivityCandidate, ActivityId, Block, BlockRow, BlockStatus, BlockTarget,
  ClockStats, Ctx, DebriefRow, Leak, LeakShares, MCapSource, Params, PlanResult, Protocol,
  Provenance, RelativeValue, SessionRow,
} from '../model/session/types';

const router = Router();

const DEFAULT_PREVIEW_MINUTES = 60;

const DOUBLE_CLICK_WINDOW_MS = 120_000;

function round(n: number, places = 4): number {
  const f = 10 ** places;
  return Math.round(n * f) / f;
}

function guard(fn: (req: Request, res: Response) => void) {
  return (req: Request, res: Response): void => {
    try {
      fn(req, res);
    } catch (e) {
      const message = (e as Error).message ?? String(e);

      const missing = /no such table: (sessions|session_blocks|session_debrief|leak_state|activity_calib)/.test(message);
      res.status(missing ? 503 : 500).json({
        error: missing ? 'session storage is not migrated yet (database migration v8)' : message,
      });
    }
  };
}

function clampMinutes(value: unknown, params: Params = DEFAULT_PARAMS): number | null {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return Math.min(params.planMaxMinutes, Math.max(params.planMinMinutes, Math.round(n)));
}

function timestampFrom(value: unknown): number | null {
  if (value == null) return null;
  const t = Date.parse(String(value));
  return Number.isFinite(t) ? t : null;
}

const CTX_TTL_MS = 20_000;

let cached: { ctx: Ctx; params: Params; builtAt: number; fingerprint: string } | null = null;

const previewCache = new Map<number, Record<string, unknown>>();

export function invalidateSessionContext(): void {
  cached = null;
  previewCache.clear();
}

function ctxFingerprint(ctx: Ctx): string {
  const { nowTs: _now, sessionId: _seed, layoffDays, ...rest } = ctx;
  return JSON.stringify({ ...rest, layoffDays: Math.round(layoffDays * 100) / 100 });
}

function contextFor(nowTs: number, params: Params): Ctx {
  if (cached && cached.params === params && nowTs - cached.builtAt < CTX_TTL_MS
      && cached.ctx.todayLocal === localDate(new Date(nowTs))) {
    return cached.ctx;
  }
  const ctx = buildContext({ nowTs, params });
  const fingerprint = ctxFingerprint(ctx);
  if (!cached || cached.params !== params || cached.fingerprint !== fingerprint) previewCache.clear();
  cached = { ctx, params, builtAt: nowTs, fingerprint };
  return ctx;
}

function seedFor(ctx: Ctx): string {
  return `${ctx.todayLocal}#${ctx.sessionsToday.length}`;
}

export const TRANSFER_NOTE = 'Whether this training raises your rating has not been measured for you yet. '
  + 'It takes months of regular sessions and rated games before the data can say.';

function scaleTransfer(params: Params, scale: number): Params {
  return { ...params, RHO_BASE: params.RHO_BASE * scale, rhoReview: params.rhoReview * scale };
}

function counterfactualLabel(scale: number): string {
  if (Math.abs(scale - 1 / 3) < 0.01) return 'if transfer is a third of what we assume';
  return `if transfer is ${round(scale, 3)} times what we assume`;
}

function protocolsFor(clock: ClockStats, params: Params): Protocol[] {
  if (clock.retired || clock.n <= 0) return [];
  return [{
    id: 'clock',
    title: 'Clock protocol',
    rule: '20 seconds a move. Under 2:00 at move 30, play the first safe candidate.',
    ceilingElo: round(clockCeilingElo(clock.flagRate, clock.scoreGap, params), 3),
    provenance: 'measured',
    retireWhen: `it retires itself when the flag rate falls under ${Math.round(params.clockRetireFlagRate * 100)}%`
      + ` over the trailing 180 days; it is ${(clock.flagRate * 100).toFixed(1)}% over ${clock.n} games`,
  }];
}

function topLeak(ctx: Ctx): Leak | null {
  const binding = ctx.leaks.filter((l) => l.phase === 'binding');
  const pool = binding.length ? binding : ctx.leaks;
  let best: Leak | null = null;
  let bestL = -Infinity;
  for (const stat of pool) {
    if (stat.L > bestL) { best = stat.leak; bestL = stat.L; }
  }
  return best;
}

function relativeValueOf(blocks: readonly Block[]): RelativeValue[] {
  const total = blocks.reduce((sum, b) => sum + Math.max(0, b.expectedElo), 0);
  return blocks.map((b) => ({
    blockId: b.id,
    share: total > 0 ? round(Math.max(0, b.expectedElo) / total, 4) : 0,
  }));
}

export interface ComposeOptions {
  nowTs?: number;
  params?: Params;

  ctx?: Ctx;

  rhoScale?: number;

  withCounterfactual?: boolean;

  includePlay?: boolean;
}

export function composePlan(minutes: number, opts: ComposeOptions = {}): PlanResult {
  const params = opts.params ?? DEFAULT_PARAMS;
  const nowTs = opts.nowTs ?? Date.now();
  const base = opts.ctx ?? contextFor(nowTs, params);
  const ctx: Ctx = { ...base, sessionId: seedFor(base) };
  const scale = opts.rhoScale ?? 1;
  const includePlay = opts.includePlay ?? false;
  const scaled = scale === 1 ? params : scaleTransfer(params, scale);
  const candidates = buildCandidates(ctx, scaled);
  const solveParams = includePlay ? scaled : withRelativeLabFloor(scaled, candidates, ctx.leaks);

  const allocation = allocate(ctx, minutes, solveParams, { candidates, includePlay });

  const counterfactualScale = 1 / 3;

  const counterfactual = opts.withCounterfactual !== true
    ? { label: counterfactualLabel(counterfactualScale), scale: counterfactualScale, blocks: [] as Block[] }
    : {
      label: counterfactualLabel(counterfactualScale),
      scale: counterfactualScale,
      blocks: composePlan(minutes, {
        ...opts, ctx: base, nowTs, params, rhoScale: counterfactualScale, withCounterfactual: false,
      }).blocks,
    };

  return {
    ...allocation,
    date: ctx.todayLocal,
    arm: ctx.arm,
    protocols: protocolsFor(ctx.clock, solveParams),
    oneRule: oneRuleFor(topLeak(ctx)),
    relativeValue: relativeValueOf(allocation.blocks),
    assumptions: [...paramAssumptions(solveParams), ...allocationAssumptions(solveParams)],
    dataTier: ctx.dataTier,
    windowGames: ctx.windowGames,
    untaggedShare: round(ctx.untaggedShare, 4),
    planHash: planHash(allocation.blocks, solveParams),
    counterfactual,
  };
}

export type BlockView = Omit<Block, 'expectedElo'> & { blockId?: string };

function blockView(block: Block, blockId?: string): BlockView {
  const { expectedElo: _elo, ...rest } = block;
  return {
    ...rest,

    deepLink: withBlockId(block.deepLink, blockId ?? block.id),
    blockId,
  };
}

function planView(plan: PlanResult, blocks: BlockView[], params: Params): Record<string, unknown> {
  return {
    minutes: plan.minutes,
    blocks,

    mvFloor: params.MV_FLOOR,
    protocols: plan.protocols,
    oneRule: plan.oneRule,
    relativeValue: plan.relativeValue,

    relativeValueBasis: 'assumed' as Provenance,
    assumptions: plan.assumptions,

    unallocatedMinutes: plan.unallocatedWholeMinutes,
    unallocatedNote: plan.unallocatedNote,
    quantisationLoss: round(plan.quantisationLoss, 5),
    sharedHeadroomCorrection: round(plan.sharedHeadroomCorrection, 5),
    dataTier: plan.dataTier,
    dataTierNote: dataTierNote(plan.dataTier),
    windowGames: plan.windowGames,
    untaggedShare: plan.untaggedShare,

    rejected: plan.rejected.map((r) => ({ ...r, mvFloor: params.MV_FLOOR })),
    planHash: plan.planHash,
    counterfactual: {
      label: plan.counterfactual.label,
      scale: round(plan.counterfactual.scale, 4),
      blocks: plan.counterfactual.blocks.map((b) => blockView(b)),
    },
  };
}

function dataTierNote(tier: PlanResult['dataTier']): string | null {
  if (tier === 'assumed') return 'Too few recent games are analysed, so this is your career profile, not your current form.';
  if (tier === 'thin') return 'Few recent games are analysed, so this looks back over your last 400 games.';
  return null;
}

export interface CurriculumStanding {

  status: 'scheduled' | 'rejected' | 'priced' | 'absent';
  id: string | null;
  title: string | null;

  mv0: number | null;
  mvFloor: number;

  ratio: number | null;
  clearsFloor: boolean | null;

  reason: string | null;

  basis: Provenance;
}

function curriculumStanding(
  candidates: readonly ActivityCandidate[], ctx: Ctx, params: Params, plan?: PlanResult,
): CurriculumStanding {
  const study = candidates.filter((c) => c.kind === 'study');
  const floor = params.MV_FLOOR;
  const scheduled = plan?.blocks.find((b) => b.kind === 'study') ?? null;
  const rejected = plan?.rejected.filter((r) => r.kind === 'study').sort((a, b) => b.mv0 - a.mv0)[0] ?? null;

  const pick = (scheduled && study.find((c) => c.id === scheduled.id))
    ?? (rejected && study.find((c) => c.id === rejected.id))
    ?? study.map((c) => ({ c, v: mv0(c, ctx.leaks, params) })).sort((a, b) => b.v - a.v)[0]?.c
    ?? null;
  if (!pick) {
    return { status: 'absent', id: null, title: null, mv0: null, mvFloor: floor, ratio: null, clearsFloor: null, reason: null, basis: 'assumed' };
  }
  const v = round(mv0(pick, ctx.leaks, params), 6);
  return {
    status: !plan ? 'priced' : scheduled ? 'scheduled' : rejected ? 'rejected' : 'absent',
    id: pick.id,
    title: pick.title,
    mv0: v,
    mvFloor: floor,
    ratio: floor > 0 ? round(v / floor, 3) : null,
    clearsFloor: v >= floor,
    reason: !scheduled && rejected ? rejected.reason : null,
    basis: 'assumed',
  };
}

function srsNote(ctx: Ctx): string {
  if (ctx.srs.timeCriticality < SRS_TIME_CRITICAL_THRESHOLD) {
    return `there is no time-critical review today; ${ctx.srs.total} cards are competing on value like everything else`;
  }
  return `${ctx.srs.total} cards in the filtered pool, ${round(ctx.srs.timeCriticality, 3)} of a card's value lost per day of delay`;
}

function oneRuleFromText(text: string | null): { leak: Leak | null; text: string } {
  const fallback = oneRuleFor(null);
  if (!text) return fallback;
  for (const [leak, rule] of Object.entries(ONE_RULE_BY_LEAK) as Array<[Leak, string]>) {
    if (rule === text) return { leak, text };
  }
  return { leak: null, text };
}

function sessionView(session: SessionRow): Record<string, unknown> {
  return {
    id: session.id,
    date: session.date,
    arm: session.arm,
    startedTs: session.started_ts,
    finishedTs: session.finished_ts,
    askedMinutes: session.asked_minutes,
    realizedMinutes: session.realized_minutes,
    oneRule: oneRuleFromText(session.one_rule),
    dataTier: session.data_tier,
    windowGames: session.window_games,
    unallocatedMinutes: session.unallocated_minutes,
    sharedHeadroomCorrection: session.shared_headroom_correction,
    planHash: session.plan_hash,
    parentId: session.parent_id,
    escalated: session.escalated === 1,
    note: session.note,
  };
}

function frozenBlocks(session: SessionRow): Map<number, Block> {
  try {
    const parsed = JSON.parse(session.plan_json) as Block[];
    return new Map(parsed.map((b) => [b.pos, b]));
  } catch {
    return new Map();
  }
}

export interface StoredBlockView {
  id: string;
  pos: number;
  kind: ActivityId;
  title: string;
  minutes: number;
  units: { n: number; unit: string } | null;
  target: BlockTarget;
  leak: Leak | null;
  deepLink: string;
  reason: string;
  provenance: Provenance;
  targetP: number | null;
  explore: boolean;
  droppable: boolean;
  leakShares: LeakShares;
  mCapSource: MCapSource;
  startedTs: number | null;
  endedTs: number | null;
  status: BlockStatus | null;
  realized: {
    minutes: number;
    units: number;
    pSolve: number | null;
    source: BlockRealization['source'];
    pendingSync: boolean;
    basis: Provenance;
  };
}

function storedBlockView(row: BlockRow, frozen: Block | undefined, nowTs: number): StoredBlockView {
  const realized = realizedForBlock(row, nowTs);
  return {
    id: row.id,
    pos: row.pos,
    kind: row.kind,
    title: frozen?.title ?? row.kind,
    minutes: row.planned_minutes,
    units: frozen?.units ?? (row.planned_units != null ? { n: row.planned_units, unit: 'items' } : null),
    target: frozen?.target ?? (safeJson(row.target_json) as BlockTarget),
    leak: row.leak,
    deepLink: withBlockId(row.deep_link, row.id),
    reason: row.reason,
    provenance: row.provenance,
    targetP: row.target_p,
    explore: row.explore === 1,
    droppable: row.droppable === 1,
    leakShares: frozen?.leakShares ?? {},
    mCapSource: frozen?.mCapSource ?? 'tau',
    startedTs: row.started_ts,
    endedTs: row.ended_ts,
    status: row.status,
    realized: {
      minutes: round(row.realized_minutes ?? realized.minutes, 2),
      units: row.units_done ?? realized.units,
      pSolve: realized.pSolve == null ? null : round(realized.pSolve, 3),
      source: realized.source,
      pendingSync: realized.pendingSync,
      basis: realized.source === 'reported' ? 'assumed' : 'measured',
    },
  };
}

function safeJson(text: string | null): unknown {
  try {
    return JSON.parse(text || '{}');
  } catch {
    return {};
  }
}

export const LEGACY_KIND: Readonly<Record<ActivityId, PlanKind>> = Object.freeze({
  review: 'review',
  safecheck: 'puzzles',
  srs: 'drill',
  convert: 'puzzles',
  rookeg: 'puzzles',
  recall: 'drill',
  coach: 'coach',
  deepcalc: 'puzzles',
  study: 'study',
  tactics: 'puzzles',
  repertoire: 'repertoire',
  warmup: 'puzzles',
  play: 'play',
});

const ASKABLE: ReadonlySet<ActivityId> = new Set<ActivityId>([
  'review', 'srs', 'tactics', 'warmup', 'study', 'coach', 'play',
]);

function askRefFor(block: Block): string | undefined {
  if (block.target.gameId) return block.target.gameId;
  if (block.target.courseId) return `${block.target.courseId}:${block.target.lessonId ?? ''}`;
  if (block.target.themes?.length) return block.target.themes.join(',');
  return undefined;
}

export function recordSessionAsk(plan: PlanResult, date: string): DayAsk {
  const items: AskItem[] = [];
  for (const block of plan.blocks) {
    if (!ASKABLE.has(block.kind)) continue;
    items.push({
      kind: LEGACY_KIND[block.kind],
      minutes: block.minutes,
      count: block.units?.n,
      ref: askRefFor(block),
    });
  }
  const ask: DayAsk = { target: plan.minutes, items };
  recordAsk(date, ask);
  return ask;
}

router.get('/preview', guard((req, res) => {
  const params = DEFAULT_PARAMS;
  const minutes = clampMinutes(req.query.minutes ?? DEFAULT_PREVIEW_MINUTES, params);
  if (minutes == null) {
    res.status(400).json({ error: 'minutes must be a number' });
    return;
  }
  const nowTs = Date.now();
  const ctx = contextFor(nowTs, params);
  const memo = previewCache.get(minutes);
  if (memo) {
    res.json(memo);
    return;
  }
  const plan = composePlan(minutes, { nowTs, params, ctx });
  const body = {
    ...planView(plan, plan.blocks.map((b) => blockView(b)), params),
    arm: plan.arm,
    srsNote: srsNote(ctx),
    layoffDays: round(ctx.layoffDays, 1),
    curriculum: curriculumStanding(buildCandidates(ctx, params), ctx, params, plan),
  };
  previewCache.set(minutes, body);
  res.json(body);
}));

router.post('/', guard((req, res) => {
  const params = DEFAULT_PARAMS;
  const minutes = clampMinutes(req.body?.minutes, params);
  if (minutes == null) {
    res.status(400).json({ error: 'minutes must be a number between 10 and 300' });
    return;
  }
  const nowTs = timestampFrom(req.body?.at) ?? Date.now();

  const running = activeSession();
  if (running) {

    const doubleClick = running.session.asked_minutes === minutes
      && running.session.parent_id == null
      && nowTs - running.session.started_ts <= DOUBLE_CLICK_WINDOW_MS;
    res.status(doubleClick ? 200 : 409).json({
      ...(doubleClick ? {} : { error: 'a session is already running' }),
      id: running.session.id,
      created: false,
      ...sessionRead(running.session, running.blocks, nowTs),
    });
    return;
  }

  const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : null;
  const ctx = contextFor(nowTs, params);
  const plan = composePlan(minutes, { nowTs, params, ctx });
  const created = createSession(plan, params, { nowTs, note });

  if (created.created) recordSessionAsk(plan, created.session.date);
  invalidateSessionContext();

  const frozen = frozenBlocks(created.session);
  res.status(201).json({
    ...planView(plan, created.blocks.map((row) => blockView(frozen.get(row.pos) ?? plan.blocks[row.pos], row.id)), params),
    id: created.session.id,
    date: created.session.date,
    arm: created.session.arm,
    startedTs: created.session.started_ts,
    created: created.created,
    curriculum: curriculumStanding(buildCandidates(ctx, params), ctx, params, plan),
  });
}));

router.get('/active', guard((_req, res) => {
  const nowTs = Date.now();
  const running = activeSession();
  if (!running) {
    res.status(204).end();
    return;
  }

  reconcilePlay(running.session.id, nowTs);
  const refreshed = getSession(running.session.id) ?? running;
  res.json(sessionRead(refreshed.session, refreshed.blocks, nowTs));
}));

function sessionRead(session: SessionRow, rows: BlockRow[], nowTs: number): Record<string, unknown> {
  const frozen = frozenBlocks(session);
  const blocks = rows.map((row) => storedBlockView(row, frozen.get(row.pos), nowTs));
  const current = activeBlock(nowTs);
  const elapsedMin = Math.max(0, (nowTs - session.started_ts) / 60_000);
  return {
    session: sessionView(session),

    protocols: protocolsFor(clockFlagStats(nowTs, DEFAULT_PARAMS), DEFAULT_PARAMS),
    blocks,
    currentBlock: current && current.sessionId === session.id
      ? blocks.find((b) => b.id === current.blockId) ?? null
      : null,
    elapsedMin: round(elapsedMin, 1),
    remainingMin: round(Math.max(0, session.asked_minutes - elapsedMin), 1),
    overrunMin: round(Math.max(0, elapsedMin - session.asked_minutes), 1),
    realizedByBlock: rows.map((row) => {
      const realized = realizedForBlock(row, nowTs);
      return {
        blockId: row.id,
        realizedMinutes: round(row.realized_minutes ?? realized.minutes, 2),
        unitsDone: row.units_done ?? realized.units,
        status: row.status,
        pendingSync: realized.pendingSync,
        basis: realized.source === 'reported' ? 'assumed' : 'measured',
      };
    }),
  };
}

router.get('/history', guard((req, res) => {
  const raw = Number(req.query.limit);
  const limit = Number.isFinite(raw) ? Math.min(100, Math.max(1, Math.round(raw))) : 20;
  const entries = history(limit);
  const calib = readActivityCalib();

  const planned = new Map<ActivityId, number>();
  const realized = new Map<ActivityId, number>();
  let done = 0;
  let terminal = 0;
  const sessions = entries.map((entry) => {
    const byKind: Record<string, { planned: number; realized: number; units: number; status: BlockStatus | null }> = {};
    for (const block of entry.blocks) {
      const acc = byKind[block.kind] ?? { planned: 0, realized: 0, units: 0, status: block.status };
      acc.planned += block.plannedMinutes;
      acc.realized += block.realizedMinutes ?? 0;
      acc.units += block.unitsDone ?? 0;
      acc.status = block.status;
      byKind[block.kind] = acc;
      planned.set(block.kind, (planned.get(block.kind) ?? 0) + block.plannedMinutes);
      realized.set(block.kind, (realized.get(block.kind) ?? 0) + (block.realizedMinutes ?? 0));

      if (block.status && block.status !== 'dropped' && block.status !== 'unreached') {
        terminal++;
        if (block.status === 'done') done++;
      }
    }
    return {
      id: entry.id,
      date: entry.date,
      askedMinutes: entry.askedMinutes,
      realizedMinutes: entry.realizedMinutes,
      dataTier: entry.dataTier,
      parentId: entry.parentId,
      escalated: entry.escalated,
      byKind,
    };
  });

  res.json({
    sessions,
    calibration: Object.values(calib)
      .filter((c): c is ActivityCalib => c != null)
      .map((c) => ({
        activity: c.activity,
        muPrior: round(c.muPrior, 3),
        muPosterior: round(c.mu, 3),
        n: c.muN,
        basis: c.muBasis,
        alphaPosterior: round(c.alpha, 3),
        alphaN: c.alphaN,
        nBlocks: c.nBlocks,
        p70BlockMinutes: c.p70BlockMinutes,
        mCapSource: c.p70BlockMinutes == null ? 'tau' : 'learned',
        plannedVsRealizedRatio: (planned.get(c.activity) ?? 0) > 0
          ? round((realized.get(c.activity) ?? 0) / (planned.get(c.activity) ?? 1), 3)
          : null,
      })),
    adherenceRate: terminal > 0 ? round(done / terminal, 3) : null,
    adherenceNote: 'blocks finished divided by blocks with an outcome; dropped maintenance blocks are excluded because dropping them is the plan degrading by design, and blocks the session never reached are excluded because you never saw them',
    learningProgress: learningProgress(),
  });
}));

router.get('/value', guard((_req, res) => {
  const params = DEFAULT_PARAMS;
  const nowTs = Date.now();
  const ctx = contextFor(nowTs, params);
  const candidates = buildCandidates(ctx, params);

  const activities = candidates
    .filter((c) => c.kind !== 'play')
    .map((cand: ActivityCandidate) => {
      const curve: Array<{ m: number; mv: number }> = [];
      for (let m = 5; m <= Math.max(5, Math.ceil(cand.M)); m += 5) {
        curve.push({ m, mv: round(MV(cand, m, ctx.leaks, params), 6) });
      }
      return {
        id: cand.id,
        kind: cand.kind,
        title: cand.title,
        leakShares: cand.leakShares,
        primaryLeak: cand.primaryLeak,
        rho: round(cand.rho, 4),
        specificity: cand.specificity,
        sigmaLog: round(cand.sigmaLog, 3),
        lcb: round(lcbFactor(cand.sigmaLog), 5),
        tau: round(cand.tau, 2),
        mu: round(cand.mu, 3),
        muBasis: cand.muBasis,
        alpha: round(cand.alpha, 3),
        M: round(cand.M, 1),
        mCapSource: cand.mCapSource,
        minBlock: cand.minBlock,
        targetP: cand.targetP,
        provenance: cand.provenance,
        mv0: round(mv0(cand, ctx.leaks, params), 6),
        mvCurve: curve,
      };
    });

  const lcbPlay = lcbFactor(ctx.play.sigmaLog);
  const mvByGame: Array<{ k: number; mv: number }> = [];
  for (let k = 1; k <= ctx.play.maxGames; k++) {
    mvByGame.push({ k, mv: round(playMV(k, ctx.play.survival, ctx.play.bPlay, lcbPlay, ctx.play.muGame, params), 6) });
  }

  const planParams = withRelativeLabFloor(params, candidates, ctx.leaks);

  res.json({
    dataTier: ctx.dataTier,
    dataTierNote: dataTierNote(ctx.dataTier),
    windowGames: ctx.windowGames,
    untaggedShare: round(ctx.untaggedShare, 4),
    srsNote: srsNote(ctx),

    planFloor: round(planParams.MV_FLOOR * (params.kappa / DEFAULT_PARAMS.kappa), 6),
    planFloorFraction: params.labRelativeFloor,
    leaks: ctx.leaks.map((l) => ({
      leak: l.leak,
      L: round(l.L, 5),
      se: round(l.se, 5),
      x: round(l.x, 4),
      state: l.phase,
      cumEffectiveMin: round(l.cumEffectiveMin, 1),
      measuredGames: l.measuredGames,
      sigmaLead: l.sigmaLead == null ? null : round(l.sigmaLead, 2),
      gamesUntilVerdict: l.gamesUntilVerdict,
      basis: ctx.dataTier === 'assumed' ? 'assumed' : ctx.dataTier === 'thin' ? 'inferred' : 'measured',
    })),
    activities,
    play: {
      bPlay: ctx.play.bPlay,
      sigmaLog: ctx.play.sigmaLog,
      lcb: round(lcbPlay, 5),
      muGame: ctx.play.muGame,
      maxGames: ctx.play.maxGames,
      survival: ctx.play.survival,
      mvByGame,
      basis: 'measured',
    },
    clock: {
      flagRate: round(ctx.clock.flagRate, 4),
      scoreGap: round(ctx.clock.scoreGap, 4),
      n: ctx.clock.n,
      retired: ctx.clock.retired,
      ceilingElo: round(clockCeilingElo(ctx.clock.flagRate, ctx.clock.scoreGap, params), 3),
      basis: 'measured',
    },
    srs: ctx.srs,
    mvFloor: params.MV_FLOOR,

    curriculum: curriculumStanding(candidates, ctx, params),
    params,
    assumptions: [...paramAssumptions(params), ...allocationAssumptions(params)],
    designMatrixRank: designMatrixRank(params),
    transferPosteriors: fitTransfer(nowTs, params),
    learningProgress: learningProgress(),
    arm: ctx.arm,
  });
}));

router.get('/sensitivity', guard((req, res) => {
  const params = DEFAULT_PARAMS;
  const minutes = clampMinutes(req.query.minutes ?? 60, params);
  if (minutes == null) {
    res.status(400).json({ error: 'minutes must be a number' });
    return;
  }
  const rawScale = Number(req.query.scale);
  const scale = Number.isFinite(rawScale) && rawScale > 0 ? Math.min(4, rawScale) : 1 / 3;
  const nowTs = Date.now();
  const ctx = contextFor(nowTs, params);

  const base = composePlan(minutes, { nowTs, params, ctx, withCounterfactual: false });
  const scaled = composePlan(minutes, { nowTs, params, ctx, rhoScale: scale, withCounterfactual: false });

  const kinds = new Set<ActivityId>([...base.blocks, ...scaled.blocks].map((b) => b.kind));
  const minutesBy = (blocks: readonly Block[], kind: ActivityId): number =>
    blocks.filter((b) => b.kind === kind).reduce((sum, b) => sum + b.minutes, 0);

  res.json({
    minutes,
    scale: round(scale, 4),
    label: counterfactualLabel(scale),
    blocks: scaled.blocks.map((b) => blockView(b)),
    deltaVsBase: [...kinds].map((kind) => ({
      kind,
      minutesBase: minutesBy(base.blocks, kind),
      minutesScaled: minutesBy(scaled.blocks, kind),
    })),
    note: TRANSFER_NOTE,
  });
}));

router.get('/:id', guard((req, res) => {
  const stored = getSession(String(req.params.id));
  if (!stored) {
    res.status(404).json({ error: 'no such session' });
    return;
  }
  const nowTs = Date.now();
  res.json({
    ...sessionRead(stored.session, stored.blocks, nowTs),
    debrief: readDebrief(stored.session.id),
  });
}));

router.post('/:id/block/:blockId/start', guard((req, res) => {
  const row = startBlock(String(req.params.id), String(req.params.blockId));
  if (!row) {
    res.status(404).json({ error: 'no such block in this session' });
    return;
  }
  res.json({ ok: true, startedTs: row.started_ts });
}));

router.post('/:id/block/:blockId/done', guard((req, res) => {
  const sessionId = String(req.params.id);
  const blockId = String(req.params.blockId);
  const status = req.body?.status as BlockStatus | undefined;
  if (status != null && !['done', 'partial', 'skipped'].includes(status)) {
    res.status(400).json({ error: 'status must be one of done|partial|skipped' });
    return;
  }
  const unitsRaw = Number(req.body?.units);
  const nowTs = Date.now();

  const reportedMinutes = Number(req.body?.actualMinutes);
  const ignored: string[] = [];
  if (Number.isFinite(reportedMinutes)) ignored.push('actualMinutes');
  if (typeof req.body?.note === 'string' && req.body.note.length > 0) ignored.push('note');
  const finished = finishBlock(sessionId, blockId, {
    status,
    unitsDone: Number.isFinite(unitsRaw) && unitsRaw > 0 ? Math.round(unitsRaw) : undefined,
    nowTs,
  });
  if (!finished) {
    res.status(404).json({ error: 'no such block in this session' });
    return;
  }
  invalidateSessionContext();

  const stored = getSession(sessionId)!;
  const frozen = frozenBlocks(stored.session);
  const next = stored.blocks.find((b) => b.pos > finished.block.pos && b.status == null) ?? null;
  const elapsedMin = Math.max(0, (nowTs - stored.session.started_ts) / 60_000);
  res.json({
    ok: true,
    block: storedBlockView(finished.block, frozen.get(finished.block.pos), nowTs),
    status: finished.status,

    difficultyTargetingError: finished.difficultyTargetingError,
    gatesPassed: finished.gatesPassed,
    next: next ? storedBlockView(next, frozen.get(next.pos), nowTs) : null,
    sessionRemainingMin: round(Math.max(0, stored.session.asked_minutes - elapsedMin), 1),
    minutesBasis: 'measured',
    ignored,
  });
}));

router.post('/:id/replan', guard((req, res) => {
  const params = DEFAULT_PARAMS;
  const parentId = String(req.params.id);
  const minutes = clampMinutes(req.body?.remainingMinutes, params);
  if (minutes == null) {
    res.status(400).json({ error: 'remainingMinutes must be a number' });
    return;
  }
  if (!getSession(parentId)) {
    res.status(404).json({ error: 'no such session' });
    return;
  }
  const nowTs = Date.now();

  invalidateSessionContext();
  const ctx = contextFor(nowTs, params);
  const plan = composePlan(minutes, { nowTs, params, ctx });
  const child = replan(parentId, plan, params, nowTs);
  if (!child) {
    res.status(404).json({ error: 'no such session' });
    return;
  }
  if (child.created) recordSessionAsk(plan, child.session.date);
  invalidateSessionContext();

  const frozen = frozenBlocks(child.session);
  res.status(201).json({
    ...planView(plan, child.blocks.map((row) => blockView(frozen.get(row.pos) ?? plan.blocks[row.pos], row.id)), params),
    id: child.session.id,
    date: child.session.date,
    arm: child.session.arm,
    startedTs: child.session.started_ts,
    parentId,
    curriculum: curriculumStanding(buildCandidates(ctx, params), ctx, params, plan),
  });
}));

router.post('/:id/finish', guard((req, res) => {
  const params = DEFAULT_PARAMS;
  const sessionId = String(req.params.id);
  const nowTs = Date.now();
  if (!getSession(sessionId)) {
    res.status(404).json({ error: 'no such session' });
    return;
  }

  const before = readActivityCalib();
  const summary = finishSession(sessionId, nowTs);
  if (!summary) {
    res.status(404).json({ error: 'no such session' });
    return;
  }
  invalidateSessionContext();

  const after = readActivityCalib();
  const calibrationUpdates = summary.learning.activities.flatMap((a) => {
    const prior = before[a.activity];
    const basis = after[a.activity]?.muBasis ?? 'assumed';
    const updates: Array<Record<string, unknown>> = [];
    if (!prior || Math.abs(prior.mu - a.mu) > 1e-6) {
      updates.push({
        param: `mu_${a.activity}`, before: prior ? round(prior.mu, 3) : null, after: round(a.mu, 3),
        n: a.muN, basis, unit: 'minutes per item',
      });
    }
    if (!prior || Math.abs(prior.alpha - a.alpha) > 1e-6) {
      updates.push({
        param: `alpha_${a.activity}`, before: prior ? round(prior.alpha, 3) : null, after: round(a.alpha, 3),
        n: a.nBlocks, basis: a.nBlocks >= 8 ? 'inferred' : 'assumed', unit: 'probability a block is finished',
      });
    }
    if (a.p70BlockMinutes != null && prior?.p70BlockMinutes !== a.p70BlockMinutes) {
      updates.push({
        param: `M_${a.activity}`, before: prior?.p70BlockMinutes ?? null, after: round(a.p70BlockMinutes, 1),
        n: a.nBlocks, basis: 'measured', unit: 'minutes, the 70th percentile of blocks you finished',
      });
    }
    return updates;
  });

  const inventory = computeLeakInventory(nowTs, params);
  const analysed = analysedGameCount();
  maybeWriteTransferCheckpoint(
    inventory.leaks.map((m) => ({ leak: m.leak, wpPerGame: m.L, games: m.measuredGames })),
    nowTs,
    params,
  );
  const diagnoses: LeakDiagnosis[] = inventory.leaks.map((m) => ({
    leak: m.leak, L: m.L, se: m.se, analysedGames: analysed, windowGames: inventory.windowGames,
  }));
  const state = leakStateMachine(diagnoses, { nowTs, sessionId, params });

  const ctx = contextFor(nowTs, params);
  const nextVerdictInGames = ctx.leaks.length
    ? Math.min(...ctx.leaks.map((l) => l.gamesUntilVerdict))
    : params.graduationGames;
  const lead = ctx.leaks.find((l) => l.sigmaLead != null && l.phase === 'binding') ?? null;

  res.json({
    id: sessionId,
    realizedMinutes: round(summary.realizedMinutes, 1),
    askedMinutes: summary.session.asked_minutes,
    blocks: summary.blocks.map((b) => ({
      id: b.id,
      kind: b.kind,
      leak: b.leak,
      planned: b.planned_minutes,
      realized: round(b.realized_minutes ?? 0, 1),
      plannedUnits: b.planned_units,
      units: b.units_done,
      status: b.status,
    })),
    oneRule: summary.oneRule,
    debriefPrompt: `${summary.oneRule.text} How did that go?`,
    calibrationUpdates,
    leakStateChanges: state.transitions.map((t) => ({
      leak: t.leak, from: t.from, to: t.to, reason: t.message, gamesApart: t.gamesApart,
    })),
    escalations: [...summary.learning.escalations, ...state.escalations],
    recencyUpdates: summary.learning.leaks.map((u) => ({
      leak: u.leak,
      effectiveMinutes: round(u.effectiveMinutes, 2),
      xBefore: round(u.xBefore, 4),
      xAfter: round(u.xAfter, 4),
      note: 'recency saturation, a scheduling device. It is never a claim that the leak shrank.',
    })),
    nextVerdictInGames,
    sigmaLead: lead && lead.sigmaLead != null
      ? { leak: lead.leak, sigma: round(lead.sigmaLead, 2), note: 'likely, not proven' }
      : null,
    learningNote: summary.learning.note,
  });
}));

router.post('/:id/debrief', guard((req, res) => {
  const answer = req.body?.answer as 'held' | 'slipped' | 'forgot' | undefined;
  if (!answer || !['held', 'slipped', 'forgot'].includes(answer)) {
    res.status(400).json({ error: 'answer must be one of held|slipped|forgot' });
    return;
  }
  const note = typeof req.body?.note === 'string' ? req.body.note.slice(0, 500) : null;
  const row = writeDebrief(String(req.params.id), answer, note);
  if (!row) {
    res.status(404).json({ error: 'no such session' });
    return;
  }
  res.json({ ok: true, storedAs: 'commentary', calibrates: false });
}));

let debriefStmt: Statement | null = null;

function readDebrief(sessionId: string): DebriefRow | null {
  try {
    debriefStmt ??= db.prepare('SELECT * FROM session_debrief WHERE session_id = ?');
    return (debriefStmt.get(sessionId) as DebriefRow | undefined) ?? null;
  } catch {
    return null;
  }
}

let analysedStmt: Statement | null = null;

function analysedGameCount(): number {
  try {
    analysedStmt ??= db.prepare(
      `SELECT COUNT(*) c FROM rated_games WHERE analyzed = 1 AND time_class IN ('rapid','blitz')`,
    );
    return Number((analysedStmt.get() as { c: number }).c);
  } catch {
    return 0;
  }
}

export default router;
