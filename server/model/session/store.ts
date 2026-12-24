import { createHash, randomUUID } from 'crypto';
import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../../db/index';
import { localDate } from '../plandebt';
import { DEFAULT_PARAMS } from './value';
import { applySessionLearning, MU_MAX_OVERRUN_FACTOR, type LearningSummary } from './learn';
import type {
  ActivityId, Block, BlockRow, BlockStatus, DataTier, DebriefRow, Leak, OneRule, Params, PlanResult,
  SessionRow,
} from './types';
import { LEAKS } from './types';

const prepared = new Map<string, Statement>();

function q(sql: string): Statement {
  let s = prepared.get(sql);
  if (!s) { s = db.prepare(sql); prepared.set(sql, s); }
  return s;
}

function safe<T>(fn: () => T, fallback: T): T {
  try { return fn(); } catch { return fallback; }
}

const SESSION_ACTIVE_KEY = 'session_active';

const IDEMPOTENCY_WINDOW_MS = 120_000;

const FAST_ATTEMPT_MS = 3_000;

const DIFFICULTY_ERROR_P = 0.95;

const DIFFICULTY_MIN_GRADED = 5;

const PLAY_RECONCILE_GRACE_MS = 30 * 60_000;

const DONE_FRACTION = 0.5;

export const STALE_SESSION_MS = 12 * 60 * 60 * 1000;

const MAX_EXPIRE_PER_READ = 25;

const EXPIRED_NOTE = 'expired: no activity for 12 hours';

export const ONE_RULE_BY_LEAK: Readonly<Record<Leak, string>> = Object.freeze({
  CONVERT: 'You are winning: before each move, name his best try and pick the move that kills it.',
  DEFENSE: 'Before every move, name every piece he can hit after it.',
  DEFENSE_EG: 'In the endgame, check what his rook and king hit before you touch a pawn.',
  ENDGAME_ROOK: 'In a rook endgame, put your rook behind passed pawns, yours or his, whenever you can.',
  ATTACK: 'Before you attack, count the defenders of the square you are hitting.',
  OPENING: 'The move you leave book, say your plan in one sentence before you play it.',
  POSITIONAL: 'Before each move, name your worst piece and ask whether this move improves it.',
});

export function oneRuleFor(leak: Leak | null): OneRule {
  const l = leak ?? 'DEFENSE';
  return { leak: l, text: ONE_RULE_BY_LEAK[l] };
}

function keyOrder(a: string, b: string): number {
  const ia = LEAKS.indexOf(a as Leak);
  const ib = LEAKS.indexOf(b as Leak);
  if (ia >= 0 && ib >= 0) return ia - ib;
  if (ia >= 0) return -1;
  if (ib >= 0) return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const obj = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of Object.keys(obj).sort(keyOrder)) {
    if (obj[k] === undefined) continue;
    parts.push(`${JSON.stringify(k)}:${canonicalJson(obj[k])}`);
  }
  return `{${parts.join(',')}}`;
}

export function planHash(blocks: readonly Block[], params: Params): string {
  return createHash('sha1').update(canonicalJson({ blocks, params })).digest('hex');
}

export interface StoredSession {
  session: SessionRow;
  blocks: BlockRow[];
}

export interface CreatedSession extends StoredSession {

  created: boolean;
}

export interface CreateSessionOptions {
  nowTs?: number;

  parentId?: string | null;
  note?: string | null;
}

function rowsFor(sessionId: string): BlockRow[] {
  return q('SELECT * FROM session_blocks WHERE session_id = ? ORDER BY pos').all(sessionId) as BlockRow[];
}

function sessionRow(id: string): SessionRow | null {
  return (q('SELECT * FROM sessions WHERE id = ?').get(id) as SessionRow | undefined) ?? null;
}

function blockRowId(sessionId: string, block: Block, taken: Set<string>): string {
  const base = `${sessionId}:${block.id}`;
  const id = taken.has(base) ? `${base}:${block.pos}` : base;
  taken.add(id);
  return id;
}

