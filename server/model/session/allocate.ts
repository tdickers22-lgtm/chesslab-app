import type {
  ActivityCandidate, ActivityId, ActivityPrior, AllocationResult, Assumption, Block, BlockTarget,
  Ctx, Leak, LeakShares, LeakStat, Params, PlayCalib, RejectedCandidate, Specificity,
} from './types';
import { LEAKS, LEAK_FAMILY } from './types';
import {
  ACTIVITY_PRIORS, DEFAULT_PARAMS, SRS_TIME_CRITICAL_THRESHOLD, V, effectiveMinutes,
  freshnessMultiplier, lcbFactor, leakFact, mv0, playMV, playValue, recencySaturationAfter, rhoFor,
  warmupValue,
} from './value';

function round6(n: number): number {
  const r = Math.round(n * 1e6) / 1e6;
  return r === 0 ? 0 : r;
}

const TIE_EPS = 1e-12;

const GRID_MINUTES = 0.5;

function toSlots(minutes: number): number {
  return Math.round(minutes / GRID_MINUTES);
}

function ceilSlots(minutes: number): number {
  return Math.ceil(minutes / GRID_MINUTES - 1e-9);
}

function floorSlots(minutes: number): number {
  return Math.floor(minutes / GRID_MINUTES + 1e-9);
}

function seedFrom(text: string): number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h = Math.imul(h ^ (h >>> 13), 3266489909);
  return (h ^= h >>> 16) >>> 0;
}

