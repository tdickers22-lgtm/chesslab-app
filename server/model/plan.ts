import { lessonLink, plural, reviewMinutes, reviewable, shortTitle, plainText, SECONDS, type TodayState } from './today';

export const PLAN_MINUTES = [15, 30, 60] as const;
export type PlanMinutes = (typeof PLAN_MINUTES)[number];
export const SHARE = { review: 0.4, due: 0.2, endgames: 0.2, learn: 0.2 } as const;

const GAMES = 3;

export type BlockKind = 'review' | 'mistakes' | 'openings' | 'endgames' | 'lesson' | 'puzzles';
export interface PlanBlock {
  kind: BlockKind;
  minutes: number;

  goal: number;

  games?: Array<{ id: string; opponent: string }>;

  lesson?: { courseId: string; lessonId: string; title: string; step: number };
}

export interface DayPlan { date: string; ts: number; minutes: PlanMinutes; withLesson: boolean; blocks: PlanBlock[] }

export const lessonTurn = (before: DayPlan | null, date: string): boolean => (before ? (before.date === date ? before.withLesson : !before.withLesson) : true);

export interface Done { n: number; right?: number }
export interface DidToday {
  reviewed: ReadonlySet<string>;
  mistakes: Done; openings: Done; endgames: Done; puzzles: Done;

  lesson: { steps: number; finished: boolean };
}

export interface PlanRow { kind: BlockKind; title: string; detail: string; to: string; done: number; goal: number; finished: boolean }
export interface PlanView {
  minutes: PlanMinutes;
  rows: PlanRow[];

  next: PlanRow | null;

  summary: string[] | null;
}

type PlanState = Pick<TodayState, 'now' | 'date' | 'games' | 'drillDue' | 'openingsDue' | 'lesson'> & { step: number };

export function makePlan(state: PlanState, minutes: PlanMinutes, withLesson: boolean): DayPlan {
  const blocks: PlanBlock[] = [];
  let left: number = minutes;
  const mins = (n: number, s: number) => Math.max(1, Math.round((n * s) / 60));
  const put = (b: PlanBlock) => { if (b.goal > 0 && (b.minutes <= left || !blocks.length)) { blocks.push(b); left -= b.minutes; } };

  const games: NonNullable<PlanBlock['games']> = [];
  let time = 0;
  for (const g of reviewable(state).slice(0, GAMES)) {
    const m = reviewMinutes(g.moments.length);
    if (games.length && time + m > SHARE.review * minutes) break;
    games.push({ id: g.gameId, opponent: g.opponent ? plainText(g.opponent) : 'your opponent' });
    time += m;
  }
  put({ kind: 'review', minutes: time, goal: games.length, games });

  const total = Math.min(1, Math.max(0, minutes - time) / ((1 - SHARE.review) * minutes)) * minutes * 60;

  const due = SHARE.due * total, wrong = Math.min(state.drillDue ?? 0, Math.round(due / SECONDS.mistakes));
  put({ kind: 'mistakes', minutes: mins(wrong, SECONDS.mistakes), goal: wrong });
  const lines = Math.min(state.openingsDue, Math.floor((due - wrong * SECONDS.mistakes) / SECONDS.openings));
  if (lines >= 4 || !wrong) put({ kind: 'openings', minutes: mins(lines, SECONDS.openings), goal: lines });

  const endings = Math.round((SHARE.endgames * total) / SECONDS.endgames);
  put({ kind: 'endgames', minutes: mins(endings, SECONDS.endgames), goal: endings });

  if (withLesson && state.lesson) {
    const l = state.lesson, steps = Math.round((SHARE.learn * total) / SECONDS.lesson);
    put({ kind: 'lesson', minutes: mins(steps, SECONDS.lesson), goal: steps, lesson: { courseId: l.courseId, lessonId: l.lessonId, title: shortTitle(l.lessonTitle), step: state.step } });
  }
  put({ kind: 'puzzles', minutes: left, goal: Math.round((left * 60) / SECONDS.puzzles) });
  return { date: state.date, ts: state.now, minutes, withLesson, blocks };
}

