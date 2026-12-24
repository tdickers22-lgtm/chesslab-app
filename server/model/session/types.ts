export type Leak =
  | 'CONVERT'
  | 'DEFENSE'
  | 'DEFENSE_EG'
  | 'ENDGAME_ROOK'
  | 'ATTACK'
  | 'OPENING'
  | 'POSITIONAL';

export const LEAKS: readonly Leak[] = Object.freeze([
  'CONVERT', 'DEFENSE', 'DEFENSE_EG', 'ENDGAME_ROOK', 'ATTACK', 'OPENING', 'POSITIONAL',
] as const);

export const LEAK_FAMILY: Readonly<Record<Leak, string>> = Object.freeze({
  CONVERT: 'convert',
  DEFENSE: 'defense',
  DEFENSE_EG: 'defense',
  ENDGAME_ROOK: 'endgame',
  ATTACK: 'attack',
  OPENING: 'opening',
  POSITIONAL: 'positional',
});

export type LeakShares = Partial<Record<Leak, number>>;

export type Provenance = 'measured' | 'inferred' | 'assumed';

export type DataTier = 'measured' | 'thin' | 'assumed';

export type Arm = 'TRAINING_HEAVY' | 'PLAY_HEAVY';

export type LeakPhase = 'binding' | 'maintenance';

export interface LeakStat {
  leak: Leak;

  L: number;

  se: number;

  x: number;

  cumEffectiveMin: number;
  phase: LeakPhase;

  measuredGames: number;

  windowGames: number;

  sigmaLead: number | null;

  gamesUntilVerdict: number;

  measuredAt: number;
  graduatedAt: number | null;
  relapsedAt: number | null;
}

export type ActivityId =
  | 'review' | 'safecheck' | 'srs' | 'convert' | 'rookeg' | 'recall'
  | 'coach' | 'deepcalc' | 'study' | 'tactics' | 'repertoire'
  | 'warmup' | 'play';

export type Specificity = 'own' | 'generic';

export type MCapSource = 'tau' | 'learned';

export interface ActivityPrior {
  id: ActivityId;

  title: string;
  specificity: Specificity;

  rhoOverride?: number;

  sigmaLog: number;

  tauMinutes: number;

  muMinutes: number;

  unit: string;

  itemsPerTau: number;

  minBlock: number;

  alphaSeed: number;

  leaks: readonly Leak[];

  provenance: Provenance;

  targetP?: number;
}

export interface ActivityCandidate {

  id: string;
  kind: ActivityId;
  title: string;

  leakShares: LeakShares;

  primaryLeak: Leak | null;

  rho: number;
  specificity: Specificity;
  sigmaLog: number;

  tau: number;

  mu: number;
  unit: string;

  muBasis: Provenance;

  minBlock: number;

  M: number;
  mCapSource: MCapSource;

  alpha: number;

  valueMultiplier: number;

  target: BlockTarget;
  deepLink: string;

  reason: string;
  provenance: Provenance;
  targetP: number | null;

  conditional?: 'play';

  droppable?: boolean;

  valueCapElo?: number;
}

export interface BlockTarget {
  leak?: Leak | null;
  themes?: string[];
  courseId?: string;
  lessonId?: string;

  segment?: number;

  gameId?: string;
  drillIds?: string[];

  poolFilter?: string;

  focus?: string;
  targetP?: number;

  games?: number;
}

export interface FreshLoss {
  gameId: string;

  ageDays: number;

  mistakes: number;
  url?: string;
  opponent?: string;
}

export interface DrillTarget {
  gameId: string;

  ply: number;
}

export interface CourseSegment {
  courseId: string;
  courseTitle: string;

  track: string;
  lessonId: string;
  lessonTitle: string;

  index: number;
  kind: 'content' | 'exercises';

  minutes: number;

  rawMinutes: number;

  exercises: number;

  ownShare: number;
  specificity: Specificity;

  leakShares: LeakShares;
}

export interface SurvivalPoint {

  k: number;

  c: number;
}

export interface PlayCalib {

  bPlay: number;

  sigmaLog: number;

