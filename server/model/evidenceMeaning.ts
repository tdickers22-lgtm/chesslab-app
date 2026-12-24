import {
  PHASES, THINK_BUCKETS, OPENINGS, ENDGAME_TAGS, openingId, isEvidenceKey,
  type Phase, type ThinkBucket,
} from './evidenceKeys';
import { MEASURED_VICTIM_TAGS, isMeasuredTag, CONVERT_CP, DECIDED_CP, ONLY_MOVE_GAP } from './evidence';

export type RuleScope = 'segment' | 'clause' | 'before' | 'rest' | 'after' | 'sentence';

export type MeaningRule =
  | { id: string; kind: 'forbid'; scope: RuleScope; pattern: RegExp; reason: string }
  | { id: string; kind: 'require'; scope: RuleScope; pattern: RegExp; reason: string }
  | { id: string; kind: 'unless'; scope: RuleScope; pattern: RegExp; unless: RegExp; unlessScope?: RuleScope; reason: string }
  | { id: string; kind: 'extreme'; among: string[]; high: RegExp; low: RegExp; reason: string }
  | { id: string; kind: 'sign'; above1: RegExp; below1: RegExp; reason: string };

export interface Threshold {
  value: number;
  as: 'lead' | 'seconds' | 'points' | 'pawns' | 'move' | 'base';
}

export interface MetricMeaning {
  key: string;

  family: string;

  label: string;

  definition: string;

  unit: string;

  direction: string;

  nOf: string;

  caveat?: string;

  topics: string[];

  thresholds: Threshold[];

  clockWords?: boolean;

  evalWords?: boolean;

  motifWords?: readonly string[];
  rules: MeaningRule[];
}

const LOSS_WORD = /\blos(?:t|e|es|ing)\b|\blosses\b|\bdefeats?\b/i;

const LOST_ON_TIME_WORD = /\blos(?:t|e|es|ing)\b|\blosses\b|\bdefeats?\b|\bflagged\b|\bran\s+out\s+of\s+time\b|\btimed\s+out\b/i;

const WON_RESULT = /\bwon\b|\bwins?\b|\bconver(?:t|ts|ted|ting|sion)\b|\bvictor(?:y|ies)\b/i;