const TITLE: Record<BlockKind, string> = { review: 'Review', mistakes: 'My mistakes', openings: 'Openings', endgames: 'Endgames', lesson: 'Lesson', puzzles: 'Puzzles' };

function row(b: PlanBlock, did: DidToday): PlanRow {
  const min = `about ${plural(b.minutes, 'minute')}`;
  const as = (detail: string, to: string, done: number): PlanRow => ({ kind: b.kind, title: TITLE[b.kind], detail: `${detail}, ${min}`, to, done: Math.min(done, b.goal), goal: b.goal, finished: done >= b.goal });
  switch (b.kind) {
    case 'review': {
      const games = b.games ?? [], open = games.find((g) => !did.reviewed.has(g.id)) ?? games[games.length - 1];
      const names = games.map((g) => g.opponent);
      return as(`Your ${games.length === 1 ? 'game' : 'games'} against ${names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0]}`,
        `/games/${encodeURIComponent(open?.id ?? '')}`, games.filter((g) => did.reviewed.has(g.id)).length);
    }
    case 'mistakes': return as(plural(b.goal, 'position'), '/puzzles/mistakes', did.mistakes.n);
    case 'openings': return as(`${plural(b.goal, 'position')} of your lines`, '/openings', did.openings.n);
    case 'endgames': return as(plural(b.goal, 'ending'), '/endgames/mixed', did.endgames.n);
    case 'puzzles': return as(plural(b.goal, 'puzzle'), '/puzzles?pool=new', did.puzzles.n);
    case 'lesson': return as(b.lesson!.title, lessonLink(b.lesson!), did.lesson.finished ? b.goal : did.lesson.steps);
  }
}

export function planView(plan: DayPlan | null, did: DidToday, date: string): PlanView | null {
  if (!plan || plan.date !== date || !plan.blocks.length) return null;
  const rows = plan.blocks.map((b) => row(b, did)), next = rows.find((r) => !r.finished) ?? null;
  return { minutes: plan.minutes, rows, next, summary: next ? null : summary(plan, did) };
}

function summary(plan: DayPlan, did: DidToday): string[] {
  const out: string[] = [], back: string[] = [];
  for (const b of plan.blocks) {
    if (b.kind === 'review') out.push(`${plural(b.goal, 'game')} reviewed.`);
    else if (b.kind === 'lesson') out.push(did.lesson.finished ? `The lesson ${b.lesson!.title} is finished.` : `${plural(did.lesson.steps, 'step')} further in ${b.lesson!.title}.`);
    else {
      const d = did[b.kind], word = { mistakes: 'position from your games', openings: 'position from your lines', endgames: 'ending', puzzles: 'puzzle' }[b.kind], many = { mistakes: 'positions from your games', openings: 'positions from your lines', endgames: 'endings', puzzles: 'puzzles' }[b.kind];
      out.push(`${d.right ?? 0} of ${plural(d.n, word, many)} right.`);
      const missed = d.n - (d.right ?? 0);
      if (missed > 0 && b.kind !== 'puzzles') back.push(plural(missed, { mistakes: 'mistake', openings: 'opening position', endgames: 'ending' }[b.kind]));
    }
  }
  if (back.length) out.push(`What you missed comes back in the next days: ${back.length > 1 ? `${back.slice(0, -1).join(', ')} and ${back[back.length - 1]}` : back[0]}.`);
  return out;
}

export function parsePlan(raw: string | null): DayPlan | null {
  try {
    const p = JSON.parse(raw || 'null') as DayPlan | null;
    return p && typeof p.date === 'string' && typeof p.ts === 'number' && Array.isArray(p.blocks) && (PLAN_MINUTES as readonly number[]).includes(p.minutes) ? { ...p, withLesson: !!p.withLesson } : null;
  } catch { return null; }
}
