import type { Statement } from 'better-sqlite3';
import { db, getMeta, setMeta } from '../../db/index';
import {
  ACTIVITY_PRIORS, DEFAULT_PARAMS, LEAK_INVENTORY_SNAPSHOT, effectiveMinutes,
  lognormalInterval, recencySaturationAfter, rhoFor,
} from './value';
import type {
  ActivityCalib, ActivityId, Block, BlockRow, BlockStatus, Leak, LeakPhase, Params, Provenance,
  TransferPosterior,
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

export const MU_PRIOR_WEIGHT = 5;

export const ALPHA_PRIOR_WEIGHT = 5;

const MU_MEASURED_MIN_N = 20;

export const MU_MAX_OVERRUN_FACTOR = 3;

export const MU_MAX_PRIOR_FACTOR = 4;

export const LEARNED_M_MIN_BLOCKS = 8;

const M_QUANTILE = 0.70;

const TRANSFER_PRIOR_WEIGHT = 2;

const RHO_CLAMP_FACTOR = 4;

const PLATEAU_MOVE_FRACTION = 0.02;

const X_UPDATED_KEY = 'leak_x_updated_v1';
const GRADUATION_KEY = 'leak_graduation_v1';
const MOVE_BASELINE_KEY = 'leak_move_baseline_v1';
const MODALITY_KEY = 'leak_modality_v1';

function readMap<T>(key: string): Record<string, T> {
  return safe(() => {
    const v = JSON.parse(getMeta(key) ?? '{}') as Record<string, T>;
    return v && typeof v === 'object' ? v : {};
  }, {});
}
function writeMap<T>(key: string, value: Record<string, T>): void {
  setMeta(key, JSON.stringify(value));
}

interface CalibRow {
  activity: string;
  mu_minutes: number;
  mu_prior: number;
  mu_n: number;
  complete_alpha: number;
  complete_beta: number;
  alpha_prior_w: number;
  p70_block_minutes: number | null;
  n_blocks: number;
  updated: number | null;
}

function ensureCalibRow(activity: ActivityId): CalibRow {
  const existing = q('SELECT * FROM activity_calib WHERE activity = ?').get(activity) as CalibRow | undefined;
  if (existing) return existing;
  const prior = ACTIVITY_PRIORS[activity];
  q(`INSERT OR IGNORE INTO activity_calib
       (activity, mu_minutes, mu_prior, mu_n, complete_alpha, complete_beta, alpha_prior_w,
        p70_block_minutes, n_blocks, updated)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 0, NULL)`).run(
    activity, prior.muMinutes, prior.muMinutes, MU_PRIOR_WEIGHT,
    ALPHA_PRIOR_WEIGHT * prior.alphaSeed, ALPHA_PRIOR_WEIGHT * (1 - prior.alphaSeed), ALPHA_PRIOR_WEIGHT,
  );
  return q('SELECT * FROM activity_calib WHERE activity = ?').get(activity) as CalibRow;
}

function calibFromRow(row: CalibRow): ActivityCalib {
  const activity = row.activity as ActivityId;
  const own = Math.max(0, row.mu_n - MU_PRIOR_WEIGHT);
  const alphaN = Math.max(0, row.complete_alpha + row.complete_beta - row.alpha_prior_w);
  return {
    activity,
    mu: row.mu_minutes,
    muPrior: row.mu_prior,
    muN: row.mu_n,
    muBasis: own >= MU_MEASURED_MIN_N ? 'measured' : own > 0 ? 'inferred' : ACTIVITY_PRIORS[activity].provenance,
    alpha: row.complete_alpha / Math.max(1e-9, row.complete_alpha + row.complete_beta),
    alphaN,
    p70BlockMinutes: row.n_blocks >= LEARNED_M_MIN_BLOCKS ? row.p70_block_minutes : null,
    nBlocks: row.n_blocks,
  };
}

export function activityCalib(activity: ActivityId): ActivityCalib {
  return safe(() => calibFromRow(ensureCalibRow(activity)), {
    activity,
    mu: ACTIVITY_PRIORS[activity].muMinutes,
    muPrior: ACTIVITY_PRIORS[activity].muMinutes,
    muN: MU_PRIOR_WEIGHT,
    muBasis: ACTIVITY_PRIORS[activity].provenance,
    alpha: ACTIVITY_PRIORS[activity].alphaSeed,
    alphaN: 0,
    p70BlockMinutes: null,
    nBlocks: 0,
  });
}

export function readActivityCalib(): Partial<Record<ActivityId, ActivityCalib>> {
  return safe(() => {
    const rows = q('SELECT * FROM activity_calib').all() as CalibRow[];
    const out: Partial<Record<ActivityId, ActivityCalib>> = {};
    for (const r of rows) {
      if (!(r.activity in ACTIVITY_PRIORS)) continue;
      out[r.activity as ActivityId] = calibFromRow(r);
    }
    return out;
  }, {});
}

export function muSample(
  activity: ActivityId,
  minutes: number,
  units: number,
  plannedMinutes: number,
): number | null {
  if (!(activity in ACTIVITY_PRIORS) || !(units > 0) || !(minutes > 0)) return null;
  if (plannedMinutes > 0 && minutes > MU_MAX_OVERRUN_FACTOR * plannedMinutes) return null;
  const prior = ACTIVITY_PRIORS[activity].muMinutes;
  if (prior > 0 && minutes / units > MU_MAX_PRIOR_FACTOR * prior) return null;
  return minutes;
}

export function updateMu(
  activity: ActivityId,
  minutes: number,
  units: number,
  plannedMinutes: number,
  nowTs = Date.now(),
): ActivityCalib {
  if (muSample(activity, minutes, units, plannedMinutes) == null) return activityCalib(activity);
  return safe(() => {
    const row = ensureCalibRow(activity);
    const n = row.mu_n + units;
    const mu = (row.mu_minutes * row.mu_n + minutes) / n;
    q('UPDATE activity_calib SET mu_minutes = ?, mu_n = ?, updated = ? WHERE activity = ?')
      .run(mu, n, nowTs, activity);
    return activityCalib(activity);
  }, activityCalib(activity));
}

function adherenceCredit(status: BlockStatus): { completed: number; abandoned: number } | null {
  switch (status) {
    case 'done': return { completed: 1, abandoned: 0 };

    case 'partial': return { completed: 0.5, abandoned: 0.5 };
    case 'skipped':
    case 'abandoned': return { completed: 0, abandoned: 1 };
    case 'dropped':
    case 'unreached': return null;
    default: return null;
  }
}

export function updateAlpha(
  activity: ActivityId,
  completed: number,
  abandoned: number,
  nowTs = Date.now(),
): ActivityCalib {
  if (!(activity in ACTIVITY_PRIORS) || completed + abandoned <= 0) return activityCalib(activity);
  return safe(() => {
    const row = ensureCalibRow(activity);
    q('UPDATE activity_calib SET complete_alpha = ?, complete_beta = ?, updated = ? WHERE activity = ?')
      .run(row.complete_alpha + completed, row.complete_beta + abandoned, nowTs, activity);
    return activityCalib(activity);
  }, activityCalib(activity));
}

export function completionBucket(plannedMinutes: number): number {
  return Math.max(0, Math.floor(plannedMinutes / 10));
}

export function updateBucketCompletion(activity: ActivityId, plannedMinutes: number, done: boolean): void {
  safe(() => {
    const bucket = completionBucket(plannedMinutes);
    q(`INSERT INTO activity_bucket_calib (activity, bucket, done, abandoned) VALUES (?, ?, ?, ?)
       ON CONFLICT(activity, bucket) DO UPDATE SET done = done + excluded.done, abandoned = abandoned + excluded.abandoned`)
      .run(activity, bucket, done ? 1 : 0, done ? 0 : 1);
  }, undefined);
}

export function completionProbability(activity: ActivityId, plannedMinutes: number): number {
  return safe(() => {
    const row = q('SELECT done, abandoned FROM activity_bucket_calib WHERE activity = ? AND bucket = ?')
      .get(activity, completionBucket(plannedMinutes)) as { done: number; abandoned: number } | undefined;
    const d = row?.done ?? 0;
    const a = row?.abandoned ?? 0;
    return (1 + d) / (2 + d + a);
  }, 0.5);
}

export function p70BlockMinutes(activity: ActivityId): number | null {
  return safe(() => {
    const rows = q(
      `SELECT realized_minutes m FROM session_blocks
        WHERE kind = ? AND realized_minutes IS NOT NULL AND realized_minutes > 0
          AND status IN ('done','partial','abandoned')
        ORDER BY realized_minutes`,
    ).all(activity) as Array<{ m: number }>;
    const n = rows.length;
    ensureCalibRow(activity);
    if (n < LEARNED_M_MIN_BLOCKS) {
      q('UPDATE activity_calib SET n_blocks = ?, p70_block_minutes = NULL WHERE activity = ?').run(n, activity);
      return null;
    }

    const idx = Math.min(n - 1, Math.max(0, Math.ceil(M_QUANTILE * n) - 1));
    const p70 = rows[idx].m;
    q('UPDATE activity_calib SET n_blocks = ?, p70_block_minutes = ? WHERE activity = ?').run(n, p70, activity);
    return p70;
  }, null);
}

interface LeakStateRow {
  leak: string;
  wp_per_game: number;
  wp_se: number;
  x_stock: number;
  cum_effective_min: number;
  state: LeakPhase;
  graduated_at: number | null;
  relapsed_at: number | null;
  sessions_since_move: number;
  games_since_move: number;
  measured_at: number;
  window_games: number;
}

function ensureLeakRow(leak: Leak, nowTs: number): LeakStateRow {
  const existing = q('SELECT * FROM leak_state WHERE leak = ?').get(leak) as LeakStateRow | undefined;
  if (existing) return existing;
  q(`INSERT OR IGNORE INTO leak_state (leak, wp_per_game, wp_se, x_stock, cum_effective_min, state,
       sessions_since_move, games_since_move, measured_at, window_games)
     VALUES (?, ?, 0, 0, 0, 'binding', 0, 0, ?, 0)`).run(leak, LEAK_INVENTORY_SNAPSHOT[leak], nowTs);
  return q('SELECT * FROM leak_state WHERE leak = ?').get(leak) as LeakStateRow;
}

export interface RecencyUpdate {
  leak: Leak;
  effectiveMinutes: number;
  xBefore: number;
  xAfter: number;
  cumEffectiveMin: number;
}

export function updateRecencySaturation(
  effectiveByLeak: Partial<Record<Leak, number>>,
  nowTs = Date.now(),
  params: Params = DEFAULT_PARAMS,
): RecencyUpdate[] {
  return safe(() => {
    const stamps = readMap<number>(X_UPDATED_KEY);
    const out: RecencyUpdate[] = [];
    for (const leak of LEAKS) {
      const row = ensureLeakRow(leak, nowTs);
      const e = Math.max(0, effectiveByLeak[leak] ?? 0);
      const last = Number(stamps[leak] ?? row.measured_at ?? nowTs);
      const days = Math.max(0, (nowTs - last) / 86_400_000);
      const xAfter = recencySaturationAfter(row.x_stock, e, days, leak, params);
      const cum = row.cum_effective_min + e;
      q('UPDATE leak_state SET x_stock = ?, cum_effective_min = ? WHERE leak = ?').run(xAfter, cum, leak);
      stamps[leak] = nowTs;
      out.push({ leak, effectiveMinutes: e, xBefore: row.x_stock, xAfter, cumEffectiveMin: cum });
    }
    writeMap(X_UPDATED_KEY, stamps);
    return out;
  }, []);
}

function tauFor(activity: ActivityId): number {
  const prior = ACTIVITY_PRIORS[activity];
  if (prior.itemsPerTau <= 0) return prior.tauMinutes;
  const mu = activityCalib(activity).mu;
  return mu > 0 ? mu * prior.itemsPerTau : prior.tauMinutes;
}

function sharesForBlock(planJson: string, pos: number, fallback: Leak | null): Partial<Record<Leak, number>> {
  const shares = safe(() => {
    const blocks = JSON.parse(planJson) as Block[];
    const b = blocks.find((x) => x.pos === pos);
    return b?.leakShares && Object.keys(b.leakShares).length ? b.leakShares : null;
  }, null);
  if (shares) return shares;
  const out: Partial<Record<Leak, number>> = {};
  if (fallback) out[fallback] = 1;
  return out;
}

export interface BlockEffort {
  blockId: string;
  kind: ActivityId;
  realizedMinutes: number;
  effectiveMinutes: number;
  byLeak: Partial<Record<Leak, number>>;
}

export function effortForSession(sessionId: string): BlockEffort[] {
  return safe(() => {
    const rows = q(
      `SELECT b.id, b.pos, b.kind, b.leak, b.realized_minutes, s.plan_json
         FROM session_blocks b JOIN sessions s ON s.id = b.session_id
        WHERE b.session_id = ?
          AND b.status IN ('done','partial')
          AND b.realized_minutes IS NOT NULL AND b.realized_minutes > 0
          AND b.kind != 'play'
          AND COALESCE(json_extract(b.outcome_json, '$.gatesPassed'), 1) = 1
        ORDER BY b.pos`,
    ).all(sessionId) as Array<{
      id: string; pos: number; kind: ActivityId; leak: Leak | null; realized_minutes: number; plan_json: string;
    }>;
    return rows.map((r) => {
      const e = effectiveMinutes(r.realized_minutes, tauFor(r.kind));
      const shares = sharesForBlock(r.plan_json, r.pos, r.leak);
      const byLeak: Partial<Record<Leak, number>> = {};
      for (const leak of LEAKS) {
        const s = shares[leak] ?? 0;
        if (s > 0) byLeak[leak] = e * s;
      }
      return { blockId: r.id, kind: r.kind, realizedMinutes: r.realized_minutes, effectiveMinutes: e, byLeak };
    });
  }, []);
}

export interface ActivityLearning {
  activity: ActivityId;
  mu: number;
  muN: number;
  alpha: number;
  p70BlockMinutes: number | null;
  nBlocks: number;
}

export interface Escalation {
  leak: Leak;
  from: ActivityId;
  to: ActivityId;
  reason: string;
}

export interface LearningSummary {
  activities: ActivityLearning[];
  leaks: RecencyUpdate[];
  escalations: Escalation[];

  muSamplesDropped: number;
  note: string;
}

export function applySessionLearning(sessionId: string, nowTs = Date.now()): LearningSummary {
  return safe(() => {
    const blocks = q('SELECT * FROM session_blocks WHERE session_id = ? ORDER BY pos').all(sessionId) as BlockRow[];
    const touched = new Set<ActivityId>();
    let muSamplesDropped = 0;

    for (const b of blocks) {
      if (!(b.kind in ACTIVITY_PRIORS)) continue;
      touched.add(b.kind);
      const status = b.status;
      if (status) {
        const credit = adherenceCredit(status);
        if (credit) {
          updateAlpha(b.kind, credit.completed, credit.abandoned, nowTs);

          updateBucketCompletion(b.kind, b.planned_minutes, status === 'done');
        }
      }
      if ((status === 'done' || status === 'partial') && (b.units_done ?? 0) > 0 && (b.realized_minutes ?? 0) > 0) {
        const minutes = b.realized_minutes as number;
        const units = b.units_done as number;

        if (muSample(b.kind, minutes, units, b.planned_minutes) == null) muSamplesDropped++;
        else updateMu(b.kind, minutes, units, b.planned_minutes, nowTs);
      }
    }
    for (const a of touched) p70BlockMinutes(a);

    const effort = effortForSession(sessionId);
    const byLeak: Partial<Record<Leak, number>> = {};
    const rawByLeak: Partial<Record<Leak, number>> = {};
    for (const e of effort) {
      for (const leak of LEAKS) {
        const effective = e.byLeak[leak] ?? 0;
        if (effective <= 0) continue;
        byLeak[leak] = (byLeak[leak] ?? 0) + effective;

        const share = e.effectiveMinutes > 0 ? effective / e.effectiveMinutes : 0;
        rawByLeak[leak] = (rawByLeak[leak] ?? 0) + e.realizedMinutes * share;
      }
    }
    const leaks = updateRecencySaturation(byLeak, nowTs);

    for (const leak of LEAKS) {
      if ((rawByLeak[leak] ?? 0) >= DEFAULT_PARAMS.plateauMinutes) {
        q('UPDATE leak_state SET sessions_since_move = sessions_since_move + 1 WHERE leak = ?').run(leak);
      }
    }

    return {
      activities: [...touched].map((a) => {
        const c = activityCalib(a);
        return { activity: a, mu: c.mu, muN: c.muN, alpha: c.alpha, p70BlockMinutes: c.p70BlockMinutes, nBlocks: c.nBlocks };
      }),
      leaks,
      escalations: [],
      muSamplesDropped,
      note: 'mu, adherence, block-length completion and recency saturation updated; transfer runs on the 14-day checkpoint'
        + (muSamplesDropped > 0
          ? `. ${muSamplesDropped} block${muSamplesDropped === 1 ? '' : 's'} ran too far past the plan to say anything about minutes per item, so ${muSamplesDropped === 1 ? 'it was' : 'they were'} left out of mu`
          : ''),
    };
  }, { activities: [], leaks: [], escalations: [], muSamplesDropped: 0, note: 'learning skipped: session storage unavailable' });
}

export interface LeakMeasurement {
  leak: Leak;

  wpPerGame: number;

  games: number;
}

export function maybeWriteTransferCheckpoint(
  measures: readonly LeakMeasurement[],
  nowTs = Date.now(),
  params: Params = DEFAULT_PARAMS,
): { ts: number; leaks: number } | null {
  return safe(() => {
    if (!measures.length) return null;
    const last = (q('SELECT MAX(ts) t FROM transfer_checkpoints').get() as { t: number | null }).t;
    const dueAt = last == null ? -Infinity : last + params.TRANSFER_LAG_DAYS * 86_400_000;
    if (nowTs < dueAt) return null;

    const since = last ?? 0;
    const rows = q(
      `SELECT b.kind, b.pos, b.leak, b.realized_minutes, s.plan_json
         FROM session_blocks b JOIN sessions s ON s.id = b.session_id
        WHERE b.ended_ts > ? AND b.ended_ts <= ?
          AND b.status IN ('done','partial')
          AND b.realized_minutes IS NOT NULL AND b.realized_minutes > 0
          AND b.kind != 'play'
          AND COALESCE(json_extract(b.outcome_json, '$.gatesPassed'), 1) = 1`,
    ).all(since, nowTs) as Array<{
      kind: ActivityId; pos: number; leak: Leak | null; realized_minutes: number; plan_json: string;
    }>;

    const perLeak = new Map<Leak, Record<string, number>>();
    for (const r of rows) {
      const e = effectiveMinutes(r.realized_minutes, tauFor(r.kind));
      const shares = sharesForBlock(r.plan_json, r.pos, r.leak);
      for (const leak of LEAKS) {
        const s = shares[leak] ?? 0;
        if (s <= 0) continue;
        const bucket = perLeak.get(leak) ?? {};
        bucket[r.kind] = (bucket[r.kind] ?? 0) + e * s;
        perLeak.set(leak, bucket);
      }
    }

    const insert = q('INSERT INTO transfer_checkpoints (ts, leak, wp_per_game, games, effective_min_json) VALUES (?, ?, ?, ?, ?)');
    db.transaction(() => {
      for (const m of measures) {
        insert.run(nowTs, m.leak, m.wpPerGame, Math.round(m.games), JSON.stringify(perLeak.get(m.leak) ?? {}));
      }
    })();
    return { ts: nowTs, leaks: measures.length };
  }, null);
}

interface CheckpointRow {
  id: number;
  ts: number;
  leak: Leak;
  wp_per_game: number;
  games: number;
  effective_min_json: string;
}

interface LaggedObs {
  activity: ActivityId;
  leak: Leak;
  e: number;

  rhoHat: number;
}

function laggedObservations(params: Params): LaggedObs[] {
  const rows = q('SELECT * FROM transfer_checkpoints ORDER BY leak, ts').all() as CheckpointRow[];
  const byLeak = new Map<Leak, CheckpointRow[]>();
  for (const r of rows) {
    if (!LEAKS.includes(r.leak)) continue;
    const list = byLeak.get(r.leak) ?? [];
    list.push(r);
    byLeak.set(r.leak, list);
  }
  const clamp = RHO_CLAMP_FACTOR * params.RHO_BASE;
  const out: LaggedObs[] = [];
  for (const [leak, list] of byLeak) {
    for (let i = 0; i + 1 < list.length; i++) {
      const a = list[i];
      const b = list[i + 1];
      if (!(a.wp_per_game > 0)) continue;

      const relative = (a.wp_per_game - b.wp_per_game) / a.wp_per_game;
      const mins = safe(() => JSON.parse(a.effective_min_json) as Record<string, number>, {});
      for (const [k, v] of Object.entries(mins)) {
        if (!(k in ACTIVITY_PRIORS) || !(v > 0)) continue;
        const rhoHat = Math.max(-clamp, Math.min(clamp, (relative * params.H) / v));
        out.push({ activity: k as ActivityId, leak, e: v, rhoHat });
      }
    }
  }
  return out;
}

export interface TransferFit extends TransferPosterior {

  interval: { lo: number; hi: number };

  excludesPrior: boolean;
}

export function fitTransfer(nowTs = Date.now(), params: Params = DEFAULT_PARAMS): TransferFit[] {
  return safe(() => {
    const obs = laggedObservations(params);
    if (!obs.length) return [];

    const byPair = new Map<string, LaggedObs[]>();
    for (const o of obs) {
      const key = `${o.activity}|${o.leak}`;
      const list = byPair.get(key) ?? [];
      list.push(o);
      byPair.set(key, list);
    }

    const pairMeans = new Map<string, { activity: ActivityId; leak: Leak; mean: number; within: number; n: number }>();
    for (const [key, list] of byPair) {
      const n = list.length;
      const mean = list.reduce((s, o) => s + o.rhoHat, 0) / n;
      const within = n > 1
        ? list.reduce((s, o) => s + (o.rhoHat - mean) ** 2, 0) / (n - 1)
        : (params.RHO_BASE * RHO_CLAMP_FACTOR) ** 2;
      const [activity, leak] = key.split('|') as [ActivityId, Leak];
      pairMeans.set(key, { activity, leak, mean, within, n });
    }

    const out: TransferFit[] = [];
    const upsert = q(
      `INSERT INTO transfer_posterior (activity, leak, rho_mean, rho_sigma_log, n_checkpoints, last_checkpoint, basis)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(activity, leak) DO UPDATE SET rho_mean = excluded.rho_mean,
         rho_sigma_log = excluded.rho_sigma_log, n_checkpoints = excluded.n_checkpoints,
         last_checkpoint = excluded.last_checkpoint, basis = excluded.basis`,
    );

    for (const pair of pairMeans.values()) {
      const siblings = [...pairMeans.values()].filter((p) => p.activity === pair.activity);
      const grand = siblings.reduce((s, p) => s + p.mean, 0) / siblings.length;
      const between = siblings.length > 1
        ? Math.max(0, siblings.reduce((s, p) => s + (p.mean - grand) ** 2, 0) / (siblings.length - 1))
        : 0;
      const se2 = pair.within / pair.n;

      const w = between > 0 ? between / (between + se2) : 0;
      const pooled = w * pair.mean + (1 - w) * grand;

      const prior = rhoFor(ACTIVITY_PRIORS[pair.activity], params);
      const shrunk = (TRANSFER_PRIOR_WEIGHT * prior + pair.n * pooled) / (TRANSFER_PRIOR_WEIGHT + pair.n);
      const rhoMean = Math.max(0, shrunk);

      const se = Math.sqrt(se2);
      const sigmaData = rhoMean > 0
        ? Math.max(0.10, Math.min(params.sigmaLogPrior, se / rhoMean))
        : params.sigmaLogPrior;
      const dataInterval = lognormalInterval(sigmaData);
      const lo = rhoMean * dataInterval.lo;
      const hi = rhoMean * dataInterval.hi;
      const excludesPrior = rhoMean > 0 && (prior < lo || prior > hi);

      const basis: Provenance = excludesPrior ? 'inferred' : 'assumed';
      const sigmaLog = excludesPrior ? sigmaData : params.sigmaLogPrior;
      const stored = lognormalInterval(sigmaLog);

      upsert.run(pair.activity, pair.leak, rhoMean, sigmaLog, pair.n, nowTs, basis);
      out.push({
        activity: pair.activity,
        leak: pair.leak,
        rhoMean,
        rhoSigmaLog: sigmaLog,
        nCheckpoints: pair.n,
        basis,
        interval: { lo: rhoMean * stored.lo, hi: rhoMean * stored.hi },
        excludesPrior,
      });
    }
    return out.sort((a, b) => a.activity.localeCompare(b.activity) || LEAKS.indexOf(a.leak) - LEAKS.indexOf(b.leak));
  }, []);
}

export interface DesignMatrixRank {

  pairs: number;

  estimable: number;
  note: string;
}

export function designMatrixRank(params: Params = DEFAULT_PARAMS): DesignMatrixRank {
  return safe(() => {
    const obs = laggedObservations(params);
    const byPair = new Map<string, number[]>();
    for (const o of obs) {
      const list = byPair.get(`${o.activity}|${o.leak}`) ?? [];
      list.push(o.e);
      byPair.set(`${o.activity}|${o.leak}`, list);
    }
    let estimable = 0;
    for (const list of byPair.values()) {
      const distinct = new Set(list.filter((e) => e > 0).map((e) => e.toFixed(3)));
      if (list.length >= 2 && distinct.size >= 2) estimable++;
    }
    return {
      pairs: byPair.size,
      estimable,
      note: estimable === 0
        ? 'No (activity, leak) pair has enough independent variation in minutes to estimate transfer yet.'
        : `${estimable} of ${byPair.size} pairs have enough variation in minutes to be estimated.`,
    };
  }, { pairs: 0, estimable: 0, note: 'No (activity, leak) pair has enough independent variation in minutes to estimate transfer yet.' });
}

export interface LeakDiagnosis {
  leak: Leak;

  L: number;

  se: number;

  analysedGames: number;

  windowGames: number;
}

export interface LeakTransition {
  leak: Leak;
  from: LeakPhase;
  to: LeakPhase;

  deficit: number;

  gamesApart: number;
  message: string;
}

export interface LeakStateResult {
  transitions: LeakTransition[];
  escalations: Escalation[];

  deficits: Array<{ leak: Leak; deficit: number; phase: LeakPhase }>;
}

function armsForLeak(leak: Leak): ActivityId[] {
  return (Object.keys(ACTIVITY_PRIORS) as ActivityId[]).filter((id) => {
    if (id === 'play' || id === 'warmup') return false;
    const prior = ACTIVITY_PRIORS[id];
    return prior.leaks.includes(leak);
  });
}

export function modalityOverrides(): Partial<Record<Leak, ActivityId>> {
  const raw = readMap<string>(MODALITY_KEY);
  const out: Partial<Record<Leak, ActivityId>> = {};
  for (const leak of LEAKS) {
    const v = raw[leak];
    if (v && v in ACTIVITY_PRIORS) out[leak] = v as ActivityId;
  }
  return out;
}

export function leakStateMachine(
  diagnoses: readonly LeakDiagnosis[],
  opts: { nowTs?: number; sessionId?: string; params?: Params } = {},
): LeakStateResult {
  const nowTs = opts.nowTs ?? Date.now();
  const params = opts.params ?? DEFAULT_PARAMS;
  return safe(() => {
    const usable = diagnoses.filter((d) => LEAKS.includes(d.leak) && d.L >= 0);
    if (!usable.length) return { transitions: [], escalations: [], deficits: [] };
    const lbar = usable.reduce((s, d) => s + d.L, 0) / usable.length;
    if (!(lbar > 0)) return { transitions: [], escalations: [], deficits: [] };

    const pending = readMap<{ ts: number; games: number }>(GRADUATION_KEY);
    const baseline = readMap<{ ts: number; games: number; L: number }>(MOVE_BASELINE_KEY);
    const modality = readMap<string>(MODALITY_KEY);
    const transitions: LeakTransition[] = [];
    const escalations: Escalation[] = [];
    const deficits: LeakStateResult['deficits'] = [];

    for (const d of usable) {
      const row = ensureLeakRow(d.leak, nowTs);
      const deficit = (d.L + 1.28 * d.se) / lbar;
      let phase: LeakPhase = row.state;

      q('UPDATE leak_state SET wp_per_game = ?, wp_se = ?, measured_at = ?, window_games = ? WHERE leak = ?')
        .run(d.L, d.se, nowTs, Math.round(d.windowGames), d.leak);

      const base = baseline[d.leak] ?? { ts: nowTs, games: d.analysedGames, L: d.L };
      const gamesSinceMove = Math.max(0, d.analysedGames - base.games);
      q('UPDATE leak_state SET games_since_move = ? WHERE leak = ?').run(Math.round(gamesSinceMove), d.leak);

      if (phase === 'binding' && deficit <= params.graduationThreshold) {
        const first = pending[d.leak];
        if (first && d.analysedGames - first.games >= params.graduationGames) {
          phase = 'maintenance';
          const gamesApart = d.analysedGames - first.games;
          q(`UPDATE leak_state SET state = 'maintenance', graduated_at = ?, sessions_since_move = 0, games_since_move = 0 WHERE leak = ?`)
            .run(nowTs, d.leak);
          delete pending[d.leak];
          baseline[d.leak] = { ts: nowTs, games: d.analysedGames, L: d.L };
          delete modality[d.leak];
          transitions.push({
            leak: d.leak, from: 'binding', to: 'maintenance', deficit, gamesApart,
            message: `${d.leak} is no longer one of your binding leaks, measured over ${gamesApart} new analysed games.`,
          });
        } else if (!first) {

          pending[d.leak] = { ts: nowTs, games: d.analysedGames };
        }
      } else if (phase === 'binding') {
        delete pending[d.leak];
      } else if (phase === 'maintenance' && deficit > params.graduationThreshold) {
        phase = 'binding';
        q(`UPDATE leak_state SET state = 'binding', relapsed_at = ?, sessions_since_move = 0, games_since_move = 0 WHERE leak = ?`)
          .run(nowTs, d.leak);
        baseline[d.leak] = { ts: nowTs, games: d.analysedGames, L: d.L };
        transitions.push({
          leak: d.leak, from: 'maintenance', to: 'binding', deficit, gamesApart: 0,
          message: `${d.leak}: this came back.`,
        });
      }

      const moved = base.L > 0 && (base.L - d.L) / base.L >= PLATEAU_MOVE_FRACTION;
      if (phase === 'binding'
        && row.sessions_since_move >= params.plateauSessions
        && gamesSinceMove >= params.plateauGames
        && !moved) {
        const arms = armsForLeak(d.leak);
        if (arms.length > 1) {
          const current = (modality[d.leak] && arms.includes(modality[d.leak] as ActivityId))
            ? modality[d.leak] as ActivityId
            : arms[0];

          const next = arms[(arms.indexOf(current) + 1) % arms.length];
          modality[d.leak] = next;
          escalations.push({
            leak: d.leak, from: current, to: next,
            reason: `${row.sessions_since_move} sessions and ${Math.round(gamesSinceMove)} analysed games with no movement in ${d.leak}. Changing the modality, not the dose.`,
          });
        }

        q('UPDATE leak_state SET sessions_since_move = 0 WHERE leak = ?').run(d.leak);
        baseline[d.leak] = { ts: nowTs, games: d.analysedGames, L: d.L };
      }

      if (!baseline[d.leak]) baseline[d.leak] = base;
      deficits.push({ leak: d.leak, deficit, phase });
    }

    writeMap(GRADUATION_KEY, pending);
    writeMap(MOVE_BASELINE_KEY, baseline);
    writeMap(MODALITY_KEY, modality);
    if (opts.sessionId && escalations.length) {
      q('UPDATE sessions SET escalated = 1 WHERE id = ?').run(opts.sessionId);
    }
    return { transitions, escalations, deficits };
  }, { transitions: [], escalations: [], deficits: [] });
}

export interface StoredLeakState {
  leak: Leak;
  L: number;
  se: number;
  x: number;
  cumEffectiveMin: number;
  phase: LeakPhase;
  graduatedAt: number | null;
  relapsedAt: number | null;
  sessionsSinceMove: number;
  gamesSinceMove: number;
  measuredAt: number;
  windowGames: number;
}

export function readLeakState(): StoredLeakState[] {
  return safe(() => (q('SELECT * FROM leak_state').all() as LeakStateRow[])
    .filter((r) => LEAKS.includes(r.leak as Leak))
    .map((r) => ({
      leak: r.leak as Leak,
      L: r.wp_per_game,
      se: r.wp_se,
      x: r.x_stock,
      cumEffectiveMin: r.cum_effective_min,
      phase: r.state,
      graduatedAt: r.graduated_at,
      relapsedAt: r.relapsed_at,
      sessionsSinceMove: r.sessions_since_move,
      gamesSinceMove: r.games_since_move,
      measuredAt: r.measured_at,
      windowGames: r.window_games,
    }))
    .sort((a, b) => LEAKS.indexOf(a.leak) - LEAKS.indexOf(b.leak)), []);
}

export function learningProgress(): { sessions: number; blocks: number; checkpoints: number } {
  return safe(() => ({
    sessions: Number((q('SELECT COUNT(*) c FROM sessions WHERE finished_ts IS NOT NULL').get() as { c: number }).c),

    blocks: Number((q("SELECT COUNT(*) c FROM session_blocks WHERE status IS NOT NULL AND status != 'unreached'").get() as { c: number }).c),
    checkpoints: Number((q('SELECT COUNT(DISTINCT ts) c FROM transfer_checkpoints').get() as { c: number }).c),
  }), { sessions: 0, blocks: 0, checkpoints: 0 });
}