const NOT_KEPT = new RegExp(`${LOSS_WORD.source}|\\bslip(?:s|ped|ping)?\\b|\\bthr(?:ew|ow|ows|owing|own)\\s+(?:\\w+\\s+)?away\\b|\\bbl(?:ew|ow|ows|owing|own)\\b|\\b(?:got|get|gets|getting)\\s+away\\b|\\bgave\\s+away\\b|\\bsquander\\w*|\\bspoil\\w*|\\bfritter\\w*|\\bfailed\\b|\\bdropped\\b`, 'i');
const DRAW_WORD = /\bdr[ae]w(?:s|n)?\b|\bdrawing\b|\bhalf\s+(?:a\s+)?points?\b/i;
const TIME_WORD = /\bon\s+time\b|\btime(?:out|d\s+out)?\b|\bclock\b|\bflag(?:ged)?\b/i;
const TROUBLE_WORD = /\btime\s+(?:trouble|pressure|scrambles?)\b|\blow\s+on\s+time\b|\bshort\s+of\s+time\b/i;
const OUTSIDE_TROUBLE = /\b(?:outside|out\s+of|not\s+in|without|no|before|away\s+from)\s+(?:of\s+)?(?:any\s+)?time\s+(?:trouble|pressure)\b|\bplenty\s+of\s+time\b|\benough\s+time\b|\btime\s+to\s+spare\b/i;
const CONVERSION_READING = /\bconver(?:t|ts|ted|ting|sion)\b|\b(?:win(?:ning)?|success|hold(?:ing)?)\s+(?:rate|percentage)\b|\byou\s+(?:won|win|converted|convert|held\s+on|hold\s+on)\b/i;
const NEGATED_WIN = /\b(?:fail(?:ed|s)?\s+to|did\s*n[o']t|didn't|not|never|without|unable\s+to|could\s*n[o']t)\s+(?:convert|win|close)\w*/i;

const WRONG_SIDE = /\blosing\s+(?:positions?|spots?|situations?)\b|\bworse\s+positions?\b|\byou(?:\s+were|\s+are|'re|\s+stood|\s+got)?\s+(?:(?:clearly|much|far|already)\s+)?(?:losing|worse|behind|down)\b(?!\s+(?:on|to|in)\s+(?:the\s+|your\s+)?(?:clock|time|last|seconds?|minutes?))|\b(?:three|3)\s+pawns?\s+(?:down|behind)\b|\b(?:down|behind)\s+(?:by\s+)?(?:three|3)\b|\bminus\s+(?:three|3)\b|(?<![\w+])[-−]\s?3(?:00)?\b/i;

const ALL_GAMES = /\bof\s+(?:all\s+)?(?:of\s+)?(?:your|his)\s+(?:\w+\s+){0,2}games\b/i;

const PLUS3_POPULATION = /\+\s?3\b|\+\s?300\b|\b(?:three|3)\s+pawns?\b|\bplus\s+(?:three|3)\b|\bahead\b|\bup\s+(?:by\s+)?(?:three|3)\b|\bwinning\s+(?:positions?|games?)\b|\b(?:big|large|winning|decisive|clear)\s+(?:lead|advantage)\b/i;

const SHARE_OF_LOSSES = /\b(?:of|most\s+of|half\s+of|many\s+of|all\s+of)\s+(?:your|his|those|these|the|them|such)\s+(?:\w+\s+)?loss(?:es)?\b|\bmost\s+(?:of\s+)?(?:your|his)\s+(?:\w+\s+)?loss(?:es)?\b/i;

const WRONG_POINTS_UNIT = /^\s*(?:(?:winning|win)\s+chances?\b|chances?\b|%|per\s?cent\b|(?:centi)?pawns?\b|cp\b)/i;

const CHANCE_WORDS = /\b(?:winning|win)\s+(?:chances?|probabilit(?:y|ies)|odds|percentage)\b|\bchances?\s+of\s+winning\b|\bwin\s+rate\b/i;

const PER_PHASE = /\b(?:per|each|every)\s+(?:middle\s?game|end\s?game|ending|opening|game|phase)\b(?!\s+(?:moves?|positions?)\b)/i;

const OPEN_WORDS = /\bopen\b|\bundecided\b|\bnot\s+(?:yet\s+)?decided\b|\bstill\s+in\s+the\s+balance\b|\bbalanced\b|\bwithin\s+(?:5|five)\s+pawns\b|\bstill\s+(?:level|close|playable)\b/i;

const OF_BLUNDERS = /\bof\s+(?:all\s+)?(?:your|his|the)\s+blunders\b/i;

const SPEED_DIAG = new RegExp([
  "\\bspeed\\s+(?:is|was)\\s*n[o']t\\b", '\\bspeed\\s+is\\s+not\\b',
  "\\b(?:is|isn't|is\\s+not|was\\s+not|wasn't|are\\s+not|aren't)\\s+(?:really\\s+)?(?:your|the|a|his)\\s+(?:real\\s+|main\\s+|big\\s+|biggest\\s+)?problem\\b",
  '\\b(?:speed|time|the\\s+clock|thinking|slowness|rushing|hurrying|playing\\s+(?:too\\s+)?(?:fast|quickly|slowly))\\s+(?:is|are|was)\\s+(?:really\\s+)?(?:your|the|his)\\s+(?:real\\s+|main\\s+|biggest\\s+|big\\s+|true\\s+|actual\\s+)?(?:problem|issue|weakness)\\b',
  '\\bover-?think\\w*|\\bunder-?think\\w*',
  '\\b(?:is|are|was|were)\\s+(?:\\w+\\s+)?(?:safe|fine|ok(?:ay)?|harmless)\\s+for\\s+(?:you|him)\\b',
  '\\bspeed\\s+(?:is|was)\\s+(?:\\w+\\s+)?(?:fine|ok(?:ay)?|good|safe|harmless)\\b',
  '\\b(?:playing|moving|thinking|going)\\s+(?:\\w+\\s+)?(?:fast|quick(?:ly)?|faster|quicker|slow(?:ly)?|slower|long(?:er)?|too\\s+long|more)\\s+(?:causes?|caused|makes?|made|leads?|led|hurts?|explains?|costs?)\\b',
  "\\b(?:playing|moving)\\s+(?:fast|quickly|faster|quicker)\\s+(?:is\\s+(?:fine|safe|good|ok(?:ay)?)|helps?|works?|does\\s*n[o']t\\s+hurt)\\b",
  '\\b(?:slow(?:ing)?\\s+down|long\\s+thinks?)\\s+(?:hurts?|causes?|makes?|leads?)\\b',
].join('|'), 'i');

const SPEED_ADVICE = /\bslow\s+down\b|(?:^|[:;]\s*|\bso\s+|\bshould\s+|\bmust\s+|\btry\s+to\s+|\bneed\s+to\s+|\bjust\s+|\bbetter\s+to\s+)(?:speed\s+up|take\s+(?:more|your|extra)\s+time|(?:play|move|think)\s+(?:faster|quicker|more\s+quickly|slower|more\s+slowly|longer|less))\b/i;

const SPEED_CAUSAL = new RegExp(`${SPEED_DIAG.source}|${SPEED_ADVICE.source}|\\bproves?\\b`, 'i');

const EXECUTED_MOTIF = /\b(?:forked|skewered|pinned|checkmated|mated|promoted)\b|\b(?:forks?|skewers?|pins?|checkmates?|mates?)\s+(?:you|him|them|your\s+(?:king|queen|rooks?|pieces?))\b|\b(?:played|executed|pulled\s+off|carried\s+out|hit\s+you\s+with|sprang|sprung|delivered)\s+(?:a|an|the|that|those|these)?\s*(?:fork|skewer|pin|mate|promotion|tactic)s?\b/i;

const SECOND_PARTY = /\bopponents?(?:'s?)?\s+(?:\w+\s+)?(?:get|gets|got|have|has|had|create|creates|created|receive\w*|enjoy\w*|see|saw|find|finds|found)\b|\bfor\s+(?:every|each)\s+(?:one|tactic)\s+(?:that\s+)?you\s+(?:get|got|land|landed|find|found|play|played|have|had|create|created|spot|spotted|see|saw|execute\w*|use|used)\b/i;

const PER_ALLOWED = /\b(?:for|to)\s+(?:every|each)\s+(?:one|tactic)\s+(?:that\s+)?(?:you|your\s+mistakes?|they)\s+(?:allow|hand|give|gave)\w*|\bper\s+(?:tactic\s+)?(?:you\s+)?allow\w*/i;
const MISS_WORD = /\bmiss(?:ed|es|ing)?\b/i;
const ALLOW_WORD = /\ballow\w*|\bhand(?:s|ed)?\b|\bgave\b|\bgives?\b/i;

const NEG_PLAY = /\b(?:fail(?:ed|s)?\s+to|did\s*n[o']t|didn't|does\s*n[o']t|doesn't|do\s*n[o']t|don't|never|rarely|seldom|not)\s+(?:\w+\s+)?(?:play|find|take|punish|spot|see|answer|go\s+for|land|exploit|cash|reply|replied)\w*/i;

const HARMLESS = /\bunpunished\b|\bcost\w*\s+(?:you\s+|him\s+)?nothing\b|\b(?:got|get|gets|getting)\s+away\s+with\b|\bharmless\b|\bno\s+harm\b|\bfor\s+free\b/i;
const PROOF_WORDS = /\bconfirms?\b|\bproves?\b|\bexplains?\b|\bis\s+(?:the\s+)?(?:cause|reason)\b|\bcaused\s+by\b/i;
const DEV_ADVICE = /\buntil\s+(?:all\s+)?(?:your\s+)?pieces\s+are\s+(?:out|developed)\b|\bfinish(?:ing)?\s+(?:your\s+)?development\b|\bbefore\s+(?:you\s+)?castl\w*\b|\bdevelop(?:ing)?\s+(?:your\s+pieces\s+)?first\b|\bflank\s+pawn|\bpawn\s+(?:pushes?|moves?)\b/i;

const MOST = '\\bmost\\b(?!\\s+of\\b)';
const BEST = '\\bbest\\b(?!\\s+(?:move|moves|line|lines|play|reply|replies|continuation)\\b)';
const LEAST = '(?<!\\bat\\s)\\bleast\\b';
const HIGH_LOSS = new RegExp(`\\bweakest\\b|\\bworst\\b|\\bhighest\\b|\\bbiggest\\b|\\blargest\\b|${MOST}`, 'i');
const LOW_LOSS = new RegExp(`\\bstrongest\\b|${BEST}|\\blowest\\b|\\bsmallest\\b|${LEAST}|\\bfewest\\b`, 'i');
const HIGH_RATE = new RegExp(`\\bhighest\\b|\\bworst\\b|${MOST}|\\bbiggest\\b|\\blargest\\b|\\bpeaks?\\b`, 'i');
const LOW_RATE = new RegExp(`\\blowest\\b|${LEAST}|${BEST}|\\bfewest\\b|\\bsmallest\\b`, 'i');
const MORE_WORDS = /\bmore\s+(?:likely|often|prone)\b|\bhigher\s+(?:risk|rate|chance)\b|\briskier\b|\bworse\b|\btimes\s+(?:more|higher)\b/i;
const LESS_WORDS = /\bless\s+(?:likely|often|prone)\b|\blower\s+(?:risk|rate|chance)\b|\bsafer\b|\bfewer\b/i;

const PHASE_WORD: Record<Phase, RegExp> = {
  opening: /\bopenings?\b|\bfirst\s+(?:ten|10)\s+moves\b/i,
  middlegame: /\bmiddle\s?games?\b/i,
  endgame: /\bend\s?games?\b|\bendings?\b/i,
};
const otherPhases = (p: Phase): RegExp => new RegExp(PHASES.filter((q) => q !== p).map((q) => PHASE_WORD[q].source).join('|'), 'i');

const BUCKET_WORDS: Record<ThinkBucket, string> = {
  '0-2': 'under 2 seconds (his quickest moves)',
  '2-4': '2 to 4 seconds',
  '4-10': '4 to 10 seconds',
  '10-30': '10 to 30 seconds',
  '30-60': '30 to 60 seconds',
  '60+': '60 seconds or more (his longest thinks)',
};
const LONGEST = /\blongest\b|\bslowest\b|\b(?:over|more\s+than)\s+(?:a|one)\s+minute\b|\b(?:a\s+)?minute\s+or\s+(?:more|longer)\b|\b60\s*(?:s|sec(?:ond)?s?)\s+or\s+(?:more|longer)\b/i;
const QUICKEST = /\bquickest\b|\bfastest\b|\binstant(?:ly|aneous)?\b/i;

const THINK_EDGES_S = [2, 4, 10, 30, 60];

const THINK_CAVEAT = 'An association, not a cause: quick moves are mostly opening moves, recaptures and positions that are already decided, and long thinks come in hard positions. It cannot say whether speed or slowness is his problem. In time trouble his quick moves go wrong far more often (trouble.snap.in against trouble.snap.out).';
const BLUNDER_DEF = 'a blunder is a move that cost 18 or more win% points and was not the engine\'s best move';
const ES_UNIT = 'percentage points of expected score (win% points) per move, 100 being a whole game; expected score counts a win as 1 and a draw as a half';
const PHASE_DEF = 'Phase of the position before the move: endgame with 6 or fewer queens, rooks, bishops and knights on the board, opening in the first 10 moves each while 10 or more of them remain, middlegame otherwise.';

const causalRule = (id: string, reason = 'the think-time numbers are an association: long thinks happen in harder positions, so they cannot say speed is or is not the problem, cause his blunders, or tell him to play faster or slower'): MeaningRule =>
  ({ id, kind: 'forbid', scope: 'sentence', pattern: SPEED_CAUSAL, reason });

const ofBlundersRule = (of: string): MeaningRule =>
  ({ id: 'ofBlunders', kind: 'forbid', scope: 'segment', pattern: OF_BLUNDERS, reason: `this is a blunder rate, the share ${of} that were blunders, not a share of his blunders` });
const BLUNDER_POINTS = 18;

function lossMeaning(key: string, kind: 'per100' | 'undecided', p: Phase | 'all'): MetricMeaning {
  const where = p === 'all' ? 'all his moves' : `his ${p} moves`;
  const open = kind === 'undecided';
  const siblings = PHASES.map((q) => `loss.${kind}.${q}`);
  const rules: MeaningRule[] = [
    { id: 'unit', kind: 'forbid', scope: 'after', pattern: WRONG_POINTS_UNIT, reason: `the unit is ${ES_UNIT}, not winning chances, a percent or pawns` },
    { id: 'chances', kind: 'forbid', scope: 'segment', pattern: CHANCE_WORDS, reason: `the unit is ${ES_UNIT}, not winning chances or win probability` },
    { id: 'perMove', kind: 'forbid', scope: 'segment', pattern: PER_PHASE, reason: 'this is an average per MOVE, not per game or per phase' },
    { id: 'cause', kind: 'forbid', scope: 'sentence', pattern: PROOF_WORDS, reason: 'a per-move average says where he loses expected score, not why; it confirms or proves nothing about a game or a habit' },
  ];
  if (open) rules.push({ id: 'open', kind: 'require', scope: 'sentence', pattern: OPEN_WORDS, reason: `this counts only moves played while the game was still open (within ${DECIDED_CP / 100} pawns): say open or undecided positions` });
  if (p !== 'opening') rules.push({ id: 'advice', kind: 'forbid', scope: 'sentence', pattern: DEV_ADVICE, reason: `this number is about ${where}; it carries no advice about development, castling or pawn pushes in the opening` });
  if (p !== 'all') {
    rules.push({ id: 'phase', kind: 'unless', scope: 'segment', pattern: otherPhases(p), unless: PHASE_WORD[p], reason: `this value is the ${p} figure; the sentence puts it on another phase` });
    rules.push({ id: 'extreme', kind: 'extreme', among: siblings, high: HIGH_LOSS, low: LOW_LOSS, reason: 'higher is worse: the weakest phase is the one with the highest loss per move' });
  }
  return {
    key, family: `loss.${kind}`,
    label: `expected score lost per move${p === 'all' ? '' : `, ${p}`}${open ? ', open positions only' : ''}`,
    definition: `Average expected score he gives away with each of ${where}${open ? ` played while the game was still open (his eval before the move between ${-DECIDED_CP / 100} and +${DECIDED_CP / 100} pawns)` : ''}, measured against the engine's best move, which costs 0. Every move counts, not only mistakes.${p === 'all' ? '' : ` ${PHASE_DEF}`}`,
    unit: ES_UNIT,
    direction: 'higher is worse',
    nOf: 'moves',
    caveat: open
      ? 'Still an average over very different positions; compare phases here rather than with loss.per100, which decided positions flatter.'
      : p === 'endgame' || p === 'all'
        ? 'Decided positions shrink win% drops and many of his endgame moves start with the game already decided, which makes the endgame look better than it is; compare phases with loss.undecided.<phase>.'
        : 'Decided positions shrink win% drops; for a fair comparison between phases use loss.undecided.<phase>.',
    topics: ['loss', 'phase', 'per move', p === 'all' ? 'overall' : p, ...(open ? ['undecided', 'open'] : [])],
    thresholds: open ? [{ value: DECIDED_CP / 100, as: 'pawns' }, { value: DECIDED_CP, as: 'pawns' }] : [],
    rules,
  };
}

function shareMeaning(p: Phase): MetricMeaning {
  return {
    key: `loss.share.${p}`, family: 'loss.share',
    label: `${p} share of all expected score lost`,
    definition: `Of all the expected score he lost on his moves, the share lost in the ${p}. ${PHASE_DEF}`,
    unit: '% of his total expected-score loss',
    direction: 'no good direction: it is a composition',
    nOf: 'moves',
    caveat: 'A share of the total grows with how many moves the phase has, so it does not say which phase he plays worst (loss.per100 or loss.undecided does).',
    topics: ['loss', 'phase', 'share', p],
    thresholds: [],
    rules: [
      { id: 'weakest', kind: 'forbid', scope: 'segment', pattern: /\bweakest\b|\bworst\b|\bstrongest\b|\bbest\b/i, reason: 'a share of the total grows with the number of moves in the phase; it cannot say which phase is weakest (loss.per100 can)' },
      { id: 'phase', kind: 'unless', scope: 'segment', pattern: otherPhases(p), unless: PHASE_WORD[p], reason: `this value is the ${p} share; the sentence puts it on another phase` },
    ],
  };
}

function acplMeaning(p: Phase | 'all'): MetricMeaning {
  const rules: MeaningRule[] = [
    { id: 'unit', kind: 'forbid', scope: 'after', pattern: /^\s*(?:%|per\s?cent\b|(?:winning|win)\s+chances?\b|points?\b|pawns?\b)/i, reason: 'the unit is centipawns per move' },
    { id: 'perMove', kind: 'forbid', scope: 'segment', pattern: PER_PHASE, reason: 'this is an average per MOVE, not per game or per phase' },
  ];
  if (p !== 'all') {
    rules.push({ id: 'phase', kind: 'unless', scope: 'segment', pattern: otherPhases(p), unless: PHASE_WORD[p], reason: `this value is the ${p} figure; the sentence puts it on another phase` });
    rules.push({ id: 'extreme', kind: 'extreme', among: PHASES.map((q) => `acpl.${q}`), high: HIGH_LOSS, low: LOW_LOSS, reason: 'higher is worse' });
  }
  return {
    key: `acpl.${p}`, family: 'acpl',
    label: `average centipawn loss${p === 'all' ? '' : `, ${p}`}`,
    definition: `Average centipawn loss of ${p === 'all' ? 'all his moves' : `his ${p} moves`} the lichess way: each eval capped at plus or minus 10 pawns (mate counts as 10), a best move costs 0.`,
    unit: 'centipawns per move',
    direction: 'higher is worse',
    nOf: 'moves',
    caveat: 'The cap makes decided positions cheap, like loss.per100.',
    topics: ['acpl', 'centipawn', p],
    thresholds: [],
    rules,
  };
}

function snapTableMeaning(b: ThinkBucket): MetricMeaning {
  const rules: MeaningRule[] = [
    causalRule('cause'),
    ofBlundersRule('of his moves in that think bucket'),
    { id: 'extreme', kind: 'extreme', among: THINK_BUCKETS.map((x) => `snap.table.${x}`), high: HIGH_RATE, low: LOW_RATE, reason: 'a highest or lowest must be true across all six think buckets' },
  ];
  if (b !== '60+') rules.push({ id: 'longest', kind: 'forbid', scope: 'segment', pattern: LONGEST, reason: `this is the ${BUCKET_WORDS[b]} bucket, not his longest thinks (snap.table.60+ is 60 seconds or more)` });
  if (b !== '0-2') rules.push({ id: 'quickest', kind: 'forbid', scope: 'segment', pattern: QUICKEST, reason: `this is the ${BUCKET_WORDS[b]} bucket, not his quickest moves (snap.table.0-2 is under 2 seconds)` });
  return {
    key: `snap.table.${b}`, family: 'snap',
    label: `blunder rate on thinks of ${BUCKET_WORDS[b]}`,
    definition: `Share of his moves that took ${BUCKET_WORDS[b]} that were blunders (${BLUNDER_DEF}). One of six buckets: under 2, 2 to 4, 4 to 10, 10 to 30, 30 to 60, 60 seconds or more.`,
    unit: '% of his moves in that think bucket',
    direction: 'higher is worse',
    nOf: 'moves',
    caveat: THINK_CAVEAT,
    topics: ['think', 'time', 'speed', 'fast', 'quick', 'slow', 'blunder', 'table'],
    thresholds: [...THINK_EDGES_S.map((value): Threshold => ({ value, as: 'seconds' })), { value: BLUNDER_POINTS, as: 'points' }],
    clockWords: true,
    rules,
  };
}

const SNAP: Record<string, Omit<MetricMeaning, 'key' | 'family' | 'topics' | 'thresholds' | 'clockWords'>> = {
  'snap.rr': {
    label: 'blunder risk of quick moves against slower moves',
    definition: `Blunder rate of his moves played in under 4 seconds divided by the blunder rate of his moves that took 4 seconds or more (${BLUNDER_DEF}). Below 1 means his quick moves blunder LESS often than his slower ones.`,
    unit: 'ratio of two blunder rates',
    direction: 'below 1: quick moves blunder less often; above 1: more often',
    nOf: 'moves',
    caveat: THINK_CAVEAT,
    rules: [causalRule('cause'), { id: 'sign', kind: 'sign', above1: LESS_WORDS, below1: MORE_WORDS, reason: 'the ratio is on the other side of 1: below 1 his quick moves blunder less often than his slower ones' }],
  },
  'snap.shareMoves': {
    label: 'share of his moves played in under 4 seconds',
    definition: 'Share of his timed moves played in under 4 seconds.',
    unit: '% of his timed moves',
    direction: 'no good direction',
    nOf: 'moves',
    rules: [{ id: 'blunders', kind: 'forbid', scope: 'segment', pattern: /\bof\s+(?:your\s+|his\s+)?blunders\b/i, reason: 'this is a share of all his moves, not of his blunders (snap.shareBlunders)' }],
  },
  'snap.shareBlunders': {
    label: 'share of his blunders played in under 4 seconds',
    definition: `Of all his blunders (${BLUNDER_DEF}), the share he played in under 4 seconds.`,
    unit: '% of his blunders',
    direction: 'no good direction: compare it with snap.shareMoves',
    nOf: 'blunders',
    caveat: THINK_CAVEAT,
    rules: [
      causalRule('cause'),
      { id: 'rate', kind: 'forbid', scope: 'segment', pattern: /\bof\s+(?:your\s+|his\s+)?(?:quick|fast|snap|instant|rapid)\w*\s+moves\b|\b(?:quick|fast|snap)\s+moves?\s+(?:are|is|were)\s+blunders?\b/i, reason: 'this is the share of his BLUNDERS that were quick, not the share of quick moves that were blunders (snap.table.0-2 and snap.table.2-4 are those)' },
    ],
  },
  'snap.calm.fast': {
    label: 'blunder rate of quick moves in calm positions',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves played in under 4 seconds in calm positions: not in time trouble, the game still open (within ${DECIDED_CP / 100} pawns), past the opening phase, not a recapture, and with a second good move within ${ONLY_MOVE_GAP} win% points of the best (not an only move).`,
    unit: '% of those moves',
    direction: 'higher is worse',
    nOf: 'moves',
    caveat: 'Holds equal only what the stored data can see (time trouble, decided positions, the opening, recaptures, only moves). Positions that need long thought can still be harder in ways the data cannot see, so this is still an association, not a cause.',
    rules: [causalRule('cause'), ofBlundersRule('of those moves')],
  },
  'snap.calm.slow': {
    label: 'blunder rate of slower moves in calm positions',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves that took 4 seconds or more in the same calm positions as snap.calm.fast.`,
    unit: '% of those moves',
    direction: 'higher is worse',
    nOf: 'moves',
    caveat: 'Holds equal only what the stored data can see; harder positions still take longer, so this is still an association, not a cause.',
    rules: [causalRule('cause'), ofBlundersRule('of those moves')],
  },
  'snap.calm.rr': {
    label: 'blunder risk of quick moves against slower moves, calm positions only',
    definition: 'snap.calm.fast divided by snap.calm.slow. Below 1 means that even in calm positions his quick moves blunder less often than his slower ones.',
    unit: 'ratio of two blunder rates',
    direction: 'below 1: quick moves blunder less often; above 1: more often',
    nOf: 'moves',
    caveat: 'Holds equal only what the stored data can see; harder positions still take longer, so this is still an association, not a cause.',
    rules: [causalRule('cause'), { id: 'sign', kind: 'sign', above1: LESS_WORDS, below1: MORE_WORDS, reason: 'the ratio is on the other side of 1: below 1 his quick moves blunder less often' }],
  },
};

const TROUBLE_SECONDS = 30;
const TROUBLE_BASE_PCT = 8;
const TROUBLE_DEF = `time trouble means his clock read below ${TROUBLE_SECONDS} seconds or ${TROUBLE_BASE_PCT}% of the base time, whichever is more, when he started thinking`;
const TROUBLE: Record<string, Omit<MetricMeaning, 'key' | 'family' | 'topics' | 'thresholds' | 'clockWords'>> = {
  'trouble.share': {
    label: 'share of his moves started in time trouble',
    definition: `Share of his timed moves that he started in time trouble (${TROUBLE_DEF}).`,
    unit: '% of his timed moves',
    direction: 'higher is worse',
    nOf: 'moves',
    rules: [
      { id: 'trouble', kind: 'require', scope: 'segment', pattern: TROUBLE_WORD, reason: 'say that this is the share of his moves made in time trouble' },
      { id: 'blunders', kind: 'forbid', scope: 'segment', pattern: /\bblunder/i, reason: 'this is a share of his moves, not a blunder rate (trouble.blunders.in is that)' },
      { id: 'games', kind: 'forbid', scope: 'segment', pattern: /\bof\s+(?:all\s+)?(?:your|his|the)\s+(?:\w+\s+)?games\b|\bper\s+game\b/i, reason: 'this is a share of his timed MOVES, not of his games' },
      causalRule('cause'),
    ],
  },
  'trouble.blunders.in': {
    label: 'blunder rate in time trouble',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves started in time trouble (${TROUBLE_DEF}).`,
    unit: '% of his moves in time trouble',
    direction: 'higher is worse',
    nOf: 'moves',
    rules: [
      { id: 'trouble', kind: 'require', scope: 'segment', pattern: TROUBLE_WORD, reason: 'this is the blunder rate IN time trouble: say so' },
      { id: 'outside', kind: 'forbid', scope: 'segment', pattern: OUTSIDE_TROUBLE, reason: 'this is the rate IN time trouble, not outside it (trouble.blunders.out)' },
      ofBlundersRule('of his moves in time trouble'),
      causalRule('cause'),
    ],
  },
  'trouble.blunders.out': {
    label: 'blunder rate outside time trouble',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves started outside time trouble (${TROUBLE_DEF}).`,
    unit: '% of his moves outside time trouble',
    direction: 'higher is worse',
    nOf: 'moves',
    rules: [
      { id: 'outside', kind: 'require', scope: 'segment', pattern: OUTSIDE_TROUBLE, reason: 'this is the blunder rate OUTSIDE time trouble: say so' },
      ofBlundersRule('of his moves outside time trouble'),
      causalRule('cause'),
    ],
  },
  'trouble.snap.in': {
    label: 'blunder rate of quick moves in time trouble',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves played in under 4 seconds that he started in time trouble (${TROUBLE_DEF}).`,
    unit: '% of those moves',
    direction: 'higher is worse',
    nOf: 'moves',
    rules: [
      { id: 'trouble', kind: 'require', scope: 'segment', pattern: TROUBLE_WORD, reason: 'this is the rate IN time trouble: say so' },
      { id: 'outside', kind: 'forbid', scope: 'segment', pattern: OUTSIDE_TROUBLE, reason: 'this is the rate IN time trouble, not outside it (trouble.snap.out)' },
      ofBlundersRule('of his quick moves in time trouble'),
      causalRule('cause'),
    ],
  },
  'trouble.snap.out': {
    label: 'blunder rate of quick moves outside time trouble',
    definition: `Blunder rate (${BLUNDER_DEF}) of his moves played in under 4 seconds outside time trouble (${TROUBLE_DEF}).`,
    unit: '% of those moves',
    direction: 'higher is worse',
    nOf: 'moves',
    rules: [
      { id: 'outside', kind: 'require', scope: 'segment', pattern: OUTSIDE_TROUBLE, reason: 'this is the rate OUTSIDE time trouble: say so' },
      ofBlundersRule('of his quick moves outside time trouble'),
      causalRule('cause'),
    ],
  },
};

const victimList = (): string => MEASURED_VICTIM_TAGS.join(', ');

function tacticsMeaning(key: string): MetricMeaning {
  const base = { family: 'tactics', topics: ['tactic', 'tactics', 'victim', 'allowed', 'missed', 'punished', 'motif'], thresholds: [] as Threshold[], motifWords: MEASURED_VICTIM_TAGS };
  const executed: MeaningRule = { id: 'executed', kind: 'forbid', scope: 'segment', pattern: EXECUTED_MOTIF, reason: 'these count tactics his mistakes allowed or missed, not tactics anyone played (forked, mated): tactics.punished is the share his opponents went for' };
  switch (key) {
    case 'victim.ratio': return {
      ...base, key,
      label: 'allowed-to-missed tactic ratio among his own mistakes',
      definition: `Over his mistakes only (his moves that cost 5 or more win% points): the number of tactics the engine's refutation of his move contained (tactics he ALLOWED) divided by the number of tactics his own best line contained that he did not play (tactics he MISSED). Tags counted: ${victimList()}.`,
      unit: 'ratio of tactic counts (allowed per missed)',
      direction: 'higher means his mistakes more often hand the opponent a tactic than miss one of his own',
      nOf: 'tactic tags on his mistakes',
      caveat: 'It does not compare him with his opponents: tactics he played are counted nowhere, and it does not say the opponent played the tactic (tactics.punished does). A bigger mistake is mostly about what the opponent gets, so the ratio rises with severity by construction, and there is no baseline for a player of his strength.',
      rules: [
        { id: 'land', kind: 'forbid', scope: 'sentence', pattern: /\bland(?:s|ed|ing)?\b|\bpunish\w*|\bexploit\w*|\bvictim\w*|\bcash(?:es|ed)?\s+in\b|\bexecut\w+/i, reason: 'the ratio counts tactics his mistakes allowed against tactics he missed, both on his own mistakes; it does not say the opponent played (landed, punished) them' },
        { id: 'compare', kind: 'forbid', scope: 'sentence', pattern: /\bthan\s+you\s+(?!miss)\w+|\bthan\s+(?:you|yours|your\s+own)\s*[.,;]|\bopponents?\s+(?:play|played|find|found|use|used|hit|catch|caught)\b.{0,40}\bmore\b/i, reason: 'it does not compare his tactics with his opponents\': tactics he played are not counted anywhere' },
        { id: 'second', kind: 'forbid', scope: 'sentence', pattern: SECOND_PARTY, reason: 'both counts come from HIS mistakes (tactics they allowed, tactics he missed); it says nothing about the chances his opponents get against the ones he gets' },

        { id: 'perAllowed', kind: 'forbid', scope: 'rest', pattern: PER_ALLOWED, reason: 'the ratio is tactics ALLOWED per tactic MISSED; "for every one you allow" puts allowed underneath' },
        { id: 'direction', kind: 'unless', scope: 'before', pattern: MISS_WORD, unless: ALLOW_WORD, reason: 'the ratio is tactics ALLOWED per tactic MISSED, not missed per allowed' },
        { id: 'sign', kind: 'sign',
          above1: /\ballow\w*\s+(?:\w+\s+){0,4}(?:less|fewer)\b|\bmiss\w*\s+(?:\w+\s+){0,4}more\b|\bmore\s+(?:often\s+)?miss\w*|\bfewer\s+(?:tactics\s+)?(?:allowed|handed)\b/i,
          below1: /\ballow\w*\s+(?:\w+\s+){0,4}(?:more|outnumber\w*)\b|\bmiss\w*\s+(?:\w+\s+){0,4}(?:less|fewer)\b|\boutnumber\w*\s+(?:the\s+)?(?:ones?\s+|tactics\s+)?(?:you\s+)?miss/i,
          reason: 'the ratio is on the other side of 1: above 1 his mistakes allow more tactics than they miss' },
        executed,
      ],
    };
    case 'tactics.allowedPerGame': return {
      ...base, key,
      label: 'mistakes per game that handed the opponent a tactic',
      definition: `His mistakes (moves that cost 5 or more win% points) per analysed game whose engine refutation contains a tactic for the opponent (${victimList()}).`,
      unit: 'mistakes per game',
      direction: 'higher is worse',
      nOf: 'analysed games',
      caveat: 'Allowed is not punished: the opponent often does not play it (tactics.punished).',
      rules: [
        { id: 'unit', kind: 'forbid', scope: 'after', pattern: /^\s*(?:%|per\s?cent\b)/i, reason: 'the unit is mistakes per game' },
        { id: 'missed', kind: 'forbid', scope: 'segment', pattern: /\bmiss(?:ed|es|ing)?\b/i, reason: 'this counts tactics he ALLOWED, not missed (tactics.missedPerGame)' },
        { id: 'land', kind: 'forbid', scope: 'segment', pattern: /\bland(?:s|ed|ing)?\b|\bpunish\w*|\bexploit\w*/i, reason: 'allowed does not mean the opponent played it (tactics.punished)' },
        executed,
      ],
    };
    case 'tactics.missedPerGame': return {
      ...base, key,
      label: 'mistakes per game that missed a tactic of his own',
      definition: `His mistakes (moves that cost 5 or more win% points) per analysed game where his own best line contained a tactic (${victimList()}) that he did not play.`,
      unit: 'mistakes per game',
      direction: 'higher is worse',
      nOf: 'analysed games',
      rules: [
        { id: 'unit', kind: 'forbid', scope: 'after', pattern: /^\s*(?:%|per\s?cent\b)/i, reason: 'the unit is mistakes per game' },
        { id: 'allowed', kind: 'forbid', scope: 'segment', pattern: /\ballow\w*|\bhand(?:s|ed)?\b|\bgave\b|\bgives?\b|\blet\s+(?:the\s+|your\s+)?opponent/i, reason: 'this counts tactics he MISSED, not ones he allowed (tactics.allowedPerGame)' },
        executed,
      ],
    };
    default: return {
      ...base, key,
      label: 'share of allowed tactics the opponent went for',
      definition: 'Of his mistakes that allowed a tactic (with a stored engine refutation and an opponent reply), the share where the opponent\'s very next move was the first move of the engine\'s refutation.',
      unit: '% of those mistakes',
      direction: 'higher means his opponents take more of what he allows',
      nOf: 'mistakes that allowed a tactic',
      caveat: 'Playing the first move of the refutation is not the same as finishing the tactic.',
      rules: [
        { id: 'played', kind: 'require', scope: 'segment', pattern: /\bplay(?:s|ed|ing)?\b|\bpunish\w*|\bfound\b|\bfinds?\b|\btook\b|\btakes?\b|\banswer\w*|\brepl(?:y|ied|ies)\b|\bcash\w*|\bspott?(?:ed|s)?\b|\bsaw\b|\bexploit\w*|\bwent\s+for\b|\bgo(?:es)?\s+for\b|\bland\w*/i, reason: 'this is the share where the opponent PLAYED the refutation\'s first move: say so' },
        { id: 'missed', kind: 'forbid', scope: 'segment', pattern: /\bmiss(?:ed|es|ing)?\b/i, reason: 'this is the share the opponent played, not the share he missed' },
        { id: 'who', kind: 'forbid', scope: 'segment', pattern: /\byou\s+(?:punished|found|cashed|exploited|landed|spotted)\b/i, reason: 'it is about his opponents playing the tactic, not about him' },

        { id: 'negated', kind: 'unless', scope: 'segment', pattern: NEG_PLAY, unless: /\b(?:the\s+)?(?:rest|other|remaining)\b|\botherwise\b/i, reason: 'this is the share where the opponent DID play the refutation\'s first move, not the share where he did not' },
        { id: 'harmless', kind: 'forbid', scope: 'sentence', pattern: HARMLESS, reason: 'it says only whether the opponent\'s next move was the refutation\'s first move; a mistake he was not punished for still cost expected score, so it never says one went unpunished or cost nothing' },
      ],
    };
  }
}

const PLUS3_THRESHOLDS: Threshold[] = [
  { value: CONVERT_CP / 100, as: 'lead' }, { value: CONVERT_CP, as: 'lead' },
  { value: 12, as: 'move' }, { value: 13, as: 'move' }, { value: 25, as: 'move' },
];

const plus3Shared = (): MeaningRule[] => [
  { id: 'side', kind: 'forbid', scope: 'sentence', pattern: WRONG_SIDE, reason: `these are games where HE stood +${CONVERT_CP / 100} or better, not games where he was behind or losing` },
  { id: 'population', kind: 'unless', scope: 'segment', pattern: ALL_GAMES, unless: PLUS3_POPULATION, unlessScope: 'sentence', reason: `this is a share of the games where he stood +${CONVERT_CP / 100} after his own move, not of all his games: say which games` },
];

function plus3Meaning(key: string): MetricMeaning {
  const reached = `the games where he stood +${CONVERT_CP / 100} or better (engine eval) in a position right after one of his own moves, after move 12`;
  const base = {
    family: 'plus3', nOf: 'games', evalWords: true,
    topics: ['convert', 'conversion', 'converting', 'winning', 'ahead', 'advantage', 'plus3', 'plus', 'up'],
    thresholds: PLUS3_THRESHOLDS,
    caveat: 'Counts each game once, however long the lead lasted. The lead is the engine eval, so a trade still in progress does not count, and a lead that showed up only right after an opponent\'s blunder he did not punish does not count either. Replaces convert.plus3, which was the share he LOST (not a conversion rate) over a looser count.',
  };
  const negated: MeaningRule = { id: 'negated', kind: 'forbid', scope: 'segment', pattern: NEGATED_WIN, reason: 'this is the share he WON; a negated win or conversion turns it around' };
  const notWon = (id: string): MeaningRule => ({ id, kind: 'forbid', scope: 'clause', pattern: WON_RESULT, reason: 'this is a LOST share: the games it counts did not end in a win' });
  switch (key) {
    case 'plus3.won': return {
      ...base, key,
      label: 'won after reaching +3 (his conversion rate)',
      definition: `Of ${reached}, the share he WON. This is his conversion rate from +3.`,
      unit: '% of those games', direction: 'higher is better',
      rules: [

        { id: 'won', kind: 'require', scope: 'segment', pattern: WON_RESULT, reason: 'this is the share of these games he WON: say won, win or converted ("winning positions" names the lead, not the result)' },
        { id: 'kept', kind: 'forbid', scope: 'clause', pattern: NOT_KEPT, reason: 'this is the share he WON; a loss word, or a lead that slipped or was thrown away, turns it around' },
        negated,
        ...plus3Shared(),
      ],
    };
    case 'plus3.drawn': return {
      ...base, key,
      label: 'drew after reaching +3',
      definition: `Of ${reached}, the share he DREW.`,
      unit: '% of those games', direction: 'higher is worse',
      rules: [{ id: 'drawn', kind: 'require', scope: 'segment', pattern: DRAW_WORD, reason: 'this is the share of these games he DREW: say so' }, ...plus3Shared()],
    };
    case 'plus3.lostOnTime': return {
      ...base, key,
      label: 'lost on time after reaching +3',
      definition: `Of ${reached}, the share he LOST ON TIME (part of plus3.lost). A share of those games, not of his losses.`,
      unit: '% of those games', direction: 'higher is worse',
      clockWords: true,
      rules: [
        { id: 'lost', kind: 'require', scope: 'sentence', pattern: LOST_ON_TIME_WORD, reason: 'this is the share he LOST on time: say lost, flagged or ran out of time' },
        { id: 'time', kind: 'require', scope: 'segment', pattern: TIME_WORD, reason: 'this is the share lost ON TIME: say so' },
        { id: 'conversion', kind: 'forbid', scope: 'segment', pattern: CONVERSION_READING, reason: 'this is a LOST share, not a conversion or win rate (plus3.won is that)' },
        notWon('outcome'),
        { id: 'ofLosses', kind: 'forbid', scope: 'sentence', pattern: SHARE_OF_LOSSES, reason: `this is a share of ALL the games where he stood +${CONVERT_CP / 100}, not a share of his losses from there` },
        ...plus3Shared(),
      ],
    };
    default: return {
      ...base, key,
      label: 'LOST after reaching +3',
      definition: `Of ${reached}, the share he LOST. Not a conversion rate: his conversion rate is plus3.won.`,
      unit: '% of those games', direction: 'higher is worse',
      rules: [
        { id: 'lost', kind: 'require', scope: 'segment', pattern: LOSS_WORD, reason: 'this is the share of these games he LOST: say lost' },
        { id: 'conversion', kind: 'forbid', scope: 'segment', pattern: CONVERSION_READING, reason: 'this is the share he LOST, not a conversion or win rate (plus3.won is his conversion rate)' },
        notWon('outcome'),
        ...plus3Shared(),
      ],
    };
  }
}

const CONVERT_LEGACY: MetricMeaning = {
  key: 'convert.plus3', family: 'convert', nOf: 'games', evalWords: true,
  label: 'LOST after reaching +3 (old, looser count)',
  definition: `Old metric. Of the games where ANY engine eval after move 12 was +${CONVERT_CP / 100} or better for him, the share he LOST. Not a conversion rate: his conversion rate is plus3.won.`,
  unit: '% of those games', direction: 'higher is worse',
  caveat: 'Also counts games where +3 showed up only right after an opponent\'s blunder he did not punish. Use plus3.won, plus3.drawn and plus3.lost.',
  topics: [], thresholds: PLUS3_THRESHOLDS,
  rules: [
    { id: 'lost', kind: 'require', scope: 'segment', pattern: LOSS_WORD, reason: 'convert.plus3 is the share of these games he LOST: say lost' },
    { id: 'conversion', kind: 'forbid', scope: 'segment', pattern: CONVERSION_READING, reason: 'convert.plus3 is the share he LOST, not a conversion or win rate (plus3.won is his conversion rate)' },
    { id: 'outcome', kind: 'forbid', scope: 'clause', pattern: WON_RESULT, reason: 'convert.plus3 is a LOST share: the games it counts did not end in a win' },
    ...plus3Shared(),
  ],
};

function accuracyMeaning(key: string): MetricMeaning {
  const op = OPENINGS.find((o) => key === `accuracy.opening.${openingId(o)}`);
  return {
    key, family: op ? 'accuracy.opening' : 'accuracy.overall',
    label: op ? `game accuracy, ${op.label}` : 'game accuracy',
    definition: `Average game accuracy (0 to 100, chess.com style) of his analysed games${op ? ` in the ${op.label} family` : ''}, one value per game.`,
    unit: 'accuracy score from 0 to 100, not a share of moves',
    direction: 'higher is better',
    nOf: 'games',
    caveat: 'Decided games and weaker opponents raise accuracy without better play.',
    topics: ['accuracy', ...(op ? ['opening', op.slug] : [])],
    thresholds: [],
    rules: [{ id: 'moves', kind: 'forbid', scope: 'segment', pattern: /\bof\s+(?:your\s+|his\s+)?moves\b|\baccurate\s+moves?\b|\bof\s+the\s+time\b/i, reason: 'accuracy is a 0 to 100 score per game, not the share of his moves that were accurate' }],
  };
}

function motifMeaning(key: string): MetricMeaning {
  const m = /^motif\.(n|esPerGame)\.(.+)$/.exec(key)!;
  const perGame = m[1] === 'esPerGame';
  const tag = m[2];
  const allowed = tag.startsWith('allowed:');
  const base = tag.replace(/^allowed:/, '');
  const endgame = (ENDGAME_TAGS as readonly string[]).includes(base);
  const what = endgame
    ? `made in a ${base === 'endgame' ? 'endgame' : base.replace(/Endgame$/, ' endgame')}`
    : allowed
      ? `whose engine refutation contained a ${base} for the opponent (a ${base} he ALLOWED; the opponent did not necessarily play it)`
      : `where his own best line contained a ${base} he did not play (a ${base} he MISSED)`;
  const rules: MeaningRule[] = [];
  if (!endgame && allowed) {
    rules.push({ id: 'missed', kind: 'forbid', scope: 'segment', pattern: /\bmiss(?:ed|es|ing)?\b/i, reason: `this counts a ${base} he ALLOWED, not one he missed` });
    rules.push({ id: 'land', kind: 'forbid', scope: 'segment', pattern: /\bland(?:s|ed|ing)?\b|\bpunish\w*|\bexploit\w*/i, reason: 'allowed does not mean the opponent played it' });
  }
  if (!endgame && !allowed) rules.push({ id: 'allowed', kind: 'forbid', scope: 'segment', pattern: /\ballow\w*|\bhand(?:s|ed)?\b|\bgave\b|\blet\s+(?:the\s+|your\s+)?opponent|\bopponents?\s+(?:had|got|found|played)\b/i, reason: `this counts a ${base} he MISSED (his own), not one he allowed` });
  if (!endgame) rules.push({ id: 'executed', kind: 'forbid', scope: 'segment', pattern: EXECUTED_MOTIF, reason: `this counts his mistakes where a ${base} was ${allowed ? 'allowed (in the engine\'s refutation)' : 'missed (in his own best line)'}, not a ${base} anyone played` });
  if (perGame) {
    rules.push({ id: 'unit', kind: 'forbid', scope: 'after', pattern: WRONG_POINTS_UNIT, reason: 'the unit is percentage points of expected score per game' });
    rules.push({ id: 'chances', kind: 'forbid', scope: 'segment', pattern: CHANCE_WORDS, reason: 'the unit is percentage points of expected score per game, not winning chances' });
  }
  return {
    key, family: perGame ? 'motif.esPerGame' : 'motif.n',
    label: perGame ? `expected score lost per game, ${tag}` : `mistakes tagged ${tag}`,
    definition: perGame
      ? `Expected score he lost per analysed game on his mistakes ${what}.`
      : `Number of his mistakes (moves that cost 5 or more win% points) ${what}.`,
    unit: perGame ? 'percentage points of expected score per game' : 'mistakes (a count)',
    direction: 'higher is worse',
    nOf: perGame ? 'analysed games' : 'mistakes',
    caveat: isMeasuredTag(tag)
      ? (/^(?:allowed:)?mate/.test(tag) ? 'mate and mateIn1 to mateIn5 overlap (one mistake can carry both), so never add them up.' : undefined)
      : 'Not measured: this detector is switched off, so there is no number.',
    topics: ['motif', 'tactic', base, ...(endgame ? ['endgame'] : [])],
    thresholds: [],
    motifWords: endgame ? [] : /^mate/.test(base) || base === 'smotheredMate' || base === 'backRankMate' ? [base, 'mate'] : [base],
    rules,
  };
}

function openingMeaning(key: string): MetricMeaning {
  const op = OPENINGS.find((o) => key.startsWith(`opening.${openingId(o)}.`))!;
  const score = key.endsWith('.score');
  return {
    key, family: `opening.${openingId(op)}`,
    label: score ? `score, ${op.label}` : `games, ${op.label}`,
    definition: score
      ? `His score in ${op.label} games (as ${op.color}): a win counts 1, a draw a half, divided by the number of games.`
      : `Number of his games in the ${op.label} family (as ${op.color}), analysed or not.`,
    unit: score ? '% score (draws count a half; not a win rate)' : 'games',
    direction: score ? 'higher is better' : 'no good direction',
    nOf: 'games',
    topics: ['opening', 'repertoire', op.slug, op.color],
    thresholds: [],
    rules: score ? [{ id: 'winrate', kind: 'unless', scope: 'segment', pattern: /\bwin(?:ning)?\s+(?:rate|percentage)\b|\byou\s+(?:win|won)\b|\bcome\s+out\s+(?:on\s+top|ahead)\b|\bprevail\w*|\bbeat\b|\bvictor(?:y|ies|ious)\b/i, unless: /\bscore/i, reason: 'this is a score (a draw counts a half), not a win rate' }] : [],
  };
}

const cache = new Map<string, MetricMeaning>();

export function meaningOf(key: string): MetricMeaning | null {
  const hit = cache.get(key);
  if (hit) return hit;
  if (!isEvidenceKey(key)) return null;
  let m: MetricMeaning;
  const lp = /^loss\.(per100|undecided)\.(.+)$/.exec(key);
  if (lp) m = lossMeaning(key, lp[1] as 'per100' | 'undecided', lp[2] as Phase | 'all');
  else if (key.startsWith('loss.share.')) m = shareMeaning(key.slice(11) as Phase);
  else if (key.startsWith('acpl.')) m = acplMeaning(key.slice(5) as Phase | 'all');
  else if (key.startsWith('snap.table.')) m = snapTableMeaning(key.slice(11) as ThinkBucket);
  else if (key in SNAP) m = { key, family: key.startsWith('snap.calm.') ? 'snap.calm' : 'snap', topics: ['think', 'time', 'speed', 'fast', 'quick', 'slow', 'blunder', ...(key.startsWith('snap.calm.') ? ['calm'] : [])], thresholds: [{ value: 4, as: 'seconds' }, { value: BLUNDER_POINTS, as: 'points' }, { value: DECIDED_CP / 100, as: 'pawns' }, { value: ONLY_MOVE_GAP, as: 'points' }], clockWords: true, ...SNAP[key] };
  else if (key in TROUBLE) m = { key, family: 'trouble', topics: ['time', 'clock', 'trouble', 'pressure', 'flag', 'blunder'], thresholds: [{ value: 4, as: 'seconds' }, { value: TROUBLE_BASE_PCT, as: 'base' }, { value: BLUNDER_POINTS, as: 'points' }, { value: TROUBLE_SECONDS, as: 'seconds' }], clockWords: true, ...TROUBLE[key] };
  else if (key === 'victim.ratio' || key.startsWith('tactics.')) m = tacticsMeaning(key);
  else if (key.startsWith('plus3.')) m = plus3Meaning(key);
  else if (key === 'convert.plus3') m = CONVERT_LEGACY;
  else if (key.startsWith('accuracy.')) m = accuracyMeaning(key);
  else if (key.startsWith('motif.')) m = motifMeaning(key);
  else m = openingMeaning(key);
  cache.set(key, m);
  return m;
}

export interface Citation {
  key: string | null;

  field: string;
  span: [number, number];
}

export interface CiteGroup {
  key: string | null;
  fields: string[];
  cites: Citation[];

  start: number;
  end: number;
}

export interface MeaningVerdict {
  key: string | null;
  raw: string;
  ok: boolean;
  rule: string | null;
  reason: string;
}

const CLAUSE_BREAK = /[,;:()]|\s(?:and|but|while|whereas|against|versus|vs\.?|compared\s+(?:with|to)|than|then|so)\s/i;

function splitBetween(text: string, a: number, b: number): number | null {
  const m = CLAUSE_BREAK.exec(text.slice(a, b));
  return m ? a + (m.index ?? 0) : null;
}

export function citeGroups(text: string, cites: Citation[]): CiteGroup[] {
  const sorted = [...cites].sort((x, y) => x.span[0] - y.span[0]);
  const groups: CiteGroup[] = [];
  for (const c of sorted) {
    const last = groups[groups.length - 1];
    if (last && last.key === c.key && c.key !== null) { last.cites.push(c); last.fields.push(c.field); continue; }
    groups.push({ key: c.key, fields: [c.field], cites: [c], start: 0, end: text.length });
  }
  for (let i = 0; i < groups.length; i++) {
    const g = groups[i];
    const first = g.cites[0].span[0];
    const lastEnd = g.cites[g.cites.length - 1].span[1];
    if (i > 0) {
      const prevEnd = groups[i - 1].cites[groups[i - 1].cites.length - 1].span[1];
      g.start = splitBetween(text, prevEnd, first) ?? prevEnd;
    }
    if (i < groups.length - 1) {
      const next = groups[i + 1].cites[0].span[0];
      g.end = splitBetween(text, lastEnd, next) ?? next;
    }
  }
  return groups;
}

const VALUE_FIELDS = new Set(['value', 'lo', 'hi']);
const COUNT_FIELDS = new Set(['n', 'games', 'analysed']);
const CLAUSE_BREAK_ALL = new RegExp(CLAUSE_BREAK.source, 'gi');

export function clauseSpan(text: string, span: [number, number], start = 0, end = text.length): [number, number] {
  let from = start;
  for (const m of text.slice(start, span[0]).matchAll(CLAUSE_BREAK_ALL)) from = start + (m.index ?? 0) + m[0].length;
  const m = CLAUSE_BREAK.exec(text.slice(span[1], end));
  return [from, m ? span[1] + (m.index ?? 0) : end];
}

export function clauseAround(text: string, span: [number, number], start = 0, end = text.length): string {
  const [a, b] = clauseSpan(text, span, start, end);
  return text.slice(a, b);
}

const RECENT_BEFORE = /\b(?:last|latest|most\s+recent|recent|past|previous)\s+$/i;
const GAMES_AFTER = /^\s+(?:[\w-]+\s+)?games\b/i;
const RECENT_AFTER = /^\s+(?:most\s+)?(?:recent|latest|last)\s+(?:[\w-]+\s+)?games\b/i;

export function checkMeaning(text: string, cites: Citation[], valueOf: (key: string) => number | null): MeaningVerdict[] {
  const out: MeaningVerdict[] = [];
  for (const g of citeGroups(text, cites)) {
    const seg = text.slice(g.start, g.end);
    const raw = g.cites.map((c) => text.slice(c.span[0], c.span[1])).join(', ');

    for (const c of g.cites) {
      if (!COUNT_FIELDS.has(c.field)) continue;
      const before = text.slice(Math.max(0, c.span[0] - 20), c.span[0]);
      const after = text.slice(c.span[1], c.span[1] + 32);
      if ((RECENT_BEFORE.test(before) && GAMES_AFTER.test(after)) || RECENT_AFTER.test(after)) {
        out.push({ key: g.key, raw: text.slice(c.span[0], c.span[1]), ok: false, rule: 'population',
          reason: `${text.slice(c.span[0], c.span[1])} is how many games in the statistics window this rests on (his games of one time class in a time window, rated at or above a floor before the game), not his last ${text.slice(c.span[0], c.span[1])} games` });
      }
    }
    if (!g.key || !g.fields.some((f) => VALUE_FIELDS.has(f))) continue;
    const meaning = meaningOf(g.key);
    if (!meaning) continue;
    const valueCite = g.cites.find((c) => VALUE_FIELDS.has(c.field))!;
    const scope: Record<RuleScope, string> = {
      segment: seg,
      clause: clauseAround(text, valueCite.span, g.start, g.end),
      before: text.slice(g.start, valueCite.span[0]),
      rest: text.slice(valueCite.span[1], g.end),
      after: text.slice(valueCite.span[1], Math.min(text.length, valueCite.span[1] + 40)),
      sentence: text,
    };
    const broken: Array<{ rule: string; reason: string }> = [];
    for (const r of meaning.rules) {
      let bad = false;
      if (r.kind === 'forbid') bad = r.pattern.test(scope[r.scope]);
      else if (r.kind === 'require') bad = !r.pattern.test(scope[r.scope]);
      else if (r.kind === 'unless') bad = r.pattern.test(scope[r.scope]) && !r.unless.test(scope[r.unlessScope ?? r.scope]);
      else if (r.kind === 'extreme') {
        const mine = valueOf(g.key);
        const vals = r.among.map(valueOf).filter((v): v is number => v !== null);
        if (mine !== null && vals.length >= 2) {
          const hi = Math.max(...vals), lo = Math.min(...vals);
          const high = r.high.test(seg), low = r.low.test(seg);
          if (high && !low && mine < hi) bad = true;
          if (low && !high && mine > lo) bad = true;
          if (high && low) bad = mine < hi && mine > lo;
        }
      } else if (r.kind === 'sign') {
        const v = valueOf(g.key);
        if (v !== null) bad = v < 1 ? r.below1.test(seg) : v > 1 ? r.above1.test(seg) : false;
      }
      if (bad) broken.push({ rule: r.id, reason: r.reason });
    }
    out.push(broken.length
      ? { key: g.key, raw, ok: false, rule: broken.map((b) => b.rule).join(','), reason: `${g.key} (${meaning.label}): ${broken.map((b) => b.reason).join('; ')}. It means: ${meaning.definition}` }
      : { key: g.key, raw, ok: true, rule: null, reason: `quoted as ${meaning.label}` });
  }
  return out;
}

export interface CoverClaim {
  kind: string;
  span: [number, number];
  value?: unknown;
  side?: 'w' | 'b' | null;
}

export interface CoverContext {
  text: string;

  userColor: 'w' | 'b';

  boardless: boolean;

  gameRef: boolean;
}

const COUNT_AFTER = /^\s*(?:games?|moves?|times|blunders?|mistakes?|losses|wins|draws|positions|long\s+thinks?|thinks|tactics|forks|of\s+(?:them|those|these|your|his|the|all))\b/i;

const LEAD_CUE_BEFORE = /\b(?:games?|positions?)\s+(?:where|in\s+which|when|that|after)\s+(?:\w+\s+){0,3}$|\b(?:from|reach(?:ed|ing|es)?|stood|standing|stand|hit|hitting|once|when(?:ever)?|if|after|at\s+least)\s+(?:\w+\s+){0,3}$/i;

const LEAD_CUE_AFTER = /^\s*(?:pawns?\s+)?(?:up\s+|ahead\s+)?(?:or\s+(?:better|more)|after\s+(?:your|his|one|move|each|the|a)\b|right\s+after\b)/i;

const SECONDS_CUE_BEFORE = /\b(?:under|below|less\s+than|over|above|more\s+than|at\s+least|of|from|to|and|between|than|within|in|past|beyond)\s+$/i;
const SECONDS_CUE_AFTER = /^\s*(?:or\s+(?:more|longer|less|under|over|above|below)|\+|of\s+thought|thinks?\b)/i;
const SECONDS_UNIT_AFTER = /^\s*(?:s|secs?|seconds?)\b|^\s*\+\s*(?:s|secs?|seconds?)?\b|^\s*(?:to|and|or)\s+\d+\s*(?:s|secs?|seconds?|minutes?)\b/i;

function thresholdHere(cx: CoverContext, claim: CoverClaim, t: Threshold): boolean {
  const [a, b] = claim.span;
  const raw = cx.text.slice(a, b);
  const before = cx.text.slice(Math.max(0, a - 48), a);
  const after = cx.text.slice(b, b + 48);
  if (t.as === 'move') return /\b(?:move|ply)\s+$/i.test(before) || (/\b(?:after|past|beyond)\s+(?:the\s+first\s+)?$/i.test(before) && /^\s+(?:moves|plies)\b/i.test(after));

  const plusGames = t.as === 'lead' && /^\+/.test(raw) && /^\s*(?:games|positions)\b/i.test(after);
  if (plusGames) return true;
  if (COUNT_AFTER.test(after)) return false;
  switch (t.as) {
    case 'lead': {

      if (claim.kind === 'material') {
        if (!(Number(claim.value) > 0) || (claim.side && claim.side !== cx.userColor)) return false;
      } else {
        if (/^[-−]/.test(raw) || /\b(?:down|behind|minus)\s+(?:by\s+)?$/i.test(before) || /^\s*(?:pawns?\s+)?(?:down|behind)\b/i.test(after)) return false;
        const directed = /^\+/.test(raw) || /\b(?:up|ahead|plus)\s+(?:by\s+)?$/i.test(before) || /^\s*(?:pawns?\s+)?(?:up|ahead)\b|^\s*or\s+(?:better|more)\b/i.test(after);
        if (!directed) return false;
      }
      return LEAD_CUE_BEFORE.test(before) || LEAD_CUE_AFTER.test(after);
    }
    case 'seconds':
      if (claim.kind === 'clock') return SECONDS_CUE_BEFORE.test(before) || SECONDS_CUE_AFTER.test(after);
      return SECONDS_UNIT_AFTER.test(after);
    case 'points':
      return !/^[+\-−]/.test(raw) && /^\s*(?:or\s+more\s+)?(?:win\s*%\s*|winning[- ]chance\s+|percentage\s+|expected[- ]score\s+)?points?\b/i.test(after);
    case 'pawns':
      return /pawn|cp\b|centipawn/i.test(raw) || /^\s*(?:pawns?|centipawns?|cp)\b/i.test(after);
    case 'base':
      return /%/.test(raw) && /^\s*of\s+(?:the\s+|his\s+|your\s+)?(?:base|starting|initial|whole|total)\s+(?:time|clock)\b/i.test(after);
    default:
      return false;
  }
}

const OPPONENT_PLAYS_BEFORE = /\bopponents?(?:'s?)?\s+(?:\w+\s+)?(?:land|lands|landed|play|plays|played|find|finds|found|hit|hits|use|uses|used|execute\w*|deliver\w*|spring\w*|sprang|set\s+up|sets\s+up|pull\w*\s+off|got|get|gets)\s+(?:a\s+|an\s+|the\s+|\w+\s+)?$/i;
const ON_YOU_AFTER = /^\s+(?:on\s+)?(?:you|him)\b/i;

export function definitionCovers(groups: CiteGroup[], claim: CoverClaim, cx: CoverContext): boolean {
  return groups.some((g) => {
    if (!g.key || claim.span[0] < g.start || claim.span[1] > g.end) return false;
    const m = meaningOf(g.key);
    if (!m) return false;
    const v = typeof claim.value === 'number' ? Math.abs(claim.value) : Number.NaN;
    const threshold = () => m.thresholds.some((t) => t.value === v && thresholdHere(cx, claim, t));
    switch (claim.kind) {
      case 'number': case 'material': return threshold();
      case 'clock': return typeof claim.value === 'string' ? !!m.clockWords && (cx.boardless || !cx.gameRef) : threshold();
      case 'eval': return cx.boardless && !!m.evalWords && (claim.value === 'winning' || claim.value === 'clearlyBetter') && (!claim.side || claim.side === cx.userColor);
      case 'motif': {
        if (!(cx.boardless || !cx.gameRef) || !m.motifWords?.includes(String(claim.value))) return false;
        const before = cx.text.slice(Math.max(0, claim.span[0] - 48), claim.span[0]);
        return !OPPONENT_PLAYS_BEFORE.test(before) && !ON_YOU_AFTER.test(cx.text.slice(claim.span[1], claim.span[1] + 16));
      }
      default: return false;
    }
  });
}

const CONVERT_TOPIC = /\byour\s+conver(?:sion|ting)\b|\byou\s+(?:\w+\s+){0,2}converts?\b|\b(?:throw|throws|threw|throwing|blow|blows|blew|blowing|let|lets|letting|give|gives|gave|giving|fritter\w*|squander\w*)\s+(?:\w+\s+){0,2}(?:winning|won|good|better)\s+(?:positions|games)\b|\b(?:winning|won)\s+(?:positions|games)\s+(?:\w+\s+)?(?:slip|slips|slipped|get\s+away|got\s+away|go\s+wrong|went\s+wrong)\b|\brelax\w*\b[^.;:]{0,40}\b(?:ahead|winning|up\b|a\s+lead|better)|\b(?:ahead|winning)\b[^.;:]{0,40}\brelax\w*|\beasiest\s+(?:rating\s+)?points\b/i;

const LAND_COMPARE = /\bmore\s+(?:often\s+)?than\s+you\s+(?:land|find|play|spot|use|execute|get|create)\w*|\btactics?\s+victim\b|\bvictim\s+of\s+(?:more\s+)?tactics\b|\bopponents\b[^.;:]{0,60}\bmore\s+(?:often|tactics|tactical)\b[^.;:]{0,40}\bthan\s+(?:you|yours)\b/i;

const LAND_PLAYED = /\bopponents\b[^.;:]{0,40}\b(?:land|lands|landed|landing|punish\w*|exploit\w*|cash\w*\s+in)\b|\b(?:land|lands|landed)\s+(?:more\s+)?(?:tactics|tactical)\b/i;
const SPEED_WORDS = /\b(?:speed|fast|faster|quick\w*|slow\w*|think\w*|time|clock|hurr\w*|rush\w*|instant\w*|over-?think\w*|seconds?)\b/i;

const isPlus3 = (k: string) => k.startsWith('plus3.') || k === 'convert.plus3';
const isThink = (k: string) => /^(?:snap|trouble)\./.test(k);

const TOPIC_REASON = {
  conversion: 'how he converts winning positions is plus3.won (the share of the games where he stood +3 after his own move that he WON, his conversion rate), with plus3.drawn and plus3.lost: cite the one meant, in its words, or say nothing about it',
  compare: 'no statistic compares the tactics his opponents play with the tactics he plays: victim.ratio counts tactics his own mistakes allowed against tactics he missed, and tactics he played are counted nowhere',
  played: 'whether his opponents play the tactics he allows is tactics.punished (the share where the opponent\'s next move was the refutation\'s first move): cite it, or say nothing about it',
  speed: 'the think-time numbers are associations (long thinks come in hard positions), so they cannot say speed is or is not his problem or that playing fast or slow causes anything',
};

export function checkTopics(text: string, cites: Citation[]): MeaningVerdict[] {
  const keys = cites.map((c) => c.key).filter((k): k is string => !!k);
  const out: MeaningVerdict[] = [];
  const hit = (rule: string, re: RegExp) => {
    const m = re.exec(text);
    if (m) out.push({ key: null, raw: m[0], ok: false, rule, reason: TOPIC_REASON[rule as keyof typeof TOPIC_REASON] });
  };
  if (!keys.some(isPlus3)) hit('conversion', CONVERT_TOPIC);
  if (!keys.includes('victim.ratio')) hit('compare', LAND_COMPARE);
  if (!keys.includes('victim.ratio') && !keys.includes('tactics.punished')) hit('played', LAND_PLAYED);
  if (!keys.some(isThink) && SPEED_WORDS.test(text)) hit('speed', SPEED_DIAG);
  return out;
}

export function quotedMisread(clause: string): string | null {
  const corrected = LOSS_WORD.test(clause) || /\bnot\b|n't\b|\bnever\b|\binstead\b/i.test(clause);
  if ((CONVERT_TOPIC.test(clause) || CONVERSION_READING.test(clause)) && !corrected) return `${TOPIC_REASON.conversion}; an earlier figure is quoted to say what it really counted`;
  if (LAND_COMPARE.test(clause)) return TOPIC_REASON.compare;
  if (SPEED_DIAG.test(clause) && SPEED_WORDS.test(clause)) return TOPIC_REASON.speed;
  return null;
}