export function seededRng(seed: string): () => number {
  let a = seedFrom(seed);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function normalDraw(rng: () => number): number {
  const u = Math.max(1e-12, rng());
  const v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function sharesFromLeaks(reach: readonly Leak[], stats: readonly LeakStat[]): LeakShares {
  const byLeak = new Map(stats.map((s) => [s.leak, s]));
  let total = 0;
  for (const leak of reach) total += byLeak.get(leak)?.L ?? 0;
  const out: LeakShares = {};
  for (const leak of LEAKS) {
    if (!reach.includes(leak)) continue;
    const l = byLeak.get(leak)?.L ?? 0;
    out[leak] = total > 0 ? round6(l / total) : round6(1 / reach.length);
  }
  return out;
}

function sharesFromCounts(counts: Partial<Record<Leak, number>>): LeakShares {
  let total = 0;
  for (const leak of LEAKS) total += Math.max(0, counts[leak] ?? 0);
  if (total <= 0) return {};
  const out: LeakShares = {};
  for (const leak of LEAKS) {
    const c = Math.max(0, counts[leak] ?? 0);
    if (c > 0) out[leak] = round6(c / total);
  }
  return out;
}

function primaryLeakOf(shares: LeakShares): Leak | null {
  let best: Leak | null = null;
  let bestShare = 0;
  for (const leak of LEAKS) {
    const s = shares[leak] ?? 0;
    if (s > bestShare + TIE_EPS) {
      best = leak;
      bestShare = s;
    }
  }
  return best;
}

function statFor(leaks: readonly LeakStat[], leak: Leak | null): LeakStat | null {
  if (!leak) return null;
  return leaks.find((l) => l.leak === leak) ?? null;
}

const ACTIVITY_ORDER: readonly ActivityId[] = Object.freeze([
  'review', 'safecheck', 'srs', 'convert', 'rookeg', 'recall',
  'coach', 'deepcalc', 'study', 'tactics', 'repertoire', 'warmup', 'play',
]);

const POST_GAME_REVIEW_ID = 'review:post-game';

const UNQUANTISED: ReadonlySet<ActivityId> = new Set<ActivityId>(['review', 'coach', 'study', 'play']);

function resolveCalibration(
  prior: ActivityPrior,
  ctx: Ctx,
  params: Params,
): { mu: number; muBasis: ActivityCandidate['muBasis']; tau: number; alpha: number; sigmaLog: number; M: number; mCapSource: ActivityCandidate['mCapSource'] } {
  const calib = ctx.calib[prior.id];
  const mu = calib?.mu ?? prior.muMinutes;
  const muBasis = calib?.muBasis ?? (prior.provenance === 'measured' ? 'measured' : 'assumed');
  const tau = prior.itemsPerTau > 0 ? mu * prior.itemsPerTau : prior.tauMinutes;
  const alpha = calib?.alpha ?? prior.alphaSeed;
  const calibrated = (calib?.nBlocks ?? 0) >= params.sigmaLogCalibratedBlocks;
  const sigmaLog = calibrated ? params.sigmaLogCalibrated : prior.sigmaLog;

  let M = 2 * tau;
  let mCapSource: ActivityCandidate['mCapSource'] = 'tau';
  const p70 = calib?.p70BlockMinutes;
  if (p70 != null && (calib?.nBlocks ?? 0) >= 8 && p70 < M) {
    M = p70;
    mCapSource = 'learned';
  }

  if (ctx.arm === 'PLAY_HEAVY' && prior.id !== 'play') M *= params.armMCapFactor;
  return { mu, muBasis, tau, alpha, sigmaLog, M, mCapSource };
}

function resolveRho(
  prior: ActivityPrior,
  leak: Leak | null,
  ctx: Ctx,
  params: Params,
): { rho: number; sigmaLog: number | null } {
  const post = leak
    ? ctx.transfer.find((t) => t.activity === prior.id && t.leak === leak && t.nCheckpoints > 0)
    : undefined;
  if (post) return { rho: post.rhoMean, sigmaLog: post.rhoSigmaLog };
  return { rho: rhoFor(prior, params), sigmaLog: null };
}

interface CandidateDraft {
  id: string;
  leakShares: LeakShares;
  title?: string;
  target: BlockTarget;
  deepLink: string;
  valueMultiplier?: number;
  specificity?: Specificity;
  droppable?: boolean;
  conditional?: 'play';
  maxMinutes?: number;
  minBlock?: number;
}

function makeCandidate(
  prior: ActivityPrior,
  draft: CandidateDraft,
  ctx: Ctx,
  params: Params,
): ActivityCandidate {
  const cal = resolveCalibration(prior, ctx, params);
  const leak = primaryLeakOf(draft.leakShares);
  const specificity = draft.specificity ?? prior.specificity;
  const rhoRes = resolveRho({ ...prior, specificity }, leak, ctx, params);
  const stat = statFor(ctx.leaks, leak);

  const droppable = draft.droppable ?? (stat?.phase === 'maintenance');
  const M = Math.max(0, Math.min(cal.M, draft.maxMinutes ?? Number.POSITIVE_INFINITY));
  return {
    id: draft.id,
    kind: prior.id,
    title: draft.title ?? prior.title,
    leakShares: draft.leakShares,
    primaryLeak: leak,
    rho: rhoRes.rho,
    specificity,
    sigmaLog: rhoRes.sigmaLog ?? cal.sigmaLog,
    tau: cal.tau,
    mu: cal.mu,
    unit: prior.unit,
    muBasis: cal.muBasis,
    minBlock: draft.minBlock ?? prior.minBlock,
    M,
    mCapSource: cal.mCapSource,
    alpha: cal.alpha,
    valueMultiplier: draft.valueMultiplier ?? 1,
    target: draft.target,
    deepLink: draft.deepLink,
    reason: '',
    provenance: prior.provenance,
    targetP: prior.targetP ?? null,
    conditional: draft.conditional,
    droppable,
  };
}

export function buildCandidates(ctx: Ctx, params: Params = DEFAULT_PARAMS): ActivityCandidate[] {
  const out: ActivityCandidate[] = [];
  const t = ctx.targets;

  const fresh = [...t.freshLosses].sort((a, b) => a.ageDays - b.ageDays || a.gameId.localeCompare(b.gameId))[0];
  if (fresh) {
    const shares = sharesFromLeaks(LEAKS, ctx.leaks);
    const leak = primaryLeakOf(shares);
    const focus = leak === 'POSITIONAL' || leak === 'OPENING' ? '?focus=untagged' : '';
    out.push(makeCandidate(ACTIVITY_PRIORS.review, {
      id: `review:${fresh.gameId}`,
      leakShares: shares,
      target: { leak, gameId: fresh.gameId, focus: focus ? 'untagged' : undefined },
      deepLink: `/games/${fresh.gameId}${focus}`,
      valueMultiplier: round6(freshnessMultiplier(fresh.ageDays, params)),
      droppable: false,
    }, ctx, params));
  }

  if (t.safecheckQueue > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.safecheck, {
      id: 'safecheck',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.safecheck.leaks, ctx.leaks),
      target: { leak: 'DEFENSE', poolFilter: 'queue', targetP: ACTIVITY_PRIORS.safecheck.targetP },
      deepLink: '/safecheck?block=:blockId',
      maxMinutes: t.safecheckQueue * (ctx.calib.safecheck?.mu ?? ACTIVITY_PRIORS.safecheck.muMinutes),
    }, ctx, params));
  }

  const poolShares = sharesFromCounts(ctx.srs.byLeak);
  const poolTop = primaryLeakOf(poolShares);
  const srsShares = poolTop
    ? sharesFromCounts(Object.fromEntries(
      LEAKS.filter((l) => LEAK_FAMILY[l] === LEAK_FAMILY[poolTop]).map((l) => [l, ctx.srs.byLeak[l] ?? 0]),
    ) as Partial<Record<Leak, number>>)
    : {};
  if (ctx.srs.total > 0 && Object.keys(srsShares).length > 0) {
    const leak = primaryLeakOf(srsShares);
    out.push(makeCandidate(ACTIVITY_PRIORS.srs, {
      id: 'srs',
      leakShares: srsShares,
      target: { leak, poolFilter: 'filtered', targetP: ACTIVITY_PRIORS.srs.targetP },
      deepLink: `/puzzles/drill?block=:blockId&pool=filtered&leak=${leak ?? 'DEFENSE'}`,
      maxMinutes: ctx.srs.total * (ctx.calib.srs?.mu ?? ACTIVITY_PRIORS.srs.muMinutes),
    }, ctx, params));
  }

  if (t.convertPositions > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.convert, {
      id: 'convert',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.convert.leaks, ctx.leaks),
      target: { leak: 'CONVERT', poolFilter: 'own' },
      deepLink: '/endgames?mode=convert&block=:blockId',
      maxMinutes: t.convertPositions * (ctx.calib.convert?.mu ?? ACTIVITY_PRIORS.convert.muMinutes),
    }, ctx, params));
  }

  if (t.rookegDrills > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.rookeg, {
      id: 'rookeg',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.rookeg.leaks, ctx.leaks),
      target: { leak: 'ENDGAME_ROOK', poolFilter: 'own' },
      deepLink: '/endgames?type=own&block=:blockId',
      maxMinutes: t.rookegDrills * (ctx.calib.rookeg?.mu ?? ACTIVITY_PRIORS.rookeg.muMinutes),
    }, ctx, params));
  }

  if (ctx.srs.untaggedCards > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.recall, {
      id: 'recall',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.recall.leaks, ctx.leaks),
      target: { leak: 'POSITIONAL', poolFilter: 'filtered', targetP: ACTIVITY_PRIORS.recall.targetP },
      deepLink: '/puzzles/drill?block=:blockId&pool=filtered&leak=POSITIONAL',
      maxMinutes: ctx.srs.untaggedCards * (ctx.calib.recall?.mu ?? ACTIVITY_PRIORS.recall.muMinutes),
    }, ctx, params));
  }

  if (t.coachThemes.length > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.coach, {
      id: 'coach',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.coach.leaks, ctx.leaks),
      target: { leak: 'DEFENSE', themes: [...t.coachThemes] },
      deepLink: `/coach?themes=${t.coachThemes.join(',')}&block=:blockId`,
    }, ctx, params));
  }

  if (t.deepcalcPuzzles > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.deepcalc, {
      id: 'deepcalc',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.deepcalc.leaks, ctx.leaks),
      target: { leak: 'POSITIONAL', targetP: ACTIVITY_PRIORS.deepcalc.targetP },
      deepLink: '/deepcalc?block=:blockId',
    }, ctx, params));
  }

  const segment = t.courseSegments[0];
  if (segment) {
    const shares = sharesFromCounts(segment.leakShares);
    out.push(makeCandidate(ACTIVITY_PRIORS.study, {
      id: `study:${segment.courseId}:${segment.lessonId}:${segment.index}`,
      title: `${segment.lessonTitle}`,
      leakShares: Object.keys(shares).length ? shares : { POSITIONAL: 1 },
      specificity: segment.specificity,
      target: {
        leak: primaryLeakOf(shares),
        courseId: segment.courseId,
        lessonId: segment.lessonId,
        segment: segment.index,
      },
      deepLink: `/courses/${segment.courseId}?lesson=${segment.lessonId}&segment=${segment.index}&block=:blockId`,
      maxMinutes: segment.minutes,
      minBlock: Math.min(ACTIVITY_PRIORS.study.minBlock, segment.minutes),
    }, ctx, params));
  }

  if (t.tacticsThemes.length > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.tactics, {
      id: 'tactics',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.tactics.leaks, ctx.leaks),
      target: { leak: 'ATTACK', themes: [...t.tacticsThemes], targetP: ACTIVITY_PRIORS.tactics.targetP },
      deepLink: `/puzzles?theme=${t.tacticsThemes.join(',')}&block=:blockId`,
    }, ctx, params));
  }

  if (t.repertoireLines > 0) {
    out.push(makeCandidate(ACTIVITY_PRIORS.repertoire, {
      id: 'repertoire',
      leakShares: sharesFromLeaks(ACTIVITY_PRIORS.repertoire.leaks, ctx.leaks),
      target: { leak: 'OPENING' },
      deepLink: '/repertoire?block=:blockId',
      maxMinutes: t.repertoireLines * (ctx.calib.repertoire?.mu ?? ACTIVITY_PRIORS.repertoire.muMinutes),
    }, ctx, params));
  }

  if (ctx.layoffDays >= 2) {
    out.push(makeCandidate(ACTIVITY_PRIORS.warmup, {
      id: 'warmup',
      leakShares: {},
      target: { leak: null, targetP: ACTIVITY_PRIORS.warmup.targetP },
      deepLink: '/puzzles?warmup=1&targetP=0.90&offset=-300&block=:blockId',
      conditional: 'play',
      droppable: false,
    }, ctx, params));
  }

  out.push(makeCandidate(ACTIVITY_PRIORS.play, {
    id: 'play',
    leakShares: {},
    target: { leak: null },
    deepLink: 'https://www.chess.com/play/online',
    droppable: false,
  }, ctx, params));

  return out.sort(
    (a, b) => ACTIVITY_ORDER.indexOf(a.kind) - ACTIVITY_ORDER.indexOf(b.kind) || a.id.localeCompare(b.id),
  );
}