  muGame: number;

  maxGames: number;
  survival: readonly SurvivalPoint[];
}

export interface ClockStats {

  flagRate: number;

  scoreGap: number;

  n: number;

  retired: boolean;
}

export interface SrsPool {
  byLeak: Partial<Record<Leak, number>>;

  total: number;

  untaggedCards: number;

  timeCriticality: number;
}

export interface ActivityCalib {
  activity: ActivityId;

  mu: number;
  muPrior: number;

  muN: number;
  muBasis: Provenance;

  alpha: number;

  alphaN: number;

  p70BlockMinutes: number | null;
  nBlocks: number;
}

export interface TransferPosterior {
  activity: ActivityId;
  leak: Leak;
  rhoMean: number;
  rhoSigmaLog: number;
  nCheckpoints: number;

  basis: Provenance;
}

export interface TargetInventory {
  freshLosses: FreshLoss[];

  safecheckQueue: number;

  convertPositions: number;

  convertTargets?: DrillTarget[];

  rookegDrills: number;

  rookegTargets?: DrillTarget[];

  deepcalcPuzzles: number;

  tacticsThemes: string[];

  repertoireLines: number;

  coachThemes: string[];

  courseSegments: CourseSegment[];
}

export interface PriorSession {
  id: string;
  startedTs: number;
  finishedTs: number | null;
  askedMinutes: number;
  realizedMinutes: number;

  effectiveByLeak: Partial<Record<Leak, number>>;

  kinds: ActivityId[];
}

export interface Ctx {

  sessionId: string;

  nowTs: number;

  todayLocal: string;

  ratingNow: number;
  arm: Arm;
  dataTier: DataTier;

  windowGames: number;
  leaks: LeakStat[];

  untaggedShare: number;

  layoffDays: number;
  play: PlayCalib;
  clock: ClockStats;
  srs: SrsPool;
  targets: TargetInventory;
  calib: Partial<Record<ActivityId, ActivityCalib>>;
  transfer: TransferPosterior[];
  sessionsToday: PriorSession[];

  gap?: number;
}

export interface Params {

  kappa: number;

  SCALE: number;

  H: number;

  HByLeak?: Partial<Record<Leak, number>>;

  delta: number;

  RHO_BASE: number;

  rhoReview: number;
  specificityOwn: number;
  specificityGeneric: number;

  C_SWITCH: number;

  MV_FLOOR: number;

  labRelativeFloor: number;

  X_MAX: number;

  lcbQuantile: number;

  TRANSFER_LAG_DAYS: number;

  ELO_LINEARISATION_BOUND: number;

  sigmaLogPrior: number;

  sigmaLogPlay: number;

  sigmaLogCalibrated: number;
  sigmaLogCalibratedBlocks: number;

  bPlay: number;
  muGame: number;
  maxGames: number;

  playTailFrom: number;
  playTailBase: number;
  playTailDecay: number;
  playTailFloor: number;

  wpK: number;
  wpClampCp: number;

  rhoClock: number;
  clockRetireFlagRate: number;

  rhoWarm: number;
  warmupEloPerGame: number;
  warmupCapElo: number;
  warmupCapMinutes: number;

  freshnessAmp: number;
  freshnessHalfLifeDays: number;

  maxBlockMinutes: number;
  tauRefreshFraction: number;
  tauRefreshGapMinutes: number;

  wordsPerMinute: number;
  exerciseMinutes: number;
  exercisesPerChunk: number;
  minSegmentMinutes: number;
  maxSegmentMinutes: number;

  srsPeakR: number;
  srsWidth: number;

  srsDeferStabilityDays: number;

  postGameReviewMinutes: number;
  postGameReviewMinN: number;

  postGameReviewLeadMinutes: number;

  exploreMinN: number;
  exploreMaxShare: number;
  exploreMaxMinutes: number;

  sufficiencyMeasured: number;
  sufficiencyThin: number;
  thinWindowGames: number;
  sigmaLeadMin: number;

  planMinMinutes: number;
  planMaxMinutes: number;

  armMCapFactor: number;

