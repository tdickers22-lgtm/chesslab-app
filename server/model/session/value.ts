import type {
  ActivityCandidate, ActivityId, ActivityPrior, Assumption, CourseInput, Leak, LeakShares,
  LeakStat, LessonInput, LessonSegment, Params, Specificity, SurvivalPoint,
} from './types';
import { LEAKS } from './types';

export const LCB_Z25 = -0.6745;

export const SCALE_IDENTITY = 400 / (Math.LN10 * 0.25);

export const LEAK_INVENTORY_SNAPSHOT: Readonly<Record<Leak, number>> = Object.freeze({
  CONVERT: 0.1586,
  DEFENSE: 0.2077,
  DEFENSE_EG: 0.0639,
  ENDGAME_ROOK: 0.0668,
  ATTACK: 0.0525,
  OPENING: 0.0829,
  POSITIONAL: 0.1116,
});

export const DEFAULT_PARAMS: Readonly<Params> = Object.freeze({
  kappa: 0.5,
  SCALE: 694,
  H: 900,
  delta: Math.pow(0.5, 1 / 120),
  RHO_BASE: 0.25,
  rhoReview: 0.10,
  specificityOwn: 1.0,
  specificityGeneric: 0.6,
  C_SWITCH: 1.5,
  MV_FLOOR: 0.0020,
  labRelativeFloor: 0.10,
  X_MAX: 0.5,
  lcbQuantile: 0.25,
  TRANSFER_LAG_DAYS: 14,
  ELO_LINEARISATION_BOUND: 40,

  sigmaLogPrior: 0.90,
  sigmaLogPlay: 0.36,
  sigmaLogCalibrated: 0.25,
  sigmaLogCalibratedBlocks: 30,

  bPlay: 0.233,
  muGame: 11.3,
  maxGames: 20,
  playTailFrom: 20,
  playTailBase: 0.079,
  playTailDecay: 0.93,
  playTailFloor: 0.02,

  wpK: 0.00368,
  wpClampCp: 1500,

  rhoClock: 0.35,
  clockRetireFlagRate: 0.05,

  rhoWarm: 0.5,
  warmupEloPerGame: 16,
  warmupCapElo: 3,
  warmupCapMinutes: 12,

  freshnessAmp: 0.6,
  freshnessHalfLifeDays: 2,

  maxBlockMinutes: 25,
  tauRefreshFraction: 0.25,
  tauRefreshGapMinutes: 20,

  wordsPerMinute: 180,
  exerciseMinutes: 1.2,
  exercisesPerChunk: 4,
  minSegmentMinutes: 5,
  maxSegmentMinutes: 25,

  srsPeakR: 0.9,
  srsWidth: 0.35,
  srsDeferStabilityDays: 2.31,

  postGameReviewMinutes: 10,
  postGameReviewMinN: 75,
  postGameReviewLeadMinutes: 15,

  exploreMinN: 45,
  exploreMaxShare: 0.10,
  exploreMaxMinutes: 15,

  sufficiencyMeasured: 60,
  sufficiencyThin: 30,
  thinWindowGames: 400,
  sigmaLeadMin: 1.0,

  planMinMinutes: 10,
  planMaxMinutes: 300,

  armMCapFactor: 0.5,

  graduationThreshold: 1.0,
  graduationGames: 20,
  plateauSessions: 8,
  plateauMinutes: 20,
  plateauGames: 60,
});