export interface LabPick {
  cand: ActivityCandidate;

  minutes: number;
}

export interface Solution {
  picks: LabPick[];

  games: number;

  value: number;
}

function labFloor(params: Params): number {
  if (!(params.kappa > 0)) return params.MV_FLOOR;
  return params.MV_FLOOR * (params.kappa / DEFAULT_PARAMS.kappa);
}

export function maxMinutesFor(
  cand: ActivityCandidate,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  const floor = labFloor(params);
  const base = mv0(cand, leaks, params);
  if (!(base > floor)) return 0;
  const floorCap = cand.tau * Math.log(base / floor);
  return Math.floor(Math.min(cand.M, floorCap) + 1e-9);
}

export function maxGamesFor(play: PlayCalib, ctx: Ctx, params: Params = DEFAULT_PARAMS): number {
  const lcb = lcbFactor(play.sigmaLog);
  const hard = ctx.arm === 'TRAINING_HEAVY'
    ? Math.floor(play.maxGames * params.armMCapFactor)
    : play.maxGames;
  let k = 0;
  while (k < hard && playMV(k + 1, play.survival, play.bPlay, lcb, play.muGame, params) >= params.MV_FLOOR) k++;
  return k;
}

export function solveBudget(
  lab: readonly ActivityCandidate[],
  play: PlayCalib | null,
  budget: number,
  leaks: readonly LeakStat[],
  ctx: Ctx,
  params: Params = DEFAULT_PARAMS,
): Solution {
  const switchSlots = ceilSlots(params.C_SWITCH);
  const cap = floorSlots(Math.max(0, budget)) + switchSlots;
  if (cap <= switchSlots) return { picks: [], games: 0, value: 0 };

  let dp = new Float64Array(cap + 1);
  const choices: Int16Array[] = [];

  for (const cand of lab) {
    const choice = new Int16Array(cap + 1);
    const hi = maxMinutesFor(cand, leaks, params);
    const lo = Math.ceil(cand.minBlock - 1e-9);
    const ndp = Float64Array.from(dp);
    if (hi >= lo && lo > 0) {
      for (let b = toSlots(lo) + switchSlots; b <= cap; b++) {
        for (let m = lo; m <= hi; m++) {
          const cost = toSlots(m) + switchSlots;
          if (cost > b) break;
          const v = dp[b - cost] + V(cand, m, leaks, params);
          if (v > ndp[b] + TIE_EPS) {
            ndp[b] = v;
            choice[b] = m;
          }
        }
      }
    }
    dp = ndp;
    choices.push(choice);
  }

  const playChoice = new Int16Array(cap + 1);
  if (play) {
    const lcb = lcbFactor(play.sigmaLog);
    const maxK = maxGamesFor(play, ctx, params);
    const ndp = Float64Array.from(dp);
    for (let b = 0; b <= cap; b++) {
      for (let k = 1; k <= maxK; k++) {
        const cost = ceilSlots(k * play.muGame) + switchSlots;
        if (cost > b) break;
        const v = dp[b - cost] + playValue(k, play.survival, play.bPlay, lcb, params);
        if (v > ndp[b] + TIE_EPS) {
          ndp[b] = v;
          playChoice[b] = k;
        }
      }
    }
    dp = ndp;
  }

  let b = cap;
  let games = 0;
  if (play && playChoice[b] > 0) {
    games = playChoice[b];
    b -= ceilSlots(games * play.muGame) + switchSlots;
  }
  const picks: LabPick[] = [];
  for (let i = lab.length - 1; i >= 0; i--) {
    const m = choices[i][b];
    if (m > 0) {
      picks.push({ cand: lab[i], minutes: m });
      b -= toSlots(m) + switchSlots;
    }
  }
  picks.reverse();

  return { picks, games, value: dp[cap] };
}

