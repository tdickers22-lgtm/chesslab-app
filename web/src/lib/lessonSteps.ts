import type { LessonShape } from '../../../shared/lessonShape';
import type { CourseExercise, CourseGame, CourseLesson } from '../../../shared/types';
import type { EngineNote, OpenSource, ProseBlock, ProvenanceKind } from '../../../shared/provenance';

export const STEP_WORDS = 110;

export const BOARD_TEXT_WORDS = 80;

export interface StepCredit {
  blockId: string;
  kind: ProvenanceKind;
  source?: OpenSource;

  part?: { index: number; of: number };

  origin?: 'july' | 'new';

  written?: boolean;
}

export function creditLabel(credit: Pick<StepCredit, 'kind' | 'origin' | 'written'>, general = false): string {
  if (credit.kind === 'mechanical') return `From ${general ? 'master games' : 'your games'} and verified data${credit.written ? ', with checked notes written for this lesson' : ''}`;
  if (credit.kind === 'open') return 'From the classics';
  return credit.origin === 'new' ? 'Written for this lesson, every claim checked' : 'Written by the model';
}
export type StepAside =
  | { kind: 'evidence'; blockId: string; md: string }
  | { kind: 'engine'; blockId: string; notes: EngineNote[] };

interface StepBase { key: string; credit: StepCredit | null; asides: StepAside[] }
export interface TextStep extends StepBase { kind: 'text'; md: string }
export interface DiagramStep extends StepBase { kind: 'diagram'; fen: string; md: string | null }
export interface LineStep extends StepBase { kind: 'line'; fen: string; sans: string[]; md: string | null }
export interface GameStep extends StepBase { kind: 'game'; gameId: string; game: CourseGame | null }
export interface ExerciseStep extends StepBase { kind: 'exercise'; index: number; of: number; exercise: CourseExercise; intro: string | null }
export interface WrapStep extends StepBase { kind: 'wrap' }

export interface ShapeStep extends StepBase { kind: 'picture' | 'ideas' | 'plans' | 'reads' | 'change' | 'model' | 'playon' | 'mine'; shape: LessonShape }
export type LessonStep = TextStep | DiagramStep | LineStep | GameStep | ExerciseStep | WrapStep | ShapeStep;
export type StepKind = LessonStep['kind'];

export const words = (s: string): number => (s.trim() ? s.trim().split(/\s+/).length : 0);
const norm = (s: string) => s.replace(/\s+/g, ' ').trim();

const ABBREV = new Set(['e.g', 'i.e', 'etc', 'vs', 'cf', 'st', 'dr', 'mr', 'mrs', 'no', 'nos', 'fig', 'ca', 'approx', 'jr', 'sr', 'ch', 'vol', 'ed', 'p', 'pp']);

const SAN_START = /^(?:\.\.\.|…)?(?:[KQRBN][a-h]?[1-8]?x?[a-h][1-8]|[a-h](?:x[a-h])?[1-8]|O-O)/;