export const ACTIVITY_PRIORS: Readonly<Record<ActivityId, ActivityPrior>> = Object.freeze({
  review: {
    id: 'review', title: 'Review your last loss', specificity: 'own', rhoOverride: 0.10,
    sigmaLog: 0.90, tauMinutes: 10, muMinutes: 8, unit: 'game', itemsPerTau: 10 / 8,
    minBlock: 5, alphaSeed: 0.88, leaks: LEAKS, provenance: 'measured',
  },
  safecheck: {
    id: 'safecheck', title: 'Is It Safe?', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 20, muMinutes: 0.60, unit: 'items', itemsPerTau: 20 / 0.60,
    minBlock: 6, alphaSeed: 0.88, leaks: ['DEFENSE', 'DEFENSE_EG'], provenance: 'measured',
    targetP: 0.75,
  },
  srs: {
    id: 'srs', title: 'Mistake review', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 18, muMinutes: 0.55, unit: 'cards', itemsPerTau: 18 / 0.55,
    minBlock: 6, alphaSeed: 0.70, leaks: ['DEFENSE', 'DEFENSE_EG'], provenance: 'measured',
    targetP: 0.75,
  },
  convert: {
    id: 'convert', title: 'Convert a winning position', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 22, muMinutes: 4.0, unit: 'drills', itemsPerTau: 22 / 4,
    minBlock: 6, alphaSeed: 0.88, leaks: ['CONVERT'], provenance: 'measured',
  },
  rookeg: {
    id: 'rookeg', title: 'Rook endgames from your games', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 18, muMinutes: 4.0, unit: 'drills', itemsPerTau: 18 / 4,
    minBlock: 6, alphaSeed: 0.88, leaks: ['ENDGAME_ROOK', 'DEFENSE_EG'], provenance: 'measured',
  },
  recall: {
    id: 'recall', title: 'Untagged-mistake recall', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 18, muMinutes: 0.55, unit: 'cards', itemsPerTau: 18 / 0.55,
    minBlock: 6, alphaSeed: 0.70, leaks: ['POSITIONAL'], provenance: 'measured',
    targetP: 0.75,
  },
  coach: {
    id: 'coach', title: 'Sparring game', specificity: 'own',
    sigmaLog: 0.90, tauMinutes: 25, muMinutes: 25, unit: 'game', itemsPerTau: 1,
    minBlock: 12, alphaSeed: 0.40, leaks: ['DEFENSE'], provenance: 'measured',
  },
  deepcalc: {
    id: 'deepcalc', title: 'Commit the whole line', specificity: 'generic',

    sigmaLog: 0.90, tauMinutes: 18, muMinutes: 3.0, unit: 'puzzles', itemsPerTau: 6,
    minBlock: 6, alphaSeed: 0.88, leaks: ['DEFENSE', 'ATTACK'], provenance: 'assumed',
    targetP: 0.75,
  },
  study: {

    id: 'study', title: 'Course lesson', specificity: 'generic',
    sigmaLog: 0.90, tauMinutes: 30, muMinutes: 5, unit: 'segment', itemsPerTau: 6,
    minBlock: 5, alphaSeed: 0.88, leaks: ['POSITIONAL'], provenance: 'assumed',
  },
  tactics: {
    id: 'tactics', title: 'Motif puzzles', specificity: 'generic',

    sigmaLog: 0.90, tauMinutes: 16, muMinutes: 0.53, unit: 'puzzles', itemsPerTau: 16 / 0.53,
    minBlock: 6, alphaSeed: 0.88, leaks: ['ATTACK', 'DEFENSE'], provenance: 'measured',
    targetP: 0.75,
  },
  repertoire: {
    id: 'repertoire', title: 'Opening lines', specificity: 'generic',
    sigmaLog: 0.90, tauMinutes: 15, muMinutes: 1.0, unit: 'lines', itemsPerTau: 15,
    minBlock: 6, alphaSeed: 0.50, leaks: ['OPENING'], provenance: 'assumed',
  },
  warmup: {
    id: 'warmup', title: 'Warm up', specificity: 'generic',
    sigmaLog: 0.90, tauMinutes: 12, muMinutes: 0.53, unit: 'puzzles', itemsPerTau: 12 / 0.53,
    minBlock: 6, alphaSeed: 0.88, leaks: [], provenance: 'measured',
    targetP: 0.90,
  },
  play: {
    id: 'play', title: 'Rated games', specificity: 'own',

    sigmaLog: 0.36, tauMinutes: 0, muMinutes: 11.3, unit: 'games', itemsPerTau: 0,
    minBlock: 1, alphaSeed: 0.88, leaks: [], provenance: 'measured',
  },
});