function effectiveByLeak(picks: readonly LabPick[]): Partial<Record<Leak, number>> {
  const out: Partial<Record<Leak, number>> = {};
  for (const p of picks) {
    const e = effectiveMinutes(p.minutes, p.cand.tau);
    for (const leak of LEAKS) {
      const share = p.cand.leakShares[leak];
      if (!share) continue;
      out[leak] = (out[leak] ?? 0) + e * share;
    }
  }
  return out;
}

function damped(
  base: readonly LeakStat[],
  consumed: Partial<Record<Leak, number>>,
  params: Params,
): LeakStat[] {
  return base.map((s) => {
    const e = consumed[s.leak] ?? 0;
    if (e <= 0) return s;
    const after = recencySaturationAfter(s.x, e, 0, s.leak, params);
    return { ...s, x: (s.x + after) / 2 };
  });
}

interface FixedPointResult {
  solution: Solution;
  leaks: LeakStat[];

  correction: number;
}

function solveWithSharedHeadroom(
  lab: readonly ActivityCandidate[],
  play: PlayCalib | null,
  budget: number,
  baseLeaks: readonly LeakStat[],
  ctx: Ctx,
  params: Params,
): FixedPointResult {
  let leaks: LeakStat[] = [...baseLeaks];
  let solution = solveBudget(lab, play, budget, leaks, ctx, params);
  const firstValue = solution.value;

  for (let pass = 0; pass < 2; pass++) {
    leaks = damped(baseLeaks, effectiveByLeak(solution.picks), params);
    solution = solveBudget(lab, play, budget, leaks, ctx, params);
  }
  return { solution, leaks, correction: firstValue - solution.value };
}

interface QuantisedPick extends LabPick {

  units: number | null;
}

function unitsFor(cand: ActivityCandidate, minutes: number): number | null {
  if (UNQUANTISED.has(cand.kind)) return 1;
  if (cand.mu <= 0) return null;
  return Math.max(1, Math.round(minutes / cand.mu));
}

function quantise(
  pick: LabPick,
  pool: number,
  leaks: readonly LeakStat[],
  params: Params,
): { pick: QuantisedPick; spent: number } {
  const cand = pick.cand;
  if (UNQUANTISED.has(cand.kind) || cand.mu <= 0) {
    return { pick: { ...pick, units: unitsFor(cand, pick.minutes) }, spent: 0 };
  }
  const hi = Math.max(cand.minBlock, maxMinutesFor(cand, leaks, params));
  let units = Math.max(1, Math.floor(pick.minutes / cand.mu + 1e-9));
  let minutes = units * cand.mu;
  if (minutes < cand.minBlock - 1e-9) {

    const upUnits = Math.ceil(cand.minBlock / cand.mu - 1e-9);
    const upMinutes = upUnits * cand.mu;
    if (upMinutes <= hi + 1e-9 && upMinutes - pick.minutes <= pool + 1e-9) {
      units = upUnits;
      minutes = upMinutes;
    } else {
      return { pick: { ...pick, units }, spent: 0 };
    }
  }
  const upUnits = units + 1;
  const upMinutes = upUnits * cand.mu;
  const extra = upMinutes - pick.minutes;
  if (upMinutes <= hi + 1e-9 && extra <= pool + 1e-9) {
    const gain = V(cand, upMinutes, leaks, params) - V(cand, minutes, leaks, params);
    if (gain > labFloor(params) * (upMinutes - minutes)) {
      units = upUnits;
      minutes = upMinutes;
    }
  }
  return { pick: { ...pick, minutes, units }, spent: minutes - pick.minutes };
}

type Slot = 'warmup' | 'decay' | 'mid' | 'play' | 'postgame' | 'back';

interface Draft {
  cand: ActivityCandidate;
  minutes: number;
  units: number | null;

  part: number;
  parts: number;
  explore: boolean;
  droppable: boolean;
  games: number;
  slot: Slot;

  rank: number;
  expectedElo: number;
}

function blockify(
  picks: readonly QuantisedPick[],
  pool: number,
  params: Params,
  trim: boolean,
): { drafts: Draft[]; pool: number; overflow: boolean } {
  const working = picks.map((p) => ({ ...p }));
  const switchesFor = (): number => working.reduce(
    (a, p) => a + (p.minutes > params.maxBlockMinutes + 1e-9
      ? (Math.ceil(p.minutes / params.maxBlockMinutes - 1e-9) - 1) * params.C_SWITCH
      : 0),
    0,
  );

  const room = Math.max(0, pool);
  let extraSwitches = switchesFor();
  if (extraSwitches > room + 1e-9) {

    if (!trim) return { drafts: [], pool, overflow: true };
    let guard = 0;
    while (extraSwitches > room + 1e-9 && guard++ < 1000) {
      const longest = working
        .filter((p) => p.minutes > Math.max(p.cand.minBlock, params.maxBlockMinutes))
        .sort((a, b) => b.minutes - a.minutes)[0];
      if (!longest) break;
      longest.minutes -= 1;
      if (longest.units != null && longest.cand.mu > 0) {
        longest.units = Math.max(1, Math.floor(longest.minutes / longest.cand.mu + 1e-9));
      }
      extraSwitches = switchesFor();
    }

  }

  const drafts: Draft[] = [];
  for (const p of working) {
    const parts = Math.max(1, Math.ceil(p.minutes / params.maxBlockMinutes - 1e-9));
    const each = p.minutes / parts;
    for (let i = 0; i < parts; i++) {
      drafts.push({
        cand: p.cand,
        minutes: each,
        units: p.units == null ? null : Math.max(1, Math.round(p.units / parts)),
        part: i,
        parts,
        explore: false,
        droppable: !!p.cand.droppable,
        games: 0,
        slot: p.cand.kind === 'review' ? 'decay' : p.cand.droppable ? 'back' : 'mid',
        rank: 0,
        expectedElo: 0,
      });
    }
  }
  return { drafts, pool: pool - extraSwitches, overflow: false };
}