export function sentences(paragraph: string): string[] {
  const text = norm(paragraph);
  if (!text) return [];
  const out: string[] = [];
  const re = /[.!?]["'”’)\]]*\s+(?=[A-Z0-9"'“‘(*\[])/g;
  let start = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    const end = m.index;
    const before = text.slice(start, end + 1);
    const token = (/(\S+)$/.exec(text.slice(0, end)) ?? ['', ''])[1];
    const bare = token.replace(/^["'(\[“‘]+/, '').toLowerCase();
    const after = text.slice(m.index + m[0].length);
    const isAbbrev = text[end] === '.' && (ABBREV.has(bare) || /^[a-z]$/i.test(bare) || /\.[a-z]$/i.test(bare));
    const isMoveNo = text[end] === '.' && /^\d+$/.test(bare) && SAN_START.test(after);
    if (isAbbrev || isMoveNo || !before.trim()) continue;
    out.push(text.slice(start, m.index + m[0].length).trim());
    start = m.index + m[0].length;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

export function splitParagraph(paragraph: string, max = STEP_WORDS): string[] {
  const text = norm(paragraph);
  const total = words(text);
  if (total <= max) return text ? [text] : [];
  const ss = sentences(text);
  if (ss.length < 2) return [text];
  const parts = Math.ceil(total / max);
  const target = total / parts;
  const out: string[] = [];
  let cur: string[] = [];
  let curW = 0;
  for (const s of ss) {
    const w = words(s);
    if (cur.length) {
      const over = curW + w > max;
      const closer = Math.abs(curW - target) <= Math.abs(curW + w - target);
      if (over || closer) { out.push(cur.join(' ')); cur = []; curW = 0; }
    }
    cur.push(s); curW += w;
  }
  if (cur.length) out.push(cur.join(' '));
  return out;
}

export function splitBullets(paragraph: string): { lead: string; items: string[] } {
  const text = norm(paragraph);
  const pairs: string[] = [];
  const masked = text.replace(/(^|[^*\w])\*(?=\S)([^*]*?\S)\*(?![*\w])/g, (_all, pre: string, body: string) => {
    pairs.push(`*${body}*`);
    return `${pre}\u0000${pairs.length - 1}\u0000`;
  });
  const restore = (s: string) => s.replace(/\u0000(\d+)\u0000/g, (_x, i: string) => pairs[Number(i)]).trim();
  const chunks = masked.split(/(?:^|\s+)\*\s*(?=[A-Z0-9"'(“])/);
  if (chunks.length < 2) return { lead: text, items: [] };
  const [lead, ...items] = chunks;
  return { lead: restore(lead), items: items.map(restore).filter(Boolean) };
}

type Segment =
  | { kind: 'text'; md: string }
  | { kind: 'fen'; fen: string }
  | { kind: 'line'; fen: string; sans: string[] }
  | { kind: 'game'; ref: string };

const TAG_RE = /(\[fen\][\s\S]*?\[\/fen\]|\[line[^\]]*\][\s\S]*?\[\/line\]|\[game\s+ref="[^"]+"\s*\])/g;

export function segments(md: string): Segment[] {
  const out: Segment[] = [];
  for (const piece of md.split(TAG_RE)) {
    if (!piece) continue;
    const game = /^\[game\s+ref="([^"]+)"\s*\]$/.exec(piece);
    if (game) { out.push({ kind: 'game', ref: game[1] }); continue; }
    const fen = /^\[fen\]([\s\S]*?)\[\/fen\]$/.exec(piece);
    if (fen) { out.push({ kind: 'fen', fen: fen[1].trim() }); continue; }
    const line = /^\[line(?:\s+fen="([^"]*)")?\]([\s\S]*?)\[\/line\]$/.exec(piece);
    if (line) {
      const sans = line[2].trim().split(/\s+/).filter((s) => s && !/^\d+\.+$/.test(s)).map((s) => s.replace(/^\d+\.+/, ''));
      out.push({ kind: 'line', fen: line[1] ?? '', sans });
      continue;
    }
    if (piece.trim()) out.push({ kind: 'text', md: piece });
  }
  return out;
}

export function textChunks(md: string, max = STEP_WORDS): string[] {
  const paras = md.split(/\n\s*\n+/).map((p) => p.trim()).filter(Boolean);
  const units: string[] = [];
  for (const p of paras) {
    if (/^#{2,3} /.test(p) || /^- /.test(p)) units.push(p);
    else units.push(...splitParagraph(p, max));
  }
  const out: string[] = [];
  let cur: string[] = [];
  let curW = 0;
  for (const u of units) {
    const w = words(u);
    const heading = /^#{2,3} /.test(u);
    const lastIsHeading = cur.length > 0 && /^#{2,3} /.test(cur[cur.length - 1]);
    if (cur.length && !lastIsHeading && (heading || curW + w > max)) { out.push(cur.join('\n\n')); cur = []; curW = 0; }
    cur.push(u); curW += w;
  }
  if (cur.length) out.push(cur.join('\n\n'));
  return out;
}

const isEvidence = (b: ProseBlock) => b.kind === 'mechanical' && !!b.facts?.some((f) => f.startsWith('ev:'));
const isPracticeNote = (b: ProseBlock) => b.kind === 'mechanical' && !!b.facts?.length
  && b.facts.some((f) => f.startsWith('practice:') || f.startsWith('exercise:'))
  && segments(b.md).every((s) => s.kind === 'text');

function creditOf(b: ProseBlock): StepCredit {
  const c: StepCredit = b.source ? { blockId: b.id, kind: b.kind, source: b.source } : { blockId: b.id, kind: b.kind };
  if (b.kind === 'model' && b.origin) c.origin = b.origin;
  if (b.kind === 'mechanical' && b.written?.length) c.written = true;
  return c;
}

export function lessonSteps(lesson: Pick<CourseLesson, 'id' | 'blocks' | 'content' | 'games' | 'exercises' | 'shape'>): LessonStep[] {
  if (lesson.shape) return shapeSteps(lesson.shape, lesson.exercises);
  const blocks: ProseBlock[] = lesson.blocks?.length
    ? lesson.blocks
    : [{ id: 'content', kind: 'model', md: lesson.content ?? '' }];
  const legacy = !lesson.blocks?.length;
  const steps: LessonStep[] = [];
  const pendingAsides: StepAside[] = [];
  let practiceNote: string | null = null;
  let practiceCredit: StepCredit | null = null;
  let n = 0;
  const nextKey = (kind: string) => `${kind}-${n++}`;
  const push = (s: LessonStep) => {
    if (pendingAsides.length && s.kind !== 'exercise' && s.kind !== 'wrap') s.asides.unshift(...pendingAsides.splice(0));
    steps.push(s);
  };

  for (const b of blocks) {
    if (isEvidence(b) && !legacy) { pendingAsides.push({ kind: 'evidence', blockId: b.id, md: b.md }); continue; }
    if (isPracticeNote(b) && !legacy && lesson.exercises.length && practiceNote === null) {
      practiceNote = norm(b.md); practiceCredit = creditOf(b); continue;
    }
    const credit = legacy ? null : creditOf(b);
    const fromBlock: LessonStep[] = [];
    let lastText: TextStep | null = null;
    for (const seg of segments(b.md)) {
      if (seg.kind === 'text') {
        for (const md of textChunks(seg.md)) {
          const t: TextStep = { kind: 'text', key: nextKey('text'), md, credit: credit && { ...credit }, asides: [] };
          fromBlock.push(t); lastText = t;
        }
        continue;
      }
      const c = credit && { ...credit };
      if (seg.kind === 'game') {

        lastText = null;
        const game = (lesson.games ?? []).find((g) => g.id === seg.ref) ?? null;
        fromBlock.push({ kind: 'game', key: nextKey('game'), gameId: seg.ref, game, credit: c, asides: [] });
        continue;
      }

      let md: string | null = null;
      if (lastText && fromBlock[fromBlock.length - 1] === lastText && words(lastText.md) <= BOARD_TEXT_WORDS) {
        md = lastText.md; fromBlock.pop();
      }
      lastText = null;
      if (seg.kind === 'fen') {
        fromBlock.push({ kind: 'diagram', key: nextKey('diagram'), fen: seg.fen, md, credit: c, asides: [] });
      } else {
        fromBlock.push({ kind: 'line', key: nextKey('line'), fen: seg.fen, sans: seg.sans, md, credit: c, asides: [] });
      }
    }

    const withText = fromBlock.filter((s) => s.kind === 'text' || ((s.kind === 'diagram' || s.kind === 'line') && s.md));
    if (credit && withText.length > 1) withText.forEach((s, i) => { if (s.credit) s.credit.part = { index: i + 1, of: withText.length }; });

    if (b.engineNotes?.length) {
      for (const note of b.engineNotes) {
        const holder = withText.find((s) => 'md' in s && s.md && norm(s.md).includes(norm(note.sentence))) ?? withText[0] ?? fromBlock[0];
        if (!holder) continue;
        const aside = holder.asides.find((a): a is Extract<StepAside, { kind: 'engine' }> => a.kind === 'engine');
        if (aside) aside.notes.push(note); else holder.asides.push({ kind: 'engine', blockId: b.id, notes: [note] });
      }
    }
    for (const s of fromBlock) push(s);
  }

  const total = lesson.exercises.length;
  lesson.exercises.forEach((exercise, index) => {
    push({
      kind: 'exercise', key: `exercise-${index}`, index, of: total, exercise,
      intro: index === 0 ? practiceNote : null, credit: index === 0 ? practiceCredit : null, asides: [],
    });
  });

  if (practiceNote !== null && !total) push({ kind: 'text', key: nextKey('text'), md: practiceNote, credit: practiceCredit, asides: [] });
  if (pendingAsides.length) {
    const host = [...steps].reverse().find((s) => s.kind !== 'exercise');
    if (host) host.asides.push(...pendingAsides.splice(0));
    else for (const a of pendingAsides.splice(0)) if (a.kind === 'evidence') steps.unshift({ kind: 'text', key: nextKey('text'), md: a.md, credit: { blockId: a.blockId, kind: 'mechanical' }, asides: [] });
  }
  steps.push({ kind: 'wrap', key: 'wrap', credit: null, asides: [] });
  return steps;
}

function shapeSteps(shape: LessonShape, exercises: CourseExercise[]): LessonStep[] {
  const part = (kind: ShapeStep['kind']): ShapeStep => ({ kind, key: kind, shape, credit: null, asides: [] });
  return [
    part('picture'), part('ideas'), ...(shape.reads?.length ? [part('reads')] : []), ...(shape.structure || shape.ahead ? [part('plans')] : []), part('change'), part('model'),
    ...exercises.map((exercise, index): ExerciseStep => ({ kind: 'exercise', key: `exercise-${index}`, index, of: exercises.length, exercise, intro: null, credit: null, asides: [] })),
    part('playon'), ...(shape.structure || shape.mine || shape.opening ? [part('mine')] : []),
    { kind: 'wrap', key: 'wrap', credit: null, asides: [] },
  ];
}

export function boardOf(steps: readonly LessonStep[], at: number): { fen: string; side: 'white' | 'black' } | null {
  const turn = (fen: string) => (fen.split(' ')[1] === 'b' ? 'black' as const : 'white' as const);
  const own = (s: LessonStep): { fen: string; side: 'white' | 'black' } | null => {
    if (s.kind === 'exercise') return { fen: s.exercise.fen, side: turn(s.exercise.fen) };
    if ((s.kind === 'diagram' || s.kind === 'line') && s.fen) return { fen: s.fen, side: turn(s.fen) };
    if ('shape' in s) return { fen: s.shape.picture.fen, side: s.shape.side };
    return null;
  };
  for (let i = Math.min(at, steps.length - 1); i >= 0; i--) { const b = own(steps[i]); if (b) return b; }
  for (let i = at + 1; i < steps.length; i++) { const b = own(steps[i]); if (b) return b; }
  return null;
}

export function resumeStep(stored: unknown, total: number, lessonDone = false): number {
  if (total <= 0) return 0;
  const n = typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 ? stored : 0;
  const clamped = Math.min(n, total - 1);
  return lessonDone && clamped === total - 1 ? 0 : clamped;
}

export function canContinue(step: LessonStep | undefined, tried: ReadonlySet<string>): boolean {
  if (!step || step.kind === 'wrap') return false;
  const asks = step.kind === 'exercise' || step.kind === 'reads' || (step.kind === 'picture' && !!step.shape.picture.ask);
  return !asks || tried.has(step.key);
}

export function lineMovesVisible(reached: number): boolean {
  return reached > 0;
}

export const OWNS_ARROWS: ReadonlySet<StepKind> = new Set<StepKind>(['game', 'line', 'model', 'exercise', 'picture', 'ideas', 'plans', 'reads', 'change', 'mine']);

export interface KeyLike { key: string; altKey?: boolean; ctrlKey?: boolean; metaKey?: boolean; shiftKey?: boolean; target?: { tagName?: string; isContentEditable?: boolean; type?: string } | null }

export const ENTER_OWN_TAGS: readonly string[] = ['BUTTON', 'A', 'SUMMARY'];

export const NO_CLICK_FOCUS = ENTER_OWN_TAGS.map((t) => t.toLowerCase()).join(', ');

export function clickKeepsFocusOff(target: { closest?: (selector: string) => unknown } | null | undefined): boolean {
  return !!target?.closest?.(NO_CLICK_FOCUS);
}

export function stepKeyAction(e: KeyLike, kind: StepKind | undefined): 'next' | 'back' | null {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const tag = (e.target?.tagName ?? '').toUpperCase();
  if (e.target?.isContentEditable || tag === 'TEXTAREA' || tag === 'SELECT') return null;
  if (tag === 'INPUT' && !['checkbox', 'radio', 'button'].includes(String(e.target?.type ?? '').toLowerCase())) return null;
  if (e.key === 'Enter') return ENTER_OWN_TAGS.includes(tag) || e.shiftKey ? null : 'next';
  if (kind && OWNS_ARROWS.has(kind)) return null;
  if (e.key === 'ArrowRight') return 'next';
  if (e.key === 'ArrowLeft') return 'back';
  return null;
}

export type ExerciseOutcome = 'tried' | 'shown' | 'solved';

export function mergeOutcome(was: ExerciseOutcome | undefined, next: ExerciseOutcome): ExerciseOutcome {
  return was === 'solved' || was === 'shown' ? was : next;
}

export interface CoveredItem { step: number; label: string; detail: string }

export function stillOpen(steps: readonly LessonStep[], outcome: Record<string, ExerciseOutcome>): { of: number; solved: number; open: Array<{ step: number; label: string }> } {
  const ex = steps.flatMap((s, i) => (s.kind === 'exercise' ? [{ step: i, label: `Position ${s.index + 1}`, ok: outcome[s.key] === 'solved', open: !outcome[s.key] || outcome[s.key] === 'tried' }] : []));
  const play = steps.flatMap((s, i) => (s.kind === 'playon' && outcome[s.key] !== 'solved' ? [{ step: i, label: 'Play it on' }] : []));
  return { of: ex.length, solved: ex.filter((x) => x.ok).length, open: [...ex.filter((x) => x.open).map(({ step, label }) => ({ step, label })), ...play] };
}

export function coveredItems(steps: LessonStep[], outcome: Record<string, ExerciseOutcome> = {}): CoveredItem[] {
  const out: CoveredItem[] = [];
  const reading = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.kind === 'text' || s.kind === 'diagram' || s.kind === 'line');
  if (reading.length) {
    const passages = new Set(reading.map(({ s }) => s.credit?.blockId ?? s.key));
    const authors = [...new Set(reading.map(({ s }) => s.credit?.source?.author).filter((a): a is string => !!a))];
    const boards = reading.filter(({ s }) => s.kind !== 'text').length;
    const bits = [`${passages.size} ${passages.size === 1 ? 'passage' : 'passages'}`];
    if (boards) bits.push(`${boards} ${boards === 1 ? 'position' : 'positions'}`);
    if (authors.length) bits.push(authors.join(', '));
    out.push({ step: reading[0].i, label: 'Reading', detail: bits.join(' · ') });
  }
  steps.forEach((s, i) => {
    if (s.kind !== 'game') return;
    const g = s.game;
    const year = (g?.date ?? '').slice(0, 4).replace(/\?/g, '');
    out.push({ step: i, label: 'Master game', detail: g ? `${g.white} vs ${g.black}${year ? `, ${year}` : ''}` : `game ${s.gameId}` });
  });

  const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
  steps.forEach((s, i) => {
    if (!('shape' in s)) return;
    if (s.kind === 'ideas') out.push({ step: 0, label: 'The picture and the idea', detail: many(s.shape.ideas.length, 'idea') });
    if (s.kind === 'reads') out.push({ step: i, label: s.shape.opening ? 'The moves to know' : 'Read it yourself', detail: `${s.shape.reads!.length} positions` });
    if (s.kind === 'plans') out.push({ step: i, label: 'The plans', detail: `${s.shape.plans.white.length} for White, ${s.shape.plans.black.length} for Black` });
    if (s.kind === 'model') out.push({ step: i, label: 'One whole game', detail: many(s.shape.model.stops.length, 'move') + ' to find' });
  });
  const ex = steps.map((s, i) => ({ s, i })).filter(({ s }) => s.kind === 'exercise');
  if (ex.length) {
    const solved = ex.filter(({ s }) => outcome[s.key] === 'solved').length;
    const shown = ex.filter(({ s }) => outcome[s.key] === 'shown').length;
    const bits = [`${ex.length} ${ex.length === 1 ? 'position' : 'positions'}`, `${solved} solved`];
    if (shown) bits.push(`${shown} shown`);
    out.push({ step: ex[0].i, label: 'Practice', detail: bits.join(' · ') });
  }
  steps.forEach((s, i) => {
    if (s.kind === 'playon') out.push({ step: i, label: 'Play it on', detail: outcome[s.key] === 'solved' ? 'You kept the advantage' : outcome[s.key] ? 'Tried' : 'Not played yet' });
    if (s.kind === 'mine') out.push({ step: i, label: 'Your games', detail: s.shape.structure ? 'The same pawns in your own games' : s.shape.opening ? 'This opening in your own games' : 'The same kind of game among your own' });
  });
  return out;
}
