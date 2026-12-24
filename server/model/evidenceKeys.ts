export const PHASES = ['opening', 'middlegame', 'endgame'] as const;
export type Phase = (typeof PHASES)[number];

export const THINK_BUCKETS = ['0-2', '2-4', '4-10', '10-30', '30-60', '60+'] as const;
export type ThinkBucket = (typeof THINK_BUCKETS)[number];
export const THINK_EDGES: readonly number[] = [0, 2, 4, 10, 30, 60, Infinity];

export const TACTICAL_TAGS = [
  'fork', 'pin', 'skewer', 'hangingPiece', 'discoveredAttack', 'sacrifice', 'promotion',
  'mate', 'backRankMate', 'mateIn1', 'mateIn2', 'mateIn3',
  'mateIn4', 'mateIn5', 'smotheredMate', 'doubleCheck', 'xRayAttack', 'advancedPawn', 'underPromotion',
] as const;
export type TacticalTag = (typeof TACTICAL_TAGS)[number];

export const ENDGAME_TAGS = [
  'endgame', 'rookEndgame', 'queenEndgame', 'queenRookEndgame', 'pawnEndgame', 'bishopEndgame', 'knightEndgame',
] as const;
export type EndgameTag = (typeof ENDGAME_TAGS)[number];

export type MotifTag = TacticalTag | `allowed:${TacticalTag}` | EndgameTag;
export const MOTIF_TAGS: readonly MotifTag[] = [
  ...TACTICAL_TAGS,
  ...TACTICAL_TAGS.map((t) => `allowed:${t}` as const),
  ...ENDGAME_TAGS,
];

export const VICTIM_TAGS: readonly TacticalTag[] = ['fork', 'pin', 'skewer', 'hangingPiece', 'discoveredAttack', 'sacrifice', 'promotion', 'mate'];

export type Color = 'white' | 'black';

export interface OpeningDef {
  color: Color;
  slug: string;
  label: string;
  prefixes?: readonly string[];
  includes?: readonly string[];
  eco?: readonly [string, string];
}

export const OPENINGS = [
  { color: 'white', slug: 'vienna', label: 'Vienna Game', prefixes: ['Vienna Game'] },
  { color: 'white', slug: 'vienna-gambit', label: 'Vienna Gambit', includes: ['Vienna Gambit'] },
  { color: 'white', slug: 'caro-kann', label: 'against the Caro-Kann', prefixes: ['Caro Kann'], eco: ['B10', 'B19'] },
  { color: 'white', slug: 'scandinavian', label: 'against the Scandinavian', prefixes: ['Scandinavian'] },
  { color: 'white', slug: 'sicilian', label: 'against the Sicilian', includes: ['Sicilian'] },
  { color: 'white', slug: 'french', label: 'against the French', prefixes: ['French'] },
  { color: 'white', slug: 'philidor', label: 'against the Philidor', prefixes: ['Philidor'] },
  { color: 'black', slug: 'caro-kann', label: 'Caro-Kann', prefixes: ['Caro Kann'], eco: ['B10', 'B19'] },
  { color: 'black', slug: 'caro-kann-exchange', label: 'Caro-Kann Exchange', prefixes: ['Caro Kann Defense Exchange'] },
  { color: 'black', slug: 'caro-kann-advance', label: 'Caro-Kann Advance', prefixes: ['Caro Kann Defense Advance'] },
  { color: 'black', slug: 'caro-kann-classical', label: 'Caro-Kann Classical', prefixes: ['Caro Kann Defense Classical'] },
  { color: 'black', slug: 'london', label: 'against the London', includes: ['London'] },
  { color: 'black', slug: 'sicilian', label: 'Sicilian', includes: ['Sicilian'] },
  { color: 'black', slug: 'queens-pawn', label: "against the Queen's Pawn", prefixes: ['Queens Pawn Opening'] },
] as const satisfies readonly OpeningDef[];

type OpeningOf<O> = O extends { color: infer C extends string; slug: infer S extends string } ? `${C}.${S}` : never;

export type OpeningId = OpeningOf<(typeof OPENINGS)[number]>;

export function openingId(o: OpeningDef): OpeningId {
  return `${o.color}.${o.slug}` as OpeningId;
}

export function openingMatches(o: OpeningDef, color: string, name: string | null, eco: string | null): boolean {
  if (color !== o.color) return false;
  const n = name ?? '';
  if (o.prefixes?.some((p) => n.startsWith(p))) return true;
  if (o.includes?.some((p) => n.includes(p))) return true;
  if (o.eco && eco && eco >= o.eco[0] && eco <= o.eco[1]) return true;
  return false;
}

export type EvidenceKey =
  | `loss.per100.${Phase | 'all'}`
  | `loss.undecided.${Phase | 'all'}`
  | `loss.share.${Phase}`
  | `acpl.${Phase | 'all'}`
  | 'snap.rr'
  | 'snap.shareMoves'
  | 'snap.shareBlunders'
  | `snap.table.${ThinkBucket}`
  | 'snap.calm.fast'
  | 'snap.calm.slow'
  | 'snap.calm.rr'
  | 'trouble.share'
  | 'trouble.blunders.in'
  | 'trouble.blunders.out'
  | 'trouble.snap.in'
  | 'trouble.snap.out'
  | 'accuracy.overall'
  | `accuracy.opening.${OpeningId}`
  | 'victim.ratio'
  | 'tactics.allowedPerGame'
  | 'tactics.missedPerGame'
  | 'tactics.punished'
  | 'convert.plus3'
  | 'plus3.won'
  | 'plus3.drawn'
  | 'plus3.lost'
  | 'plus3.lostOnTime'
  | `motif.n.${MotifTag}`
  | `motif.esPerGame.${MotifTag}`
  | `opening.${OpeningId}.n`
  | `opening.${OpeningId}.score`;

export const EVIDENCE_KEYS: readonly EvidenceKey[] = [
  ...[...PHASES, 'all' as const].map((p) => `loss.per100.${p}` as const),
  ...[...PHASES, 'all' as const].map((p) => `loss.undecided.${p}` as const),
  ...PHASES.map((p) => `loss.share.${p}` as const),
  ...[...PHASES, 'all' as const].map((p) => `acpl.${p}` as const),
  'snap.rr', 'snap.shareMoves', 'snap.shareBlunders',
  ...THINK_BUCKETS.map((b) => `snap.table.${b}` as const),
  'snap.calm.fast', 'snap.calm.slow', 'snap.calm.rr',
  'trouble.share', 'trouble.blunders.in', 'trouble.blunders.out', 'trouble.snap.in', 'trouble.snap.out',
  'accuracy.overall',
  ...OPENINGS.map((o) => `accuracy.opening.${openingId(o)}` as const),
  'victim.ratio', 'tactics.allowedPerGame', 'tactics.missedPerGame', 'tactics.punished',
  'convert.plus3', 'plus3.won', 'plus3.drawn', 'plus3.lost', 'plus3.lostOnTime',
  ...MOTIF_TAGS.map((t) => `motif.n.${t}` as const),
  ...MOTIF_TAGS.map((t) => `motif.esPerGame.${t}` as const),
  ...OPENINGS.flatMap((o) => [`opening.${openingId(o)}.n` as const, `opening.${openingId(o)}.score` as const]),
];

const KEY_SET: ReadonlySet<string> = new Set(EVIDENCE_KEYS);
export function isEvidenceKey(s: string): s is EvidenceKey {
  return KEY_SET.has(s);
}