  graduationThreshold: number;
  graduationGames: number;
  plateauSessions: number;
  plateauMinutes: number;
  plateauGames: number;
}

export interface Block {
  id: string;

  pos: number;
  kind: ActivityId;
  title: string;
  leak: Leak | null;

  minutes: number;

  units: { n: number; unit: string } | null;
  target: BlockTarget;
  deepLink: string;
  reason: string;
  provenance: Provenance;

  expectedElo: number;
  targetP: number | null;
  explore: boolean;
  droppable: boolean;

  leakShares: LeakShares;
  mCapSource: MCapSource;
}

export interface Protocol {
  id: string;
  title: string;
  rule: string;

  ceilingElo: number;
  provenance: Provenance;

  retireWhen: string;
}

export interface OneRule {
  leak: Leak;
  text: string;
}

export interface Assumption {
  param: string;
  value: number | string;
  basis: Provenance;

  n?: number;

  loadBearing?: boolean;
  note: string;

  interval?: { lo: number; hi: number };
}

export interface RelativeValue {
  blockId: string;

  share: number;
}

export interface AllocationResult {

  minutes: number;
  blocks: Block[];

  value: number;

  unallocatedMinutes: number;

  unallocatedWholeMinutes: number;

  unallocatedNote: string | null;

  quantisationLoss: number;

  sharedHeadroomCorrection: number;

  rejected: RejectedCandidate[];
}

export interface RejectedCandidate {
  id: string;
  kind: ActivityId;
  title: string;

  mv0: number;
  reason: 'below-floor' | 'outbid' | 'no-budget' | 'conditional-dropped';
}

export interface PlanResult extends AllocationResult {
  id?: string;
  date?: string;
  arm: Arm;
  startedTs?: number;
  protocols: Protocol[];
  oneRule: OneRule;
  relativeValue: RelativeValue[];
  assumptions: Assumption[];
  dataTier: DataTier;
  windowGames: number;
  untaggedShare: number;

  planHash: string;

  counterfactual: { label: string; scale: number; blocks: Block[] };
}

export interface SessionRow {
  id: string;

  date: string;
  arm: Arm;
  started_ts: number;
  finished_ts: number | null;
  asked_minutes: number;

  plan_json: string;

  params_json: string;
  plan_hash: string;

  parent_id: string | null;
  realized_minutes: number | null;

  credited_elo: number | null;
  one_rule: string | null;
  data_tier: DataTier;
  window_games: number;

  quantisation_loss: number;
  shared_headroom_correction: number;
  unallocated_minutes: number;

  escalated: number;
  note: string | null;
}

export interface BlockRow {
  id: string;
  session_id: string;
  pos: number;
  kind: ActivityId;
  leak: Leak | null;

  target_json: string;
  deep_link: string;
  reason: string;
  provenance: Provenance;
  planned_minutes: number;
  planned_units: number | null;
  target_p: number | null;
  expected_elo: number;

  explore: number;
  droppable: number;
  started_ts: number | null;
  ended_ts: number | null;
  realized_minutes: number | null;
  units_done: number | null;
  status: BlockStatus | null;

  outcome_json: string | null;
}

export type BlockStatus = 'done' | 'partial' | 'skipped' | 'abandoned' | 'dropped' | 'unreached';

export interface DebriefRow {
  session_id: string;
  one_rule: string;
  answer: 'held' | 'slipped' | 'forgot';
  note: string | null;
  ts: number;
}

export interface LessonInput {
  id: string;
  title?: string;

  content?: string;
  exercises?: Array<{

    source?: string;
    kind?: string;
    themes?: string[];
    [k: string]: unknown;
  }>;
  themes?: string[];

  estMinutes?: number;
}

export interface CourseInput {
  id: string;
  title?: string;
  track?: string;
  category?: string;
  tier?: number;
}

export interface LessonSegment {
  index: number;
  kind: 'content' | 'exercises';

  minutes: number;

  rawMinutes: number;

  exercises: number;

  exerciseOffset: number;

  ownShare: number;
  specificity: Specificity;
}