function applyExploration(
  drafts: Draft[],
  unscheduled: readonly ActivityCandidate[],
  N: number,
  leaks: readonly LeakStat[],
  rng: () => number,
  params: Params,
): { drafts: Draft[]; replaced: ActivityCandidate | null } {
  if (N < params.exploreMinN || unscheduled.length === 0) return { drafts, replaced: null };
  const hi = Math.min(params.exploreMaxMinutes, params.exploreMaxShare * N);
  const lo = 6;
  if (hi < lo) return { drafts, replaced: null };

  const swappable = drafts.filter(
    (d) => d.slot === 'mid' && d.parts === 1 && d.minutes >= lo - 1e-9 && d.minutes <= hi + 1e-9,
  );
  if (swappable.length === 0) return { drafts, replaced: null };

  const victim = swappable.reduce((a, b) => (b.expectedElo < a.expectedElo ? b : a));

  let best: ActivityCandidate | null = null;
  let bestMinutes = 0;
  let bestScore = -Infinity;
  for (const cand of unscheduled) {
    if (cand.kind === 'play' || cand.kind === 'warmup') continue;
    if (cand.minBlock > victim.minutes + 1e-9) continue;

    const cap = maxMinutesFor(cand, leaks, params);
    const minutes = Math.min(victim.minutes, cap);
    if (minutes < Math.max(cand.minBlock, lo) - 1e-9) continue;
    const mean = mv0(cand, leaks, params) / lcbFactor(cand.sigmaLog);
    const draw = mean * Math.exp(cand.sigmaLog * normalDraw(rng) - 0.5 * cand.sigmaLog * cand.sigmaLog);
    if (draw > bestScore) {
      bestScore = draw;
      best = cand;
      bestMinutes = minutes;
    }
  }
  if (!best) return { drafts, replaced: null };

  const probe = best as ActivityCandidate;

  const probeMinutes = bestMinutes;
  const out = drafts.map((d) => (d === victim
    ? {
      ...d,
      cand: probe,
      minutes: probeMinutes,
      units: unitsFor(probe, probeMinutes),
      explore: true,
      droppable: false,
      slot: 'mid' as Slot,
    }
    : d));
  return { drafts: out, replaced: victim.cand };
}

function roundMinutes(
  drafts: readonly Draft[],
  N: number,
  params: Params,
  leaks: readonly LeakStat[],
): Draft[] {
  let list = [...drafts];
  while (list.length > 0) {
    const capacity = Math.floor(N - params.C_SWITCH * (list.length - 1) + 1e-9);
    const mins = list.map((d) => Math.max(1, Math.floor(d.minutes + 1e-9)));
    let used = mins.reduce((a, b) => a + b, 0);

    if (used > capacity) {

      const cheapestFirst = list.map((d, i) => ({ i, rank: d.rank })).sort((a, b) => a.rank - b.rank);
      let moved = true;
      while (used > capacity && moved) {
        moved = false;
        for (const { i } of cheapestFirst) {
          if (used <= capacity) break;
          const lowest = list[i].cand.kind === 'play' ? 1 : Math.ceil(list[i].cand.minBlock - 1e-9);
          if (mins[i] > lowest) {
            mins[i] -= 1;
            used -= 1;
            moved = true;
          }
        }
      }
    }
    if (used > capacity) {

      const worst = list.reduce((a, b) => (b.rank < a.rank ? b : a));
      list = list.filter((d) => d !== worst);
      continue;
    }

    const ceilingFor = (d: Draft): number => (d.cand.kind === 'play'
      ? Math.ceil(d.minutes - 1e-9)
      : Math.min(
        Math.ceil(d.minutes - 1e-9),
        Math.max(d.cand.minBlock, Math.min(d.cand.M, maxMinutesFor(d.cand, leaks, params), params.maxBlockMinutes)),
      ));
    const target = Math.min(capacity, Math.round(list.reduce((a, d) => a + d.minutes, 0)));
    const remainders = list.map((d, i) => ({ i, r: d.minutes - mins[i] }))
      .sort((a, b) => b.r - a.r || a.i - b.i);
    for (const { i } of remainders) {
      if (used >= target) break;
      if (mins[i] + 1 > ceilingFor(list[i]) + 1e-9) continue;
      mins[i] += 1;
      used += 1;
    }

    list.forEach((d, i) => { d.minutes = mins[i]; });
    return list;
  }
  return list;
}

function familyOf(d: Draft): string | null {
  if (d.cand.kind === 'review' || d.cand.kind === 'play' || d.cand.kind === 'warmup') return null;
  const leak = d.cand.primaryLeak;
  return leak ? LEAK_FAMILY[leak] : null;
}

function orderDrafts(drafts: readonly Draft[], params: Params): Draft[] {
  const bySlot = (s: Slot): Draft[] => drafts.filter((d) => d.slot === s);
  const byRank = (a: Draft, b: Draft): number =>
    b.rank - a.rank || a.part - b.part || a.cand.id.localeCompare(b.cand.id);

  const out: Draft[] = [];
  out.push(...bySlot('warmup').sort(byRank));
  out.push(...bySlot('decay').sort(byRank));

  const mid = bySlot('mid').sort(byRank);
  const play = bySlot('play').sort(byRank);
  const postgame = bySlot('postgame').sort(byRank);
  const back = bySlot('back').sort(byRank);

  const after: Draft[] = [];
  if (postgame.length > 0) {
    let tail = postgame.reduce((a, d) => a + d.minutes + params.C_SWITCH, 0)
      + back.reduce((a, d) => a + d.minutes + params.C_SWITCH, 0);
    while (tail < params.postGameReviewLeadMinutes && mid.length > 1) {
      const moved = mid.pop() as Draft;
      after.push(moved);
      tail += moved.minutes + params.C_SWITCH;
    }
  }

  while (mid.length > 0) {
    const lastFamily = out.length ? familyOf(out[out.length - 1]) : null;
    let idx = mid.findIndex((d) => familyOf(d) === null || familyOf(d) !== lastFamily);
    if (idx < 0) idx = 0;
    out.push(...mid.splice(idx, 1));
  }

  out.push(...play, ...postgame, ...after, ...back);
  return out;
}