export const LEAK_PHRASE: Readonly<Record<Leak, string>> = Object.freeze({
  DEFENSE: 'Moves that let your opponent land a tactic',
  DEFENSE_EG: 'Moves that let a tactic land in a rook endgame',
  CONVERT: 'Winning positions you let slip',
  ENDGAME_ROOK: 'Rook-endgame mistakes',
  ATTACK: 'Tactics of your own that you missed',
  OPENING: 'Opening mistakes',
  POSITIONAL: 'Mistakes with no tactical motif',
});

export function leakFact(leak: Leak | readonly Leak[] | null, leaks: readonly LeakStat[], windowGames: number): string {
  const total = leaks.reduce((sum, l) => sum + Math.max(0, l.L), 0);
  if (!(total > 0) || leak == null) return '';
  if (typeof leak !== 'string') {
    const L = leaks.filter((l) => leak.includes(l.leak)).reduce((sum, l) => sum + Math.max(0, l.L), 0);
    if (!(L > 0)) return '';
    const subject = leak.includes('ENDGAME_ROOK') ? 'Mistakes in rook endgames' : leak.map((l) => LEAK_PHRASE[l]).join(' and ');
    return `${subject} account for ${Math.round((L / total) * 100)}% of the win probability you give away.`;
  }
  const stat = leaks.find((l) => l.leak === leak);
  if (!stat || !(stat.L > 0)) return '';
  const share = Math.round((stat.L / total) * 100);
  const rank = [...leaks].sort((a, b) => b.L - a.L).findIndex((l) => l.leak === leak);
  const rankText = rank === 0 ? ', more than anything else' : rank === 1 ? ', the second-largest share' : '';
  return `${LEAK_PHRASE[stat.leak]} account for ${share}% of the win probability you give away${rankText}. `
    + `They show up in ${stat.measuredGames} of your last ${windowGames} analysed games.`;
}

