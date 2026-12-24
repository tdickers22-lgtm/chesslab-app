import type { ModeNumbers } from './modes';
import type { ProseBlock, OpenSource } from './provenance';

export type Color = 'white' | 'black';
export type GameResult = 'win' | 'loss' | 'draw';
export type Phase = 'opening' | 'middlegame' | 'endgame';
export type Severity = 'inaccuracy' | 'mistake' | 'blunder';
export type Track = 'standard' | 'blind' | 'visualization';

export const MOTIFS = [
  'fork', 'pin', 'skewer', 'discoveredAttack', 'hangingPiece', 'trappedPiece',
  'mate', 'mateIn1', 'mateIn2', 'mateIn3', 'backRankMate', 'promotion',
  'deflection', 'attraction', 'sacrifice', 'defensiveMove', 'quietMove',
  'endgame', 'rookEndgame', 'pawnEndgame', 'queenEndgame', 'queenRookEndgame', 'bishopEndgame', 'knightEndgame',
  'opening', 'middlegame', 'advantage', 'crushing', 'exposedKing', 'kingsideAttack',
] as const;
export type Motif = string;

export interface Puzzle {
  id: string;
  fen: string;
  moves: string[];
  rating: number;
  rd?: number;
  themes: string[];
  pieceCount: number;
  gameUrl?: string;
}

export interface GameRow {
  id: string;
  url: string;
  endTime: number;
  timeClass: string;
  color: Color;
  result: GameResult;
  resultDetail: string;
  userRating: number;
  oppRating: number;
  oppName: string;
  eco: string | null;
  openingName: string | null;
  plyCount: number;
  pgn: string;
  analyzed: 0 | 1;
}

export interface Mistake {
  id: number;
  gameId: string;
  ply: number;
  fen: string;
  movePlayed: string;
  bestMove: string;
  evalBefore: number;
  evalAfter: number;
  cpLoss: number;
  severity: Severity;
  phase: Phase;
  motifs: string[];
  bestLine: string[];
}

export interface ThemeSkill {
  theme: string;
  alpha: number;
  beta: number;
  elo: number;
  eloRd: number;
  attempts: number;
  updated: number;
}

export interface Glicko { rating: number; rd: number; vol: number; games: number; }

export interface CoachConfig {
  color: Color;
  targetThemes: string[];
  engineElo: number;
}

export interface EngineEval {
  cp: number | null;
  mate: number | null;
  depth: number;
  pv: string[];
  bestMove: string;
}

export type Verdict = 'best' | 'equal' | 'playable' | 'wrong';
export interface Judgement {
  verdict: Verdict;

  equivalent: boolean;

  before: number | null;
  after: number | null;
  loss: number | null;

  played: string;
  bestUci: string | null;

  bestCp: number | null;
  playedCp: number | null;
  lossCp: number | null;
  source: 'rules' | 'tablebase' | 'engine' | null;

  missedMate?: number;

  reply?: string[];
  idea?: string | null;

  unavailable?: boolean;
  illegal?: boolean;
}

export interface CourseLesson {
  id: string;
  title: string;
  blocks?: ProseBlock[];
  content: string;
  themes?: string[];
  exercises: CourseExercise[];

  objectives?: string[];

  games?: CourseGame[];

  estMinutes?: number;

  practice?: 'authored';

  node?: string;

  rule?: string;

  build?: { manifest: string; at?: string; [k: string]: unknown };
}

export interface PlayoutTarget {

  holdPlies?: number;

  engine?: { depth: number; minCp: number };
}
export interface CourseExercise {
  accept?: string[][];
  goal?: {kind: 'mate'|'bestMove'|'holdDraw'|'winning'; n?:number};
  verification?: {method:string;depth?:number;multipv?:number;engine?:string;ts:string};
  explanationKind?: 'mechanical'|'open'|'model';
  kind?: 'move'|'playout';
  playoutGoal?: 'win'|'draw';
  playoutTarget?: PlayoutTarget;
  fen: string;
  solution: string[];
  prompt: string;
  fromGame?: string;

  source?: 'puzzle' | 'mistake' | 'master' | 'authored' | 'book';
  sourceRef?: string;
  rating?: number;
  themes?: string[];

  explanation?: string;

  drill?: 'line';
}

export interface CourseGame {
  id: string;
  white: string;
  black: string;
  result: string;
  event?: string;
  site?: string;
  date?: string;
  eco?: string;
  opening?: string;
  san: string[];
  headline?: string;
  orientation?: Color;
  annotations?: CourseGameNote[];
}
export interface CourseGameNote {
  ply: number;
  text: string;
  variation?: string[];
}

export type CourseTrack =
  | 'foundations' | 'tactics' | 'calculation' | 'strategy'
  | 'endgames' | 'openings' | 'classics' | 'practical';

export interface CourseModule { id: string; title: string; lessons: string[] }

export interface Course {
  credits?: OpenSource[];

  modules?: CourseModule[];
  pathOrder?: number;
  library?: boolean;
  method?: {summary:string;refs?:{author:string;title:string;year:number;url:string}[]};
  id: string;
  title: string;
  category: 'opening' | 'middlegame' | 'endgame' | 'tactics' | 'visualization';
  summary: string;
  lessons: CourseLesson[];

  tier?: 1 | 2 | 3 | 4 | 5;
  track?: CourseTrack;
  prereqs?: string[];
  eloBand?: [number, number];
  estMinutes?: number;
  goal?: string;

  exam?: CourseExam;
}
export interface CourseExam {
  passRate: number;
  timeLimitSec?: number;
  exercises: CourseExercise[];
}

export interface TrainNumbers {
  mistakesDue: number;
  rushBest: number | null;
  chances: number;
  openingsDue: number;
  decks: { wins: number; draws: number; convert: number };
  modes: ModeNumbers;

  sets: Array<{ id: number; name: string; spec: string }>;
}

export type ParkReason = 'old' | 'many' | 'unclear' | 'game' | 'line' | 'new';
export interface DeckStatus {
  live: number;
  parked: number;
  why: Partial<Record<ParkReason, number>>;

  undoUntil: number | null;
  undone: boolean;

  told: boolean;
  days: number;
  max: number;
}
export interface ParkedCard { id: number; why: ParkReason; gameId: string; ply: number | null; label: string | null; played: string | null; fen: string; opponent: string | null; ts: number }