function placeExploration(ordered: Draft[]): Draft[] {
  const idx = ordered.findIndex((d) => d.explore);
  if (idx < 0) return ordered;
  const target = ordered.length >= 4 ? 2 : Math.max(0, ordered.length - 2);
  if (idx === target) return ordered;
  const out = [...ordered];
  const [block] = out.splice(idx, 1);
  out.splice(target, 0, block);
  return out;
}

function creditValue(ordered: readonly Draft[], leaks: readonly LeakStat[], params: Params): void {

  const spent = new Map<ActivityId, { minutes: number; sinceMinutes: number }>();
  for (const d of ordered) {
    if (d.cand.kind === 'play' || d.cand.kind === 'warmup') continue;
    for (const [key, s] of spent) if (key !== d.cand.kind) s.sinceMinutes += d.minutes;
    const state = spent.get(d.cand.kind) ?? { minutes: 0, sinceMinutes: 0 };
    let base = state.minutes;
    if (base > 0 && state.sinceMinutes >= params.tauRefreshGapMinutes) {
      base = Math.max(0, base - params.tauRefreshFraction * d.cand.tau);
    }
    d.expectedElo = round6(
      V(d.cand, base + d.minutes, leaks, params) - V(d.cand, base, leaks, params),
    );
    spent.set(d.cand.kind, { minutes: base + d.minutes, sinceMinutes: 0 });
  }
}

export function explainBlock(block: Block, ctx: Ctx, _params: Params = DEFAULT_PARAMS): string {
  const n = ctx.windowGames;
  const games = block.target.games ?? 0;
  const units = block.units?.n ?? 0;
  const untagged = `${Math.round(ctx.untaggedShare * 100)}%`;

  switch (block.kind) {
    case 'review': {
      if (block.target.gameId) {
        const loss = ctx.targets.freshLosses.find((f) => f.gameId === block.target.gameId);
        const when = (loss?.ageDays ?? 0) < 1.5 ? 'Your latest loss' : `Your loss from ${Math.round(loss?.ageDays ?? 0)} days ago`;
        return `${when} has not been reviewed yet. Reviewing your own game is the one block that covers every `
          + `kind of error, including the ${untagged} of lost win probability that has no tactical motif.`;
      }
      return 'Go through the game you just played while you still remember what you were thinking.';
    }
    case 'safecheck':
      return `${leakFact('DEFENSE', ctx.leaks, n)} ${units} positions from your own games: decide whether the move is safe.`;
    case 'srs':
      return `${units} positions where you went wrong in your own games. Find the move you missed.`
        + `${ctx.srs.timeCriticality < SRS_TIME_CRITICAL_THRESHOLD ? '' : ' Some are due for review today.'}`;
    case 'convert':
      return `${leakFact('CONVERT', ctx.leaks, n)} Play your own winning positions out against the engine.`;
    case 'rookeg':
      return `${leakFact(['ENDGAME_ROOK', 'DEFENSE_EG'], ctx.leaks, n)} Your own rook endgames, played out with every move checked.`;
    case 'recall':
      return `${untagged} of the win probability you give away comes from mistakes with no tactical motif. `
        + `${units} of those positions from your own games, with no hint about the theme.`;
    case 'coach':
      return 'A full game against the engine. It steers play toward themes you are due to work on, then debriefs you on where it caught you out.';
    case 'deepcalc':
      return 'Enter the whole line, your moves and the replies you expect, before any feedback.';
    case 'study':
      return 'The next part of your curriculum.';
    case 'tactics':
      return `${units} rated puzzles on the themes that cost you most in your games.`;
    case 'repertoire':
      return 'Opening lines from your repertoire that are due for review.';
    case 'warmup':
      return `You have not played for ${Math.round(ctx.layoffDays)} days. ${units} easy puzzles first, so your first rated game is not the warm-up.`;
    case 'play':
      return `${games} rated game${games === 1 ? '' : 's'}. Use your time; games sync within about 20 minutes.`;
    default:
      return block.title;
  }
}

export function allocationAssumptions(params: Params = DEFAULT_PARAMS): Assumption[] {
  return [
    {
      param: 'C_SWITCH', value: params.C_SWITCH, basis: 'assumed',
      note: 'Minutes lost starting a block. It is what makes a five minute block a bad idea and '
        + 'what the minimum block sizes are measured against.',
    },
    {
      param: 'maxBlockMinutes', value: params.maxBlockMinutes, basis: 'assumed',
      note: 'A longer block splits and pays another switching charge.',
    },
    {
      param: 'tauRefreshFraction', value: params.tauRefreshFraction, basis: 'assumed',
      note: 'Interleaving other content refreshes a quarter of an activity\'s saturation scale. '
        + 'Nothing in the database supports the size of this credit.',
    },
    {
      param: 'exploreMaxMinutes', value: params.exploreMaxMinutes, basis: 'assumed',
      note: 'One block per session is tested rather than spent. It is the only source of variation '
        + 'in minutes per leak, without which transfer can never be estimated at all.',
    },
    {
      param: 'MV_FLOOR', value: params.MV_FLOOR, basis: 'inferred',
      note: 'An arm runs only while its next minute clears this. Below it the session states the '
        + 'leftover minutes instead of padding.',
    },
  ];
}

export interface AllocateOptions {

  candidates?: readonly ActivityCandidate[];

  rng?: () => number;

  includePlay?: boolean;
}

export function allocate(
  ctx: Ctx,
  N: number,
  params: Params = DEFAULT_PARAMS,
  opts: AllocateOptions = {},
): AllocationResult {
  return runAllocation(ctx, N, params, opts, false);
}