export function themeList(themes: readonly string[]): string {
  const names = themes.map((t) => t.replace(/^allowed:/, '').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase());
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

export function allocatorWp(cp: number, params: Params = DEFAULT_PARAMS): number {
  const e = Math.max(-params.wpClampCp, Math.min(params.wpClampCp, cp));
  return 1 / (1 + Math.exp(-params.wpK * e));
}

export const wp = allocatorWp;

export function eloFromScore(ds: number, params: Params = DEFAULT_PARAMS): number {
  return params.SCALE * ds;
}

export function lcbFactor(sigmaLog: number): number {
  return Math.exp(LCB_Z25 * sigmaLog);
}

export function lognormalInterval(sigmaLog: number, z = 1.645): { lo: number; hi: number } {
  return { lo: Math.exp(-z * sigmaLog), hi: Math.exp(z * sigmaLog) };
}

export function rhoFor(
  prior: Pick<ActivityPrior, 'specificity' | 'rhoOverride'> & Partial<Pick<ActivityPrior, 'id'>>,
  params: Params = DEFAULT_PARAMS,
): number {
  if (prior.rhoOverride != null) {
    return prior.id === 'review' ? params.rhoReview : prior.rhoOverride;
  }
  return params.RHO_BASE * specificityValue(prior.specificity, params);
}

export function specificityValue(s: Specificity, params: Params = DEFAULT_PARAMS): number {
  return s === 'own' ? params.specificityOwn : params.specificityGeneric;
}

export function hFor(leak: Leak, params: Params = DEFAULT_PARAMS): number {
  return params.HByLeak?.[leak] ?? params.H;
}

export function leakMap(leaks: readonly LeakStat[]): Map<Leak, LeakStat> {
  return new Map(leaks.map((l) => [l.leak, l]));
}

export type ValueInput =
  Pick<ActivityCandidate, 'rho' | 'alpha' | 'tau' | 'sigmaLog' | 'leakShares'>
  & { valueMultiplier?: number };

export function ceilingElo(
  a: Pick<ValueInput, 'rho'>,
  leakShares: LeakShares,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  const byLeak = leakMap(leaks);
  let sum = 0;
  for (const leak of LEAKS) {
    const share = leakShares[leak];
    if (!share) continue;
    const stat = byLeak.get(leak);
    if (!stat) continue;
    const x = Math.min(params.X_MAX, Math.max(0, stat.x));
    sum += params.SCALE * params.kappa * a.rho * stat.L * (1 - x);
  }
  return sum;
}

export function ceilingRate(
  a: Pick<ValueInput, 'rho'>,
  leakShares: LeakShares,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  const byLeak = leakMap(leaks);
  let sum = 0;
  for (const leak of LEAKS) {
    const share = leakShares[leak];
    if (!share) continue;
    const stat = byLeak.get(leak);
    if (!stat) continue;
    const x = Math.min(params.X_MAX, Math.max(0, stat.x));
    sum += (params.SCALE * params.kappa * a.rho * stat.L * (1 - x)) / hFor(leak, params);
  }
  return sum;
}

export function tauFor(mu: number, K: number): number {
  return mu * K;
}

export function effectiveMinutes(m: number, tau: number): number {
  if (tau <= 0 || m <= 0) return 0;
  return tau * (1 - Math.exp(-m / tau));
}

export function MV(
  cand: ValueInput,
  m: number,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  if (cand.tau <= 0) return 0;
  const rate = ceilingRate(cand, cand.leakShares, leaks, params);
  return cand.alpha * lcbFactor(cand.sigmaLog) * (cand.valueMultiplier ?? 1)
    * rate * Math.exp(-m / cand.tau);
}

export function mv0(
  cand: ValueInput,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  return MV(cand, 0, leaks, params);
}

export function withRelativeLabFloor(
  params: Params,
  candidates: readonly (ValueInput & { kind: string })[],
  leaks: readonly LeakStat[],
): Params {
  const best = candidates
    .filter((c) => c.kind !== 'play' && c.kind !== 'warmup')
    .reduce((m, c) => Math.max(m, mv0(c, leaks, params)), 0);
  if (!(best > 0) || !(params.kappa > 0)) return params;
  return { ...params, MV_FLOOR: params.labRelativeFloor * best * (DEFAULT_PARAMS.kappa / params.kappa) };
}

export function V(
  cand: ValueInput,
  m: number,
  leaks: readonly LeakStat[],
  params: Params = DEFAULT_PARAMS,
): number {
  if (cand.tau <= 0 || m <= 0) return 0;
  const rate = ceilingRate(cand, cand.leakShares, leaks, params);
  return cand.alpha * lcbFactor(cand.sigmaLog) * (cand.valueMultiplier ?? 1)
    * rate * effectiveMinutes(m, cand.tau);
}

export const SURVIVAL_SNAPSHOT: readonly SurvivalPoint[] = Object.freeze([
  { k: 1, c: 1.000 }, { k: 2, c: 0.768 }, { k: 3, c: 0.626 }, { k: 4, c: 0.489 },
  { k: 5, c: 0.395 }, { k: 6, c: 0.337 }, { k: 7, c: 0.258 }, { k: 8, c: 0.216 },
  { k: 10, c: 0.163 }, { k: 12, c: 0.147 }, { k: 15, c: 0.116 }, { k: 20, c: 0.079 },
]);

export function survivalAt(
  k: number,
  survival: readonly SurvivalPoint[],
  params: Params = DEFAULT_PARAMS,
): number {
  if (k <= 0) return 0;

  const pts = survival.length ? survival : SURVIVAL_SNAPSHOT;
  let anchor: SurvivalPoint | null = null;
  let above: SurvivalPoint | null = null;
  for (const p of pts) {
    if (p.k === k) return p.c;
    if (p.k < k && (!anchor || p.k > anchor.k)) anchor = p;
    if (p.k > k && (!above || p.k < above.k)) above = p;
  }

  if (!anchor) return 1;

  if (above) {
    const t = (k - anchor.k) / (above.k - anchor.k);
    return anchor.c + t * (above.c - anchor.c);
  }

  const tail = anchor.c * Math.pow(params.playTailDecay, k - anchor.k);
  return Math.max(params.playTailFloor, Math.min(anchor.c, tail));
}

export function playMV(
  k: number,
  survival: readonly SurvivalPoint[],
  bPlay: number,
  lcb: number,
  muGame: number,
  params: Params = DEFAULT_PARAMS,
): number {
  if (k <= 0 || muGame <= 0) return 0;
  return (bPlay * survivalAt(k, survival, params) * lcb) / muGame;
}

export function playValue(
  k: number,
  survival: readonly SurvivalPoint[],
  bPlay: number,
  lcb: number,
  params: Params = DEFAULT_PARAMS,
): number {
  let sum = 0;
  for (let i = 1; i <= Math.floor(k); i++) sum += bPlay * survivalAt(i, survival, params) * lcb;
  return sum;
}

export function rustDeficit(layoffDays: number): number {
  if (layoffDays < 1) return 0;
  if (layoffDays < 3) return 0.026;
  if (layoffDays < 7) return 0.105;
  return 0.157;
}

export function warmupValue(
  gamesScheduled: number,
  layoffDays: number,
  params: Params = DEFAULT_PARAMS,
): number {
  if (gamesScheduled <= 0) return 0;
  const raw = params.warmupEloPerGame * gamesScheduled * rustDeficit(layoffDays) * params.rhoWarm;
  return Math.min(params.warmupCapElo, raw);
}

export function clockCeilingElo(
  flagRate: number,
  scoreGap: number,
  params: Params = DEFAULT_PARAMS,
): number {
  return params.SCALE * flagRate * scoreGap * params.rhoClock;
}

export function freshnessMultiplier(ageDays: number, params: Params = DEFAULT_PARAMS): number {
  return 1 + params.freshnessAmp * Math.pow(2, -Math.max(0, ageDays) / params.freshnessHalfLifeDays);
}

export function targetOffset(P: number): number {
  const p = Math.min(1 - 1e-9, Math.max(1e-9, P));
  return 400 * Math.log10(p / (1 - p));
}

export const SRS_TIME_CRITICAL_THRESHOLD = 0.01;

export function srsRetrievability(stability: number, elapsedDays: number): number {
  if (stability <= 0) return 0;
  return 1 / (1 + Math.max(0, elapsedDays) / (9 * stability));
}

export function srsValueMultiplier(R: number, params: Params = DEFAULT_PARAMS): number {
  const z = (R - params.srsPeakR) / params.srsWidth;
  return 0.5 + 0.5 * Math.exp(-(z * z));
}

export function srsDeferCost(
  R: number,
  days: number,
  stability: number = DEFAULT_PARAMS.srsDeferStabilityDays,
  params: Params = DEFAULT_PARAMS,
): number {
  if (days <= 0 || R <= 0 || R >= 1 || stability <= 0) return 0;
  const nine = 9 * stability;
  const elapsed = nine * (1 - R) / R;
  const later = srsRetrievability(stability, elapsed + days);
  return srsValueMultiplier(R, params) - srsValueMultiplier(later, params);
}

export function recencySaturationAfter(
  x: number,
  effectiveMin: number,
  days: number,
  leak: Leak,
  params: Params = DEFAULT_PARAMS,
): number {
  const x0 = Math.max(0, x);
  const decayed = x0 * Math.pow(params.delta, Math.max(0, days));

  const added = (1 - x0) * (1 - Math.exp(-Math.max(0, effectiveMin) / hFor(leak, params)));
  return Math.min(params.X_MAX, decayed + added);
}

export function lessonWordCount(content: string | undefined): number {
  if (!content) return 0;
  const t = content.trim();
  return t ? t.split(/\s+/).length : 0;
}

export function derivedLessonMinutes(
  lesson: LessonInput,
  params: Params = DEFAULT_PARAMS,
): number {
  const words = lessonWordCount(lesson.content);
  const nEx = lesson.exercises?.length ?? 0;
  return words / params.wordsPerMinute + params.exerciseMinutes * nEx;
}

function isOwnSourced(ex: { source?: string; kind?: string }): boolean {
  return ex.source === 'mistake' || ex.kind === 'mistake';
}

export function lessonSegments(
  lesson: LessonInput,
  params: Params = DEFAULT_PARAMS,
): LessonSegment[] {
  const out: LessonSegment[] = [];
  const clamp = (m: number): number =>
    Math.min(params.maxSegmentMinutes, Math.max(params.minSegmentMinutes, m));

  const contentMinutes = lessonWordCount(lesson.content) / params.wordsPerMinute;
  if (contentMinutes > 0) {
    const parts = Math.max(1, Math.ceil(contentMinutes / params.maxSegmentMinutes));
    const each = contentMinutes / parts;
    for (let i = 0; i < parts; i++) {
      out.push({
        index: out.length, kind: 'content', minutes: clamp(each), rawMinutes: each,
        exercises: 0, exerciseOffset: 0, ownShare: 0, specificity: 'generic',
      });
    }
  }

  const exercises = lesson.exercises ?? [];
  for (let off = 0; off < exercises.length; off += params.exercisesPerChunk) {
    const chunk = exercises.slice(off, off + params.exercisesPerChunk);
    const raw = params.exerciseMinutes * chunk.length;
    const own = chunk.filter(isOwnSourced).length / chunk.length;
    out.push({
      index: out.length, kind: 'exercises', minutes: clamp(raw), rawMinutes: raw,
      exercises: chunk.length, exerciseOffset: off,
      ownShare: own,

      specificity: own > 0.5 ? 'own' : 'generic',
    });
  }

  return out;
}

const LESSON_LEAK_PATTERNS: ReadonlyArray<{ leak: Leak; re: RegExp }> = Object.freeze([
  { leak: 'ENDGAME_ROOK', re: /rook-?endgames?|queen-?rook-?endgames?|endgames?-rook/ },
  { leak: 'CONVERT', re: /conversion|convert(ing)?|technique|donothurry|do-not-hurry|winning/ },
  { leak: 'DEFENSE', re: /defen[cs]|prophyla|safe-?check|^allowed:|blunder|hanging/ },
  { leak: 'OPENING', re: /opening|repertoire/ },
  { leak: 'ATTACK', re: /attack|combination|motif|tactic/ },
]);

function leakForToken(token: string): Leak | null {
  const t = token.toLowerCase();
  for (const { leak, re } of LESSON_LEAK_PATTERNS) if (re.test(t)) return leak;
  return null;
}

export function normaliseLeakShares(raw: LeakShares): LeakShares {
  let total = 0;
  for (const leak of LEAKS) total += raw[leak] ?? 0;
  if (total <= 0) return {};
  const out: LeakShares = {};
  for (const leak of LEAKS) {
    const v = raw[leak] ?? 0;
    if (v > 0) out[leak] = v / total;
  }
  return out;
}

export function leakSharesForLesson(
  course: CourseInput,
  lesson: LessonInput,
): Record<Leak, number> {
  const votes: LeakShares = {};
  const add = (leak: Leak | null, w: number): void => {
    if (leak) votes[leak] = (votes[leak] ?? 0) + w;
  };

  for (const theme of lesson.themes ?? []) add(leakForToken(theme), 1);

  add(leakForToken(lesson.id ?? ''), 1);
  add(leakForToken(course.id ?? ''), 1);
  add(leakForToken(course.track ?? ''), 0.5);

  if (votes.ENDGAME_ROOK) votes.DEFENSE_EG = (votes.DEFENSE_EG ?? 0) + votes.ENDGAME_ROOK / 2;

  const shares = normaliseLeakShares(votes);
  const out = {} as Record<Leak, number>;
  for (const leak of LEAKS) out[leak] = shares[leak] ?? 0;
  if (!Object.values(out).some((v) => v > 0)) out.POSITIONAL = 1;
  return out;
}

export function paramAssumptions(params: Params = DEFAULT_PARAMS): Assumption[] {
  const prior = lognormalInterval(params.sigmaLogPrior);
  return [
    {
      param: 'kappa', value: params.kappa, basis: 'assumed',
      note: 'Score gained per unit of win probability not lost. Permanently assumed: '
        + 'eliminating all 0.744 WP/game of his own error would be +330 Elo, 54 points above '
        + 'his measured peak of 1934. That is the honest reach of the whole model.',
      interval: prior,
    },
    {
      param: 'SCALE', value: params.SCALE, basis: 'measured',
      note: '400/(ln10*0.25) Elo per unit of score at s=0.5. An identity, first order, '
        + `valid to about +/-${params.ELO_LINEARISATION_BOUND} Elo per horizon.`,
    },
    {
      param: 'H', value: params.H, basis: 'assumed', loadBearing: true,
      note: 'Effective minutes that saturate one leak. Nothing in the database supports a '
        + 'value; with RHO_BASE it decides most of the plan.',
      interval: prior,
    },
    {
      param: 'RHO_BASE', value: params.RHO_BASE, basis: 'assumed', loadBearing: true,
      note: 'The single transfer knob. Whether lab work moves your rating is not measured. '
        + 'Our own scorecard shows no signal yet (r = -0.05 and -0.13). Expect six-plus months '
        + 'of consistent sessions before that question has an answer.',
      interval: prior,
    },
    {
      param: 'delta', value: params.delta, basis: 'assumed',
      note: 'Daily decay of recency saturation, a 4-month half-life.',
    },
    {
      param: 'specificityOwn', value: params.specificityOwn, basis: 'assumed',
      note: 'Content drawn from his own positions has no position-distribution transfer gap.',
    },
    {
      param: 'specificityGeneric', value: params.specificityGeneric, basis: 'assumed',
      note: 'Generic content must additionally transfer across position distributions.',
    },
    {
      param: 'C_SWITCH', value: params.C_SWITCH, basis: 'assumed',
      note: 'Minutes lost starting any block.',
    },
    {
      param: 'MV_FLOOR', value: params.MV_FLOOR, basis: 'inferred',
      note: '30 minutes below this buys under 0.06 Elo, inside the noise of one game.',
    },
    {
      param: 'X_MAX', value: params.X_MAX, basis: 'assumed',
      note: 'Cap on recency saturation. It is a rotation device, never progress.',
    },
    {
      param: 'bPlay', value: params.bPlay, basis: 'measured', n: 42,
      note: 'Elo per rated game. Monthly regression slope 0.288 (r 0.525, t 3.90, n 42 months) '
        + 'shrunk against a N(0, 0.15^2) prior for the motivation confound. Survives dropping '
        + 'the dominant month.',
      interval: lognormalInterval(params.sigmaLogPlay),
    },
    {
      param: 'muGame', value: params.muGame, basis: 'measured', n: 565,
      note: 'Wall clock minutes per rated game, from clock_stats.',
    },
    {
      param: 'rhoClock', value: params.rhoClock, basis: 'assumed',
      note: 'Transfer of the clock protocol. The 0.5 factor is folded in here exactly once.',
      interval: prior,
    },
    {
      param: 'rhoWarm', value: params.rhoWarm, basis: 'assumed',
      note: `A warmup recovers half the layoff deficit, capped at ${params.warmupCapElo} Elo `
        + 'because the long-gap buckets rest on 33 and 21 games.',
      interval: prior,
    },
    {
      param: 'srsDeferStabilityDays', value: params.srsDeferStabilityDays, basis: 'measured', n: 67,
      note: 'Median FSRS stability of his ever-reviewed cards. The other 16,536 cards have '
        + 'never been reviewed and are due only because they were minted due.',
    },
    {
      param: 'wordsPerMinute', value: params.wordsPerMinute, basis: 'assumed',
      note: 'Reading rate used to derive lesson minutes instead of trusting estMinutes.',
    },
    {
      param: 'exerciseMinutes', value: params.exerciseMinutes, basis: 'assumed',
      note: 'Minutes per course exercise.',
    },
    {
      param: 'lcbQuantile', value: params.lcbQuantile, basis: 'inferred',
      note: 'Allocate at the 25th percentile of the transfer posterior, not at its mean.',
    },
    {
      param: 'TRANSFER_LAG_DAYS', value: params.TRANSFER_LAG_DAYS, basis: 'assumed',
      note: 'A checkpoint\'s effective minutes are matched to the NEXT checkpoint\'s measurement.',
    },
  ];
}
