import type { AheadId } from './ahead';
import type { Skeleton, StructureId } from './structures';
import type { PlayoutTarget } from './types';

export type Tint = 'key' | 'good' | 'bad';

export interface Show {

  fen?: string;
  squares?: Array<[string, Tint]>;
  arrows?: Array<[string, string, Tint]>;

  line?: string[];
}

export type Proof =
  | { by: 'board'; fen: string; line?: string[]; is: Array<[string, ...Array<string | number>]> }
  | { by: 'games'; key: string; n: number; of?: number; share?: number; score?: number; base?: number }
  | { by: 'engine'; fen: string; line?: string[]; move: string; min?: number; max?: number; best?: boolean }
  | { by: 'score'; fen: string; line?: string[]; min: number; max: number }
  | { by: 'game'; id: string;  at?: number; ply?: number; moves?: string[]; result?: string;  match?: { white: number; black: number; last: boolean; of: number } }
  | { by: 'quote'; slug: string; page: number }
  | { by: 'word'; word: string }
  | { by: 'task' };
export interface Say { text: string; proof: Proof[]; show?: Show }

export interface PlanSay extends Say {
  name: string;

  share: number; score: number;
}

export interface ReadSay {  lesson?: string;  title?: string; fen: string; side: 'white' | 'black'; ask: string; asked?: Proof[]; squares: string[]; miss: Say; says: Say[] }
export interface Stop {  ply: number; ask: string;  asked?: Proof[];  after: Say[] }

export type MineKind = AheadId | 'won' | 'clock' | 'slip' | 'finish' | 'pawns' | 'back' | 'outside';

export interface LessonShape {
  structure: StructureId | null;

  ahead?: AheadId;

  mine?: MineKind;

  opening?: string[][];

  side: 'white' | 'black';

  about: string;

  rule: Say;
  picture: {
    fen: string;

    from?: Array<{ name: string; line: string[] }>;

    ask?: { text: string; asked?: Proof[]; squares: string[]; miss: Say };
    says: Say[];
    show: Show;
  };
  ideas: Say[];
  plans: { fen: string; games: number;  skeleton: Skeleton | null; holder: 'white' | 'black';  colours?: true; score: { white: number; black: number }; white: PlanSay[]; black: PlanSay[] };

  reads?: ReadSay[];

  change: {  title?: string; fen: string; says: Say[] };
  model: { id: string;  start: number; why: Say[]; stops: Stop[];  notes?: Array<{ ply: number; says: Say[] }>; end: Say[] };

  playOn: { fen: string;  game: string; side: 'white' | 'black'; says: Say[]; target: PlayoutTarget };
}

export interface PawnLesson {
  courseId: string; lessonId: string; title: string; about: string;

  opening?: number;

  from?: number; to?: number;

  left?: number;
}
export type Reading =

  | { slug: string; page: number; why: string }

  | { buy: string; chapter: string }

  | { lesson: string; title: string; why: string };