export function createSession(
  plan: PlanResult,
  params: Params = DEFAULT_PARAMS,
  opts: CreateSessionOptions = {},
): CreatedSession {
  const nowTs = opts.nowTs ?? Date.now();
  const date = plan.date ?? localDate(new Date(nowTs));
  const parentId = opts.parentId ?? null;
  const hash = plan.planHash || planHash(plan.blocks, params);

  const existing = q(
    `SELECT * FROM sessions
      WHERE date = ? AND asked_minutes = ? AND plan_hash = ? AND parent_id IS ? AND started_ts >= ?
      ORDER BY started_ts DESC LIMIT 1`,
  ).get(date, plan.minutes, hash, parentId, nowTs - IDEMPOTENCY_WINDOW_MS) as SessionRow | undefined;
  if (existing) return { session: existing, blocks: rowsFor(existing.id), created: false };

  const id = `sess_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  const oneRule = plan.oneRule ?? oneRuleFor(plan.blocks.find((b) => b.leak)?.leak ?? null);
  const taken = new Set<string>();

  const insertSession = q(
    `INSERT INTO sessions (
       id, date, arm, started_ts, finished_ts, asked_minutes, plan_json, params_json, plan_hash,
       parent_id, realized_minutes, credited_elo, one_rule, data_tier, window_games,
       quantisation_loss, shared_headroom_correction, unallocated_minutes, escalated, note)
     VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, 0, ?)`,
  );
  const insertBlock = q(
    `INSERT INTO session_blocks (
       id, session_id, pos, kind, leak, target_json, deep_link, reason, provenance,
       planned_minutes, planned_units, target_p, expected_elo, explore, droppable,
       started_ts, ended_ts, realized_minutes, units_done, status, outcome_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL)`,
  );

  db.transaction(() => {
    insertSession.run(
      id, date, plan.arm, nowTs, plan.minutes,

      JSON.stringify(plan.blocks), JSON.stringify(params), hash, parentId,
      oneRule.text, plan.dataTier, plan.windowGames,

      plan.quantisationLoss, plan.sharedHeadroomCorrection, plan.unallocatedWholeMinutes,
      opts.note ?? null,
    );
    for (const b of plan.blocks) {
      insertBlock.run(
        blockRowId(id, b, taken), id, b.pos, b.kind, b.leak ?? null,
        JSON.stringify(b.target ?? {}), b.deepLink, b.reason, b.provenance,
        b.minutes, b.units?.n ?? null, b.targetP ?? null, b.expectedElo,
        b.explore ? 1 : 0, b.droppable ? 1 : 0,
      );
    }
  })();

  setMeta(SESSION_ACTIVE_KEY, id);
  return { session: sessionRow(id)!, blocks: rowsFor(id), created: true };
}

export function getSession(id: string): StoredSession | null {
  return safe(() => {
    const session = sessionRow(id);
    return session ? { session, blocks: rowsFor(id) } : null;
  }, null);
}

export function lastActivityTs(
  session: Pick<SessionRow, 'started_ts'>,
  blocks: ReadonlyArray<Pick<BlockRow, 'started_ts' | 'ended_ts'>>,
): number {
  let last = session.started_ts;
  for (const b of blocks) {
    if (b.started_ts != null && b.started_ts > last) last = b.started_ts;
    if (b.ended_ts != null && b.ended_ts > last) last = b.ended_ts;
  }
  return last;
}

export function isStale(
  session: Pick<SessionRow, 'started_ts' | 'finished_ts'>,
  lastActivity: number | null,
  now: number,
): boolean {
  if (session.finished_ts != null) return false;
  const last = Math.max(session.started_ts, lastActivity ?? 0);
  return now - last >= STALE_SESSION_MS;
}

function openSessionRow(): SessionRow | null {
  const pinned = getMeta(SESSION_ACTIVE_KEY);
  if (pinned) {
    const row = sessionRow(pinned);
    if (row && row.finished_ts == null) return row;
  }
  return (q('SELECT * FROM sessions WHERE finished_ts IS NULL ORDER BY started_ts DESC LIMIT 1')
    .get() as SessionRow | undefined) ?? null;
}

export function activeSession(nowTs = Date.now()): StoredSession | null {
  return safe(() => {
    for (let closed = 0; closed <= MAX_EXPIRE_PER_READ; closed++) {
      const row = openSessionRow();
      if (!row) return null;
      const blocks = rowsFor(row.id);
      if (!isStale(row, lastActivityTs(row, blocks), nowTs)) return { session: row, blocks };
      if (closed === MAX_EXPIRE_PER_READ) return null;
      finishSession(row.id, nowTs, { expired: true });

      if (sessionRow(row.id)?.finished_ts == null) return null;
    }
    return null;
  }, null);
}

export interface ActiveBlock {
  sessionId: string;
  blockId: string;
  kind: ActivityId;
  leak: Leak | null;
  themes: string[];
  targetP: number | null;
}

export function activeBlock(nowTs = Date.now()): ActiveBlock | null {
  return safe(() => {
    const s = activeSession();
    if (!s) return null;
    const open = s.blocks.find((b) => b.started_ts != null && b.ended_ts == null);
    const row = open ?? blockByWallClock(s, nowTs);
    if (!row) return null;
    let themes: string[] = [];
    try {
      const t = JSON.parse(row.target_json || '{}') as { themes?: string[] };
      if (Array.isArray(t.themes)) themes = t.themes.map(String);
    } catch {  }
    return {
      sessionId: s.session.id,
      blockId: row.id,
      kind: row.kind,
      leak: row.leak,
      themes,
      targetP: row.target_p,
    };
  }, null);
}

function blockByWallClock(s: StoredSession, nowTs: number): BlockRow | null {
  let cursor = s.session.started_ts;
  for (const b of s.blocks) {
    const end = cursor + (b.planned_minutes + DEFAULT_PARAMS.C_SWITCH) * 60_000;
    if (nowTs < end) return b.ended_ts == null && b.status == null ? b : null;
    cursor = end;
  }
  return null;
}

export function startBlock(sessionId: string, blockId: string, nowTs = Date.now()): BlockRow | null {
  const row = q('SELECT * FROM session_blocks WHERE id = ? AND session_id = ?')
    .get(blockId, sessionId) as BlockRow | undefined;
  if (!row) return null;
  if (row.started_ts == null) {
    q('UPDATE session_blocks SET started_ts = ?, status = NULL WHERE id = ?').run(nowTs, blockId);
  }
  return q('SELECT * FROM session_blocks WHERE id = ?').get(blockId) as BlockRow;
}

export interface BlockRealization {

  minutes: number;

  units: number;

  graded: number;
  solves: number;

  fastDiscarded: number;

  pSolve: number | null;

  source: 'block-id' | 'window' | 'reported' | 'none';

  pendingSync: boolean;
}

const EMPTY_REALIZATION: Omit<BlockRealization, 'minutes'> = {
  units: 0, graded: 0, solves: 0, fastDiscarded: 0, pSolve: null, source: 'none', pendingSync: false,
};

interface Counted { units: number; graded: number; solves: number; fastDiscarded: number }

const TIMED_GATE = `(COALESCE(time_ms, 0) = 0 OR time_ms >= ${FAST_ATTEMPT_MS})`;

interface GateCount { n: number; counted: number; solves: number }

function countedFrom(row: GateCount | undefined): Counted {
  const n = Number(row?.n ?? 0);
  const counted = Number(row?.counted ?? 0);
  const solves = Number(row?.solves ?? 0);
  return { units: counted, graded: counted, solves, fastDiscarded: Math.max(0, n - counted) };
}

export function realizedForBlock(block: BlockRow, nowTs = Date.now()): BlockRealization {
  const from = block.started_ts;
  if (from == null) return { minutes: 0, ...EMPTY_REALIZATION };
  const to = block.ended_ts ?? nowTs;
  const minutes = Math.max(0, (to - from) / 60_000);
  const counts = safe<UnitCount | null>(() => countUnits(block, from, to, nowTs), null);
  if (!counts) return { minutes, ...EMPTY_REALIZATION };
  const { counted, source, pendingSync } = counts;
  return {
    minutes,
    units: counted.units,
    graded: counted.graded,
    solves: counted.solves,
    fastDiscarded: counted.fastDiscarded,
    pSolve: counted.graded >= DIFFICULTY_MIN_GRADED ? counted.solves / counted.graded : null,
    source,
    pendingSync,
  };
}

interface UnitCount { counted: Counted; source: BlockRealization['source']; pendingSync: boolean }

function countUnits(block: BlockRow, from: number, to: number, nowTs: number): UnitCount {
  const none: Counted = { units: 0, graded: 0, solves: 0, fastDiscarded: 0 };
  switch (block.kind) {

    case 'tactics':
    case 'warmup': {
      const byId = countedFrom(q(
        `SELECT COUNT(*) n,
                COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN 1 ELSE 0 END), 0) counted,
                COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN success ELSE 0 END), 0) solves
           FROM attempts WHERE track = 'standard' AND block_id = ?`,
      ).get(block.id) as GateCount);
      if (byId.units + byId.fastDiscarded > 0) return { counted: byId, source: 'block-id', pendingSync: false };
      return {
        counted: countedFrom(q(
          `SELECT COUNT(*) n,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN 1 ELSE 0 END), 0) counted,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN success ELSE 0 END), 0) solves
             FROM attempts WHERE track = 'standard' AND ts BETWEEN ? AND ?`,
        ).get(from, to) as GateCount),
        source: 'window',
        pendingSync: false,
      };
    }
    case 'safecheck':
      return {
        counted: countedFrom(q(
          `SELECT COUNT(*) n,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN 1 ELSE 0 END), 0) counted,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN correct ELSE 0 END), 0) solves
             FROM (SELECT ts, time_ms, correct FROM safecheck_attempts UNION ALL SELECT ts, time_ms, ok FROM mode_answers WHERE mode = 'two') WHERE ts BETWEEN ? AND ?`,
        ).get(from, to) as GateCount),
        source: 'window',
        pendingSync: false,
      };
    case 'deepcalc':
      return {
        counted: countedFrom(q(
          `SELECT COUNT(*) n,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN 1 ELSE 0 END), 0) counted,
                  COALESCE(SUM(CASE WHEN ${TIMED_GATE} THEN line_correct ELSE 0 END), 0) solves
             FROM (SELECT ts, time_ms, line_correct FROM deepcalc_attempts UNION ALL SELECT ts, time_ms, success FROM attempts WHERE track = 'calc') WHERE ts BETWEEN ? AND ?`,
        ).get(from, to) as GateCount),
        source: 'window',
        pendingSync: false,
      };

    case 'srs':
    case 'recall': {
      const n = Number((q(
        'SELECT COUNT(*) n FROM srs_cards WHERE last_review BETWEEN ? AND ?',
      ).get(from, to) as { n: number }).n);
      return { counted: { units: n, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync: false };
    }

    case 'convert':
    case 'rookeg': {
      const n = Number((q(
        `SELECT COUNT(*) n FROM tb_attempts WHERE result IS NOT NULL AND ts BETWEEN ? AND ?`,
      ).get(from, to) as { n: number }).n);
      return { counted: { units: n, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync: false };
    }
    case 'coach': {
      const n = Number((q(
        `SELECT COUNT(*) n FROM coach_games WHERE result != 'abandoned' AND ts BETWEEN ? AND ?`,
      ).get(from, to) as { n: number }).n);
      return { counted: { units: n, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync: false };
    }

    case 'review': {
      const gameId = safe(() => (JSON.parse(block.target_json || '{}') as { gameId?: string }).gameId, undefined);
      if (!gameId) return { counted: none, source: 'none', pendingSync: false };
      const drilled = Number((q(
        `SELECT COUNT(*) n FROM counted_mistakes m
           JOIN srs_cards s ON s.kind = 'mistake' AND s.ref = m.game_id || ':' || m.ply
          WHERE m.game_id = ? AND s.last_review BETWEEN ? AND ? -- all kinds: one game`,
      ).get(gameId, from, to) as { n: number }).n);
      const flagged = safe(() => {
        const v = JSON.parse(getMeta('reviewed_games') || '[]') as unknown[];
        return Array.isArray(v) && v.map(String).includes(String(gameId));
      }, false);
      const done = drilled > 0 || flagged ? 1 : 0;
      return { counted: { units: done, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync: false };
    }

    case 'study': {
      const exams = Number((q(
        'SELECT COUNT(*) n FROM course_exam_runs WHERE finished_ts BETWEEN ? AND ?',
      ).get(from, to) as { n: number }).n);
      const lessons = safe(() => {
        const rows = JSON.parse(getMeta('course_study_log') ?? '[]') as Array<{ ts: number }>;
        return rows.filter((r) => Number(r.ts) >= from && Number(r.ts) <= to).length;
      }, 0);
      return { counted: { units: exams + lessons, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync: false };
    }

    case 'play': {
      const n = Number((q(
        `SELECT COUNT(*) n FROM rated_games
          WHERE time_class IN ('rapid','blitz')
            AND end_time BETWEEN ? AND ?`,
      ).get(Math.floor(from / 1000), Math.ceil((to + PLAY_RECONCILE_GRACE_MS) / 1000)) as { n: number }).n);

      const pendingSync = n === 0 && nowTs - to < PLAY_RECONCILE_GRACE_MS;
      return { counted: { units: n, graded: 0, solves: 0, fastDiscarded: 0 }, source: 'window', pendingSync };
    }

    case 'repertoire':
    default:
      return { counted: none, source: 'none', pendingSync: false };
  }
}

export interface FinishBlockInput {

  status?: BlockStatus;

  unitsDone?: number;
  nowTs?: number;
}

export interface FinishedBlock {
  block: BlockRow;
  realized: BlockRealization;
  status: BlockStatus;

  gatesPassed: boolean;

  difficultyTargetingError: boolean;
}

export function finishBlock(
  sessionId: string,
  blockId: string,
  input: FinishBlockInput = {},
): FinishedBlock | null {
  const nowTs = input.nowTs ?? Date.now();
  const row = q('SELECT * FROM session_blocks WHERE id = ? AND session_id = ?')
    .get(blockId, sessionId) as BlockRow | undefined;
  if (!row) return null;

  const startedTs = row.started_ts ?? nowTs;
  const endedTs = nowTs;
  const measured: BlockRow = { ...row, started_ts: startedTs, ended_ts: endedTs };
  const realized = realizedForBlock(measured, nowTs);

  let units = realized.units;
  let source = realized.source;
  if (units === 0 && input.unitsDone != null && input.unitsDone > 0 && source === 'none') {
    units = input.unitsDone;
    source = 'reported';
  }

  const difficultyTargetingError = realized.pSolve != null && realized.pSolve > DIFFICULTY_ERROR_P;
  const explicit = input.status;

  const gatesPassed = explicit !== 'skipped'
    && !difficultyTargetingError
    && !(realized.graded === 0 && realized.fastDiscarded > 0);

  const plannedUnits = row.planned_units ?? 0;
  const minutesOk = realized.minutes >= DONE_FRACTION * row.planned_minutes;
  const unitsOk = plannedUnits <= 0 || units >= DONE_FRACTION * plannedUnits;

  let status: BlockStatus;
  if (explicit === 'skipped' || explicit === 'dropped') {
    status = explicit;
  } else if (row.kind === 'play' && realized.pendingSync) {

    status = 'partial';
  } else if (explicit === 'partial') {
    status = 'partial';
  } else if (minutesOk && unitsOk && gatesPassed) {
    status = 'done';
  } else if (realized.minutes > 0 || units > 0) {
    status = 'partial';
  } else {
    status = 'abandoned';
  }

  const outcome = {
    units,
    graded: realized.graded,
    solves: realized.solves,
    pSolve: realized.pSolve,
    fastDiscarded: realized.fastDiscarded,
    source,

    gatesPassed: gatesPassed ? 1 : 0,
    difficultyTargetingError: difficultyTargetingError ? 1 : 0,
    pendingSync: realized.pendingSync ? 1 : 0,
  };

  q(`UPDATE session_blocks
        SET started_ts = ?, ended_ts = ?, realized_minutes = ?, units_done = ?, status = ?, outcome_json = ?
      WHERE id = ?`,
  ).run(startedTs, endedTs, realized.minutes, units, status, JSON.stringify(outcome), blockId);

  return {
    block: q('SELECT * FROM session_blocks WHERE id = ?').get(blockId) as BlockRow,
    realized: { ...realized, units, source },
    status,
    gatesPassed,
    difficultyTargetingError,
  };
}

export function reconcilePlay(sessionId: string, nowTs = Date.now()): { blocks: number; games: number } {
  return safe(() => {
    const blocks = (q(
      `SELECT * FROM session_blocks WHERE session_id = ? AND kind = 'play' AND started_ts IS NOT NULL`,
    ).all(sessionId) as BlockRow[]);
    let games = 0;
    let touched = 0;
    for (const b of blocks) {
      const realized = realizedForBlock({ ...b, ended_ts: b.ended_ts ?? nowTs }, nowTs);
      games += realized.units;
      const plannedUnits = b.planned_units ?? 0;
      const enough = plannedUnits <= 0 || realized.units >= DONE_FRACTION * plannedUnits;
      const status: BlockStatus = realized.units === 0
        ? (realized.pendingSync ? 'partial' : 'abandoned')
        : enough ? 'done' : 'partial';
      const outcome = safe(() => JSON.parse(b.outcome_json || '{}') as Record<string, unknown>, {});
      q(`UPDATE session_blocks SET units_done = ?, status = ?, outcome_json = ? WHERE id = ?`).run(
        realized.units, status,
        JSON.stringify({ ...outcome, units: realized.units, source: 'window', gatesPassed: 1, pendingSync: realized.pendingSync ? 1 : 0 }),
        b.id,
      );
      touched++;
    }
    return { blocks: touched, games };
  }, { blocks: 0, games: 0 });
}

export interface SessionSummary {
  session: SessionRow;
  blocks: BlockRow[];
  realizedMinutes: number;

  creditedElo: number;
  oneRule: OneRule;
  learning: LearningSummary;
}

export interface FinishSessionOptions {

  expired?: boolean;
}

function expireOpenBlock(row: BlockRow, nowTs: number): void {
  const startedTs = row.started_ts as number;
  const windowMs = Math.max(1, row.planned_minutes) * MU_MAX_OVERRUN_FACTOR * 60_000;
  const endedTs = Math.max(startedTs, Math.min(nowTs, startedTs + windowMs));
  const realized = realizedForBlock({ ...row, ended_ts: endedTs }, nowTs);
  const difficultyTargetingError = realized.pSolve != null && realized.pSolve > DIFFICULTY_ERROR_P;
  const gatesPassed = !difficultyTargetingError && !(realized.graded === 0 && realized.fastDiscarded > 0);
  const status: BlockStatus = realized.units > 0 ? 'partial' : 'abandoned';
  const outcome = {
    units: realized.units,
    graded: realized.graded,
    solves: realized.solves,
    pSolve: realized.pSolve,
    fastDiscarded: realized.fastDiscarded,
    source: realized.source,
    gatesPassed: gatesPassed ? 1 : 0,
    difficultyTargetingError: difficultyTargetingError ? 1 : 0,
    pendingSync: realized.pendingSync ? 1 : 0,

    expired: 1,
  };
  q(`UPDATE session_blocks
        SET ended_ts = ?, realized_minutes = 0, units_done = ?, status = ?, outcome_json = ?
      WHERE id = ?`,
  ).run(endedTs, realized.units, status, JSON.stringify(outcome), row.id);
}

export function finishSession(
  sessionId: string,
  nowTs = Date.now(),
  opts: FinishSessionOptions = {},
): SessionSummary | null {
  const stored = getSession(sessionId);
  if (!stored) return null;
  const alreadyFinished = stored.session.finished_ts != null;
  const expired = opts.expired === true;

  if (!alreadyFinished) {
    for (const b of stored.blocks) {
      if (b.started_ts != null && b.ended_ts == null) {
        if (expired) expireOpenBlock(b, nowTs);
        else finishBlock(sessionId, b.id, { nowTs });
      } else if (b.started_ts == null && b.status == null) {

        q('UPDATE session_blocks SET status = ? WHERE id = ?')
          .run(b.droppable && !expired ? 'dropped' : 'unreached', b.id);
      }
    }
    reconcilePlay(sessionId, nowTs);
  }

  const blocks = rowsFor(sessionId);
  const realizedMinutes = blocks.reduce((sum, b) => sum + (b.realized_minutes ?? 0), 0);

  const creditedElo = blocks.reduce((sum, b) => {
    if (b.status !== 'done' && b.status !== 'partial') return sum;
    const frac = b.planned_minutes > 0
      ? Math.min(1, (b.realized_minutes ?? 0) / b.planned_minutes)
      : 0;
    return sum + b.expected_elo * frac;
  }, 0);

  const learning = alreadyFinished
    ? { activities: [], leaks: [], escalations: [], muSamplesDropped: 0, note: 'session already finished; learning ran once' }
    : applySessionLearning(sessionId, nowTs);

  if (!alreadyFinished) {
    q('UPDATE sessions SET finished_ts = ?, realized_minutes = ?, credited_elo = ? WHERE id = ?')
      .run(nowTs, realizedMinutes, creditedElo, sessionId);

    if (expired) {
      q(`UPDATE sessions SET note = CASE WHEN note IS NULL OR note = '' THEN ? ELSE note || '; ' || ? END WHERE id = ?`)
        .run(EXPIRED_NOTE, EXPIRED_NOTE, sessionId);
    }
    if (getMeta(SESSION_ACTIVE_KEY) === sessionId) setMeta(SESSION_ACTIVE_KEY, '');
  }

  const session = sessionRow(sessionId)!;
  return {
    session,
    blocks,
    realizedMinutes,
    creditedElo,
    oneRule: oneRuleFor(blocks.find((b) => b.leak)?.leak ?? null),
    learning,
  };
}

export function replan(
  parentId: string,
  plan: PlanResult,
  params: Params = DEFAULT_PARAMS,
  nowTs = Date.now(),
): CreatedSession | null {
  const parent = getSession(parentId);
  if (!parent) return null;
  finishSession(parentId, nowTs);
  return createSession(plan, params, { nowTs, parentId, note: `replan of ${parentId}` });
}

export function writeDebrief(
  sessionId: string,
  answer: 'held' | 'slipped' | 'forgot',
  note: string | null = null,
  nowTs = Date.now(),
): DebriefRow | null {
  const session = sessionRow(sessionId);
  if (!session) return null;
  const oneRule = session.one_rule ?? oneRuleFor(null).text;
  q(`INSERT INTO session_debrief (session_id, one_rule, answer, note, ts)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(session_id) DO UPDATE SET one_rule = excluded.one_rule, answer = excluded.answer,
       note = excluded.note, ts = excluded.ts`).run(sessionId, oneRule, answer, note, nowTs);
  return { session_id: sessionId, one_rule: oneRule, answer, note, ts: nowTs };
}

export interface HistoryBlock {
  id: string;
  kind: ActivityId;
  leak: Leak | null;
  plannedMinutes: number;
  realizedMinutes: number | null;
  plannedUnits: number | null;
  unitsDone: number | null;
  status: BlockStatus | null;
}

export interface HistoryEntry {
  id: string;
  date: string;
  startedTs: number;
  finishedTs: number | null;
  askedMinutes: number;
  realizedMinutes: number | null;
  dataTier: DataTier;
  parentId: string | null;
  escalated: boolean;
  blocks: HistoryBlock[];
}

export function history(limit = 20): HistoryEntry[] {
  return safe(() => {
    const sessions = q('SELECT * FROM sessions ORDER BY started_ts DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, Math.floor(limit)))) as SessionRow[];
    return sessions.map((s) => ({
      id: s.id,
      date: s.date,
      startedTs: s.started_ts,
      finishedTs: s.finished_ts,
      askedMinutes: s.asked_minutes,
      realizedMinutes: s.realized_minutes,
      dataTier: s.data_tier,
      parentId: s.parent_id,
      escalated: s.escalated === 1,
      blocks: rowsFor(s.id).map((b) => ({
        id: b.id,
        kind: b.kind,
        leak: b.leak,
        plannedMinutes: b.planned_minutes,
        realizedMinutes: b.realized_minutes,
        plannedUnits: b.planned_units,
        unitsDone: b.units_done,
        status: b.status,
      })),
    }));
  }, []);
}