function runAllocation(
  ctx: Ctx,
  N: number,
  params: Params,
  opts: AllocateOptions,
  capped: boolean,
): AllocationResult {
  const budget = Math.max(0, Math.round(N));
  const rng = opts.rng ?? seededRng(ctx.sessionId);
  const emitted = opts.candidates ? [...opts.candidates] : buildCandidates(ctx, params);

  const openToday: Partial<Record<Leak, number>> = {};
  for (const prior of ctx.sessionsToday) {
    if (prior.finishedTs != null) continue;
    for (const leak of LEAKS) {
      const e = prior.effectiveByLeak[leak];
      if (e) openToday[leak] = (openToday[leak] ?? 0) + e;
    }
  }
  const baseLeaks: LeakStat[] = ctx.leaks.map((s) => {
    const e = openToday[s.leak] ?? 0;
    return e > 0 ? { ...s, x: recencySaturationAfter(s.x, e, 0, s.leak, params) } : s;
  });

  const playCand = emitted.find((c) => c.kind === 'play') ?? null;
  const warmupCand = emitted.find((c) => c.kind === 'warmup') ?? null;
  const playCalib: PlayCalib | null = opts.includePlay === false || !playCand ? null : ctx.play;

  const rejected: RejectedCandidate[] = [];
  const lab: ActivityCandidate[] = [];
  for (const cand of emitted) {
    if (cand.kind === 'play' || cand.kind === 'warmup') continue;
    const base = mv0(cand, baseLeaks, params);
    if (!(base > labFloor(params))) {
      rejected.push({ id: cand.id, kind: cand.kind, title: cand.title, mv0: round6(base), reason: 'below-floor' });
      continue;
    }
    if (cand.minBlock + params.C_SWITCH > budget + 1e-9 || maxMinutesFor(cand, baseLeaks, params) < cand.minBlock) {
      rejected.push({ id: cand.id, kind: cand.kind, title: cand.title, mv0: round6(base), reason: 'no-budget' });
      continue;
    }
    lab.push(cand);
  }

  const solveVariant = (withWarmup: boolean, withPostGame: boolean): {
    fp: FixedPointResult; warmupMinutes: number; postGameMinutes: number; total: number;
  } => {
    const warmupMinutes = withWarmup && warmupCand
      ? Math.min(params.warmupCapMinutes, Math.max(warmupCand.minBlock, ACTIVITY_PRIORS.warmup.minBlock))
      : 0;
    const postGameMinutes = withPostGame ? params.postGameReviewMinutes : 0;
    const reserved = (warmupMinutes > 0 ? warmupMinutes + params.C_SWITCH : 0)
      + (postGameMinutes > 0 ? postGameMinutes + params.C_SWITCH : 0);
    const fp = solveWithSharedHeadroom(lab, playCalib, budget - reserved, baseLeaks, ctx, params);
    const games = fp.solution.games;
    const warmValue = warmupMinutes > 0 ? warmupValue(games, ctx.layoffDays, params) : 0;
    const reviewCand = lab.find((c) => c.kind === 'review');
    let postValue = 0;
    if (postGameMinutes > 0) {

      const already = fp.solution.picks.find((p) => p.cand.kind === 'review')?.minutes ?? 0;
      if (reviewCand) {
        const base = Math.max(0, already - params.tauRefreshFraction * reviewCand.tau);
        postValue = V(reviewCand, base + postGameMinutes, fp.leaks, params)
          - V(reviewCand, base, fp.leaks, params);
      }
    }
    const usable = (warmupMinutes > 0 && games === 0) || (postGameMinutes > 0 && games === 0)
      ? -Infinity
      : fp.solution.value + warmValue + postValue;
    return { fp, warmupMinutes, postGameMinutes, total: usable };
  };

  let best = solveVariant(false, false);
  const canWarmup = !!warmupCand && ctx.layoffDays >= 2 && best.fp.solution.games > 0;
  const canPostGame = best.fp.solution.games > 0 && budget >= params.postGameReviewMinN
    && lab.some((c) => c.kind === 'review');
  for (const [w, p] of [[true, false], [false, true], [true, true]] as const) {
    if (w && !canWarmup) continue;
    if (p && !canPostGame) continue;
    const variant = solveVariant(w, p);
    if (variant.total > best.total + TIE_EPS) best = variant;
  }
  if (warmupCand && best.warmupMinutes === 0) {
    rejected.push({
      id: warmupCand.id, kind: 'warmup', title: warmupCand.title, mv0: 0,
      reason: best.fp.solution.games > 0 ? 'outbid' : 'conditional-dropped',
    });
  }

  const leaks = best.fp.leaks;

  const preQuantValue = Number.isFinite(best.total) ? best.total : best.fp.solution.value;

  let pool = budget
    - (best.warmupMinutes > 0 ? best.warmupMinutes + params.C_SWITCH : 0)
    - (best.postGameMinutes > 0 ? best.postGameMinutes + params.C_SWITCH : 0)
    - best.fp.solution.picks.reduce((a, p) => a + p.minutes + params.C_SWITCH, 0)
    - (best.fp.solution.games > 0 ? best.fp.solution.games * ctx.play.muGame + params.C_SWITCH : 0)
    + params.C_SWITCH;
  const quantised: QuantisedPick[] = [];
  for (const pick of best.fp.solution.picks) {
    const q = quantise(pick, Math.max(0, pool), leaks, params);
    pool -= q.spent;
    quantised.push(q.pick);
  }
  for (let round = 0; round < 2 && pool > 0; round++) {
    const remaining = lab.filter((c) => !quantised.some((q) => q.cand.id === c.id));
    if (remaining.length === 0) break;
    const extra = solveBudget(remaining, null, pool - params.C_SWITCH, leaks, ctx, params);
    if (extra.picks.length === 0) break;
    for (const pick of extra.picks) {
      pool -= pick.minutes + params.C_SWITCH;
      const q = quantise(pick, Math.max(0, pool), leaks, params);
      pool -= q.spent;
      quantised.push(q.pick);
    }
  }

  const built = blockify(quantised, pool, params, capped);
  if (built.overflow && !capped) {
    const shorter = emitted.map((c) => (c.kind === 'play' || c.kind === 'warmup'
      ? c
      : { ...c, M: Math.min(c.M, params.maxBlockMinutes) }));
    return runAllocation(ctx, budget, params, { ...opts, candidates: shorter }, true);
  }
  const drafts = built.drafts;
  pool = built.pool;

  if (best.warmupMinutes > 0 && warmupCand) {
    drafts.push({
      cand: warmupCand, minutes: best.warmupMinutes, units: unitsFor(warmupCand, best.warmupMinutes),
      part: 0, parts: 1, explore: false, droppable: false, games: 0, slot: 'warmup',
      rank: Number.POSITIVE_INFINITY, expectedElo: round6(warmupValue(best.fp.solution.games, ctx.layoffDays, params)),
    });
  }
  if (best.fp.solution.games > 0 && playCand) {
    const gamesMinutes = best.fp.solution.games * ctx.play.muGame;
    drafts.push({
      cand: { ...playCand, target: { ...playCand.target, games: best.fp.solution.games } },
      minutes: gamesMinutes,
      units: best.fp.solution.games,
      part: 0, parts: 1, explore: false, droppable: false, games: best.fp.solution.games, slot: 'play',
      rank: playMV(1, ctx.play.survival, ctx.play.bPlay, lcbFactor(ctx.play.sigmaLog), ctx.play.muGame, params),
      expectedElo: round6(playValue(best.fp.solution.games, ctx.play.survival, ctx.play.bPlay, lcbFactor(ctx.play.sigmaLog), params)),
    });
  }
  const reviewCand = lab.find((c) => c.kind === 'review');
  if (best.postGameMinutes > 0 && reviewCand) {
    drafts.push({
      cand: {
        ...reviewCand,
        id: POST_GAME_REVIEW_ID,
        title: 'Review the game you just played',
        target: { leak: reviewCand.primaryLeak, focus: 'last-game' },
        deepLink: '/games',
        valueMultiplier: freshnessMultiplier(0, params),
      },
      minutes: best.postGameMinutes, units: 1, part: 0, parts: 1, explore: false, droppable: false,
      games: 0, slot: 'postgame', rank: 0, expectedElo: 0,
    });
  }

  for (const d of drafts) if (d.rank === 0) d.rank = mv0(d.cand, leaks, params);

  creditValue(drafts, leaks, params);
  const unscheduled = lab.filter((c) => !drafts.some((d) => d.cand.kind === c.kind));
  const explored = applyExploration(drafts, unscheduled, budget, leaks, rng, params);
  if (explored.replaced) {
    rejected.push({
      id: explored.replaced.id, kind: explored.replaced.kind, title: explored.replaced.title,
      mv0: round6(mv0(explored.replaced, leaks, params)), reason: 'outbid',
    });
  }

  let ordered = placeExploration(orderDrafts(explored.drafts, params));
  ordered = roundMinutes(ordered, budget, params, leaks);
  ordered = placeExploration(orderDrafts(ordered, params));
  creditValue(ordered, leaks, params);

  for (const cand of lab) {
    if (ordered.some((d) => d.cand.kind === cand.kind)) continue;
    if (rejected.some((r) => r.id === cand.id)) continue;
    rejected.push({
      id: cand.id, kind: cand.kind, title: cand.title,
      mv0: round6(mv0(cand, leaks, params)), reason: 'outbid',
    });
  }

  const blocks: Block[] = ordered.map((d, pos) => {
    const id = `${ctx.sessionId}-${pos}-${d.cand.kind}`;
    const block: Block = {
      id,
      pos,
      kind: d.cand.kind,
      title: d.parts > 1 ? `${d.cand.title} (${d.part + 1} of ${d.parts})` : d.cand.title,
      leak: d.cand.primaryLeak,
      minutes: d.minutes,
      units: d.units == null ? null : { n: d.units, unit: d.cand.unit },
      target: { ...d.cand.target },

      deepLink: d.cand.deepLink,
      reason: '',
      provenance: d.explore ? 'assumed' : d.cand.provenance,
      expectedElo: round6(d.expectedElo),
      targetP: d.cand.targetP,
      explore: d.explore,
      droppable: d.droppable,
      leakShares: d.cand.leakShares,
      mCapSource: d.cand.mCapSource,
    };

    const synthesised = d.explore || d.cand.kind === 'warmup' || d.cand.id === POST_GAME_REVIEW_ID;
    const base = !synthesised && d.cand.reason ? d.cand.reason : explainBlock(block, ctx, params);
    const tier = ctx.dataTier === 'assumed' && block.leak != null && block.kind !== 'play' && block.kind !== 'warmup'
      ? ' Too few recent games are analysed, so this is your career profile, not your current form.'
      : '';
    block.reason = d.explore
      ? `${base}${tier} One block a session is picked partly to test it, so the plan can learn what works for you.`
      : `${base}${tier}`;
    return block;
  });

  const spentMinutes = blocks.reduce((a, b) => a + b.minutes, 0);
  const switching = blocks.length > 0 ? params.C_SWITCH * (blocks.length - 1) : 0;
  const unallocated = round6(budget - spentMinutes - switching);
  if (unallocated < -1e-9) {
    throw new Error(
      `session allocator overspent the budget: ${spentMinutes} minutes of blocks plus `
      + `${switching} minutes of switching against ${budget} asked for`,
    );
  }
  if (Math.abs(spentMinutes + switching + unallocated - budget) > 1e-9) {
    throw new Error('session allocator failed minute conservation');
  }
  for (const b of blocks) {
    if (!Number.isInteger(b.minutes)) throw new Error(`block ${b.id} has fractional minutes`);
  }

  const unallocatedWhole = Math.floor(unallocated + 1e-9);
  const value = round6(blocks.reduce((a, b) => a + b.expectedElo, 0));
  let unallocatedNote: string | null = null;
  if (unallocated > 0) {

    const left = unallocatedWhole > 0 ? `${unallocatedWhole} minutes` : 'Under a minute';
    unallocatedNote = blocks.length === 0
      ? `Nothing has a target ready right now, so all ${unallocatedWhole} minutes are yours. `
        + 'Play a rated game instead.'
      : `${left} left over. Each block above already has as many minutes as it can use well today, `
        + 'so spend the rest on a rated game.';
  }

  return {
    minutes: budget,
    blocks,
    value,
    unallocatedMinutes: unallocated,
    unallocatedWholeMinutes: unallocatedWhole,
    unallocatedNote,
    quantisationLoss: round6(preQuantValue - value),
    sharedHeadroomCorrection: round6(best.fp.correction),
    rejected: rejected.sort((a, b) => b.mv0 - a.mv0 || a.id.localeCompare(b.id)),
  };
}
