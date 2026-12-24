import type { Fact, ToolLine, GateReport, SentenceReport } from '../../shared/claims';

export type Side = 'w' | 'b';

export interface PlyInfo {

  ply: number;
  moveNo: number;
  mover: Side;
  isUser: boolean;
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;

  clock: number | null;

  think: number | null;

  esBefore: number | null;
  esAfter: number | null;

  bestUci: string | null;

  cls: string | null;
}

export type MomentKind = 'mine' | 'missed';

export interface KeyMoment {

  ply: number;
  kind: MomentKind;
  moveNo: number;
  san: string;
  fenBefore: string;
  fenAfter: string;

  esBefore: number;
  esAfter: number;

  drop: number;

  bestSan: string | null;
  bestLine: string[];

  bestForced: number;

  refutation: string[];
  refutationForced: number;

  materialDelta: number;
  tags: string[];

  verified: boolean;

  depth: number;
}

export interface KeyMoments {
  moments: KeyMoment[];

  verified: boolean;
}

export interface FocusFact {
  id: string;
  ply: number;
  moveNo: number;
  mover: Side;
  san: string;
  kind: MomentKind | 'focus';

  fields: Record<string, number>;
  verified: boolean;
  depth: number;
}

export interface ClockReading { ply: number; side: Side; seconds: number; rendered: string; think: number | null }

export interface ReviewContext {
  gameId: string;
  userColor: Side;

  ratings: Record<Side, number | null>;
  white: string;
  black: string;
  result: string;
  resultDetail: string | null;
  timeControl: string | null;
  eco: string | null;
  openingName: string | null;
  startFen: string;
  plies: PlyInfo[];

  series: Array<number | null>;
  clocks: ClockReading[];
  keyMoments: KeyMoments;
  focus: FocusFact[];

  movetext: string;
}

export interface ToolResult {
  id: string;
  tool: string;
  ok: boolean;
  output: Record<string, unknown>;
  facts: Fact[];
  lines: ToolLine[];

  fen: string | null;

  fields: Record<string, number>;

  evalOf?: { fen: string; score: ToolLine['score']; depth: number } | null;
  error?: string;
  ms: number;
}

export interface Trace {
  results: ToolResult[];

  calls: Array<{ id: string; tool: string; input: unknown; ms: number; ok: boolean }>;
}

export interface AnswerSentence {
  text: string;
  about?: { ply?: number; call?: string } | null;
}
export interface Answer {
  sentences: AnswerSentence[];
  showLine?: string | null;
}

export interface MetricCite {
  call: string;
  key: string | null;
  field: string;
  span: [number, number];
}

export interface RenderedSentence {
  text: string;
  about: { ply?: number; call?: string } | null;

  trusted: Array<[number, number]>;

  unresolved: string[];

  lineIds: string[];

  cites?: MetricCite[];
}

export interface GatedSentence {
  text: string;
  about: { ply?: number; call?: string } | null;
  label: 'checked' | 'general' | 'dropped';
  reasons: string[];
  claims: number;
  lineIds: string[];
}

export interface GateResult {
  sentences: GatedSentence[];
  kept: GatedSentence[];
  dropped: GatedSentence[];
  claimsChecked: number;
  reports: SentenceReport[];
}

export type BackendName = 'cli' | 'api' | 'codex' | 'key' | 'ollama' | 'fake' | 'card';

export interface LineView {
  id: string;
  fromFen: string;
  sans: string[];
  uci: string[];
  forcedPrefix: number;
  text: string;
}

export interface EngineCard {
  ply: number;
  moveNo: number;
  mover: Side;
  isUser: boolean;
  played: string;
  fenBefore: string;
  fenAfter: string;

  esBefore: number | null;
  esAfter: number | null;
  best: { san: string | null; line: LineView | null };
  refutation: LineView | null;

  materialSwing: number | null;
  tags: string[];

  source: string;
  depth: number;
  sentences: string[];

  lead?: number;
  ms: number;
}

export interface ReviewAnswer {
  turnId: number | null;
  question: string;
  sentences: GatedSentence[];
  showLine: string | null;
  lines: LineView[];
  card: EngineCard | null;

  footer: { claimsChecked: number; sentencesCut: number; repaired: boolean; reasons?: string[] };
  fallback: boolean;

  backend: BackendName;
  model: string | null;

  answeredBy?: string | null;
  latencyMs: number;
  toolCalls: number;
  error?: { kind: string; message: string } | null;

  rerouted?: Rerouted | null;
}

export interface Rerouted {

  from: BackendName;

  fromLabel: string;

  kind: RunnerErrorKind | 'walled';

  reason: string;

  until: number | null;
}

export type { GateReport };

export type ReviewEffortLevel = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export interface RunnerEvent {
  type: 'status' | 'tool';
  message?: string;
  tool?: string;
  id?: string;
  ok?: boolean;
  ms?: number;
}

export interface RunnerTurn {
  system: string;
  prompt: string;
  schema: Record<string, unknown>;
  session: import('./tools/index').ToolSession;
  model: string;
  effort: ReviewEffortLevel;
  signal?: AbortSignal;
  onEvent?: (e: RunnerEvent) => void;
}

export type RunnerErrorKind = 'quota' | 'auth' | 'timeout' | 'aborted' | 'busy' | 'unavailable' | 'error';

export interface RunnerError {
  kind: RunnerErrorKind;
  message: string;

  evidence?: string;

  resetAt?: number | null;
}

export interface RunnerResult {
  answer: Answer | null;

  raw: unknown;
  error: RunnerError | null;
  model: string;
  ms: number;
  usage?: { inputTokens?: number; outputTokens?: number; costUsd?: number } | null;
}

export interface Runner {
  name: BackendName;
  model: string;
  run(turn: RunnerTurn): Promise<RunnerResult>;
}
