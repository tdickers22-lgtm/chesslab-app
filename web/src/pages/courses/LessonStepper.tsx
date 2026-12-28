import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom';
import { lessonUrl } from '../../../../shared/courseModules';
import { hasPage } from '../../../../shared/routes';
import type { CourseLesson } from '../../../../shared/types';
import {
  boardOf, canContinue, clickKeepsFocusOff, lessonSteps, mergeOutcome, resumeStep, stepKeyAction,
  type ExerciseOutcome, type LessonStep,
} from '../../lib/lessonSteps';
import Markdown from './Markdown';
import StepCredit from './StepCredit';
import Board from '../../components/Board';
import StepSplit, { LessonFrame } from './StepSplit';
import { ModelStep, PictureStep, PlansStep, ReadsStep, SaysStep } from './ShapeSteps';
import MineStep, { AheadLine, AheadStep, MineLine, OpeningLine, OpeningStep } from './MineStep';
import type { Back } from './PawnLessons';
import Wrap from './Wrap';
import { Button, ButtonLink } from '../../ui/Button';
import { keep, kept } from './kept';
import { usePageBar } from '../../ui/Page';
import { usePhone } from '../../lib/usePhone';
import { marksOf, sentence } from './show';
import PlayoutBoard from '../../components/PlayoutBoard';
import { ExercisePlayer, GameViewer, LineViewer, StudyDiagram } from './LessonBoards';

export interface LessonStepperProps {
  courseId: string;
  courseTitle: string;
  lesson: CourseLesson;
  lessonIndex: number;
  lessonCount: number;
  moduleTitle?: string;

  moduleHref: string;

  initialStep: unknown;
  done: boolean;
  allDone: boolean;

  exam: boolean;
  saving: boolean;
  saveError: string;
  bookmarkError: boolean;
  nextLessonTitle: string | null;

  pathNext?: { courseId: string; lessonId: string; title: string } | null;
  onMarkDone: (done: boolean) => void;
  onNextLesson: () => void;

  onStep: (index: number) => void;

  initialOutcome?: Record<string, ExerciseOutcome>;
  onOutcome?: (outcome: Record<string, ExerciseOutcome>) => void;
}

const KICKER: Record<LessonStep['kind'], string> = {
  text: 'Reading', diagram: 'Position', line: 'Line', game: 'Game', exercise: 'Practice', wrap: 'Wrap-up',
  picture: 'The picture', ideas: 'The idea', plans: 'The plans', reads: 'Read it yourself', change: 'What changes it', model: 'One whole game', playon: 'Play it on', mine: 'Your games',
};

function stepLabel(s: LessonStep): string {
  if (s.kind === 'exercise') return `${'why' in s.exercise ? 'Your turn' : 'Practice'} ${s.index + 1} of ${s.of}`;
  if (s.kind === 'game' && s.game) return `${s.game.white} vs ${s.game.black}`;
  if (s.kind === 'reads' && s.shape.opening) return 'The moves to know';
  if (s.kind === 'change') return s.shape.change.title ?? KICKER.change;
  return KICKER[s.kind];
}

export default function LessonStepper(p: LessonStepperProps) {
  const { lesson } = p;
  const steps = useMemo(() => lessonSteps(lesson), [lesson]);
  const navigate = useNavigate(), way = useNavigationType();

  const from = (useLocation().state as { back?: Back } | null)?.back;

  const place = `at.${p.courseId}.${lesson.id}`;
  const [at, setAt] = useState(() => resumeStep((way === 'POP' ? kept<number>(place) : null) ?? p.initialStep, steps.length, p.done && way !== 'POP'));
  const [furthest, setFurthest] = useState(at);
  const [outcome, setOutcome] = useState<Record<string, ExerciseOutcome>>(() => {
    const out: Record<string, ExerciseOutcome> = {};
    for (const s of steps) if (s.kind === 'exercise' && p.initialOutcome?.[s.exercise.fen]) out[s.key] = p.initialOutcome[s.exercise.fen];
    return out;
  });
  const stageRef = useRef<HTMLDivElement>(null), phone = usePhone();
  const step = steps[Math.min(at, steps.length - 1)];
  const tried = useMemo(() => new Set(Object.keys(outcome)), [outcome]);

  const open = canContinue(step, tried) || (at < furthest && step.kind !== 'wrap');

  const tick = useRef({ done: p.done, undone: false, mark: p.onMarkDone });
  tick.current.done = p.done; tick.current.mark = p.onMarkDone;
  const goTo = useCallback((i: number) => {
    const n = Math.max(0, Math.min(steps.length - 1, i));
    setAt(n);
    setFurthest((f) => Math.max(f, n));

    if (n === steps.length - 1 && n > 0 && !tick.current.done && !tick.current.undone) tick.current.mark(true);
  }, [steps.length]);

  const after = p.pathNext !== undefined ? p.pathNext && { title: p.pathNext.title, go: () => navigate(lessonUrl(p.pathNext!.courseId, p.pathNext!.lessonId)) }
    : p.nextLessonTitle ? { title: p.nextLessonTitle, go: p.onNextLesson } : null;
  const leave = useRef(after); leave.current = after;

  const within = useRef<(() => boolean) | null>(null);
  const next = useCallback(() => { if (open) { if (!within.current?.()) goTo(at + 1); } else if (step.kind === 'wrap' && !p.saving) leave.current?.go(); }, [open, at, goTo, step.kind, p.saving]);
  const back = useCallback(() => goTo(at - 1), [at, goTo]);

  const onStep = useRef(p.onStep);
  onStep.current = p.onStep;
  const opened = useRef(at);
  useEffect(() => {
    keep(place, at);
    if (opened.current !== at) { opened.current = -1; onStep.current(at); }

    for (const el of [stageRef.current, stageRef.current?.closest('main')]) el?.scrollTo?.({ top: 0 });
  }, [at, place]);

  const keyState = useRef({ next, back, kind: step?.kind });
  keyState.current = { next, back, kind: step?.kind };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = stepKeyAction({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, target: e.target as HTMLElement | null }, keyState.current.kind);
      if (!action) return;
      e.preventDefault();

      if (e.repeat) return;
      if (action === 'next') keyState.current.next(); else keyState.current.back();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const onOutcome = useRef(p.onOutcome);
  onOutcome.current = p.onOutcome;
  const firstOutcome = useRef(true);
  useEffect(() => {
    if (firstOutcome.current) { firstOutcome.current = false; return; }
    const byFen: Record<string, ExerciseOutcome> = {};
    for (const s of steps) if (s.kind === 'exercise' && outcome[s.key]) byFen[s.exercise.fen] = outcome[s.key];
    onOutcome.current?.(byFen);
  }, [outcome, steps]);

  const record = useCallback((key: string, o: ExerciseOutcome) => {
    setOutcome((prev) => {

      const keep = mergeOutcome(prev[key], o);
      return keep === prev[key] ? prev : { ...prev, [key]: keep };
    });
  }, []);

  const credit = step.kind !== 'wrap' ? <StepCredit key={step.key} credit={step.credit} asides={step.asides} /> : null;
  const part = step.credit?.part;

  const hint: { text: string; kbd?: boolean } = p.bookmarkError ? { text: 'Your place could not be saved. The lesson link still works.' }
    : step.kind === 'exercise' && !open ? { text: step.exercise.kind === 'playout' ? 'Make a move first' : 'Make a move, or show the move' }
    : (step.kind === 'picture' || step.kind === 'reads') && !open ? { text: `${phone ? 'Tap' : 'Click'} a square, or press Show me` }
    : step.kind === 'game' || step.kind === 'line' ? { text: 'Left and right step the moves, Enter continues', kbd: true }
    : step.kind === 'wrap' ? { text: after ? `Next: ${after.title}` : '' } : { text: 'Enter continues', kbd: true };

  const keepFocus = (e: MouseEvent) => { if (clickKeepsFocusOff(e.target as Element)) e.preventDefault(); };

  usePageBar(lesson.title);
  const head = (
    <header className="ls-head">
      <div className="ls-where">
        {from && <Link className="ls-back" to={from.to}>{from.label}</Link>}
        <Link to={p.moduleHref} title={p.moduleTitle}>{p.courseTitle}</Link>
        <span>Lesson {p.lessonIndex + 1} of {p.lessonCount}{p.done ? ', done' : ''}</span>
        <span className="ls-count" aria-live="polite">Step {at + 1} of {steps.length}</span>
      </div>
      <div className="ls-progress" role="progressbar" aria-label="Lesson steps" aria-valuemin={1} aria-valuemax={steps.length} aria-valuenow={at + 1}>
        {steps.map((s, i) => (
          <button key={s.key} type="button" tabIndex={-1}
            className={`ls-seg${i < at ? ' done' : ''}${i === at ? ' cur' : ''}`}
            disabled={i > furthest} onClick={() => goTo(i)} aria-label={`Step ${i + 1}: ${stepLabel(s)}`} title={stepLabel(s)} />
        ))}
      </div>
    </header>
  );
  const nav = (
    <nav className="ls-nav" aria-label="Lesson steps">
      <Button variant="plain" onClick={back} disabled={at === 0}>Back</Button>
      {step.kind !== 'wrap' && (
        <Button className={`ls-continue${open ? '' : ' locked'}`} onClick={next} disabled={!open}
          title={open ? undefined : 'Make a move, or show the move, first'}>Continue</Button>
      )}
      {step.kind === 'wrap' && (after
        ? <Button className="ls-continue ls-next" disabled={p.saving} onClick={after.go}>Next lesson</Button>
        : <ButtonLink className="ls-continue" to={p.moduleHref}>All lessons</ButtonLink>)}
      {hint.text && <span className={`ls-nav-hint${hint.kbd ? ' keys' : ''}`} role={p.bookmarkError ? 'status' : undefined}>{hint.text}</span>}
    </nav>
  );

  const near = boardOf(steps, at);
  const read = (children: ReactNode, cls = '') => near && (
    <StepSplit look={near} board={<Board fen={near.fen} orientation={near.side} />}><div className={`ls-read${cls}`}>{children}</div></StepSplit>
  );
  const shape = 'shape' in step ? step.shape : null;

  return (
    <LessonFrame.Provider value={{ head, nav, onNext: next, onBack: at > 0 ? back : undefined }}>
      <div className="lesson-steps" data-step-kind={step.kind} data-step={at} onMouseDown={keepFocus}>
        <div className="ls-stage" ref={stageRef}>
          {step.kind === 'text' && read(<>
            {part && <p className="ls-kicker">Part {part.index} of {part.of}</p>}
            <Markdown md={step.md} className="ls-text" />
            {credit}
          </>)}
          {step.kind === 'diagram' && <StudyDiagram key={step.key} fen={step.fen} md={step.md}>{credit}</StudyDiagram>}
          {step.kind === 'line' && <LineViewer key={step.key} fen={step.fen} sans={step.sans} md={step.md}>{credit}</LineViewer>}
          {step.kind === 'game' && (step.game
            ? <GameViewer key={step.key} game={step.game}>{credit}</GameViewer>

            : read(<><p className="feedback-bad">The game of this step is missing.</p>{credit}</>))}
          {step.kind === 'exercise' && (
            <ExercisePlayer key={`${lesson.id}-${step.key}`} ex={step.exercise} index={step.index} of={step.of} courseId={p.courseId} lessonId={lesson.id}
              intro={step.intro} tried={open} onOutcome={(o) => record(step.key, o)}>
              {credit}
            </ExercisePlayer>
          )}
          {shape && step.kind === 'picture' && <PictureStep key={step.key} shape={shape} title={lesson.title} seen={at < furthest || tried.has(step.key)} onTried={() => record(step.key, 'tried')} mine={shape.structure ? <MineLine courseId={p.courseId} lessonId={lesson.id} structure={shape.structure} /> : shape.opening ? <OpeningLine courseId={p.courseId} lessonId={lesson.id} side={shape.side} /> : shape.mine && <AheadLine courseId={p.courseId} lessonId={lesson.id} kind={shape.mine} />} />}
          {shape && step.kind === 'ideas' && <SaysStep key={step.key} title="The idea" fen={shape.picture.fen} says={shape.ideas} side={shape.side} show={shape.picture.show} />}
          {shape && step.kind === 'plans' && <PlansStep key={step.key} shape={shape} courseId={p.courseId} lessonId={lesson.id} />}
          {shape && step.kind === 'reads' && <ReadsStep key={step.key} reads={shape.reads!} moves={!!shape.opening} courseId={p.courseId} lessonId={lesson.id} within={within} onTried={() => record(step.key, 'tried')} />}
          {shape && step.kind === 'change' && <SaysStep key={step.key} title={shape.change.title ?? 'What changes it'} fen={shape.change.fen} says={shape.change.says} side={shape.side} />}
          {shape && step.kind === 'model' && lesson.games?.[0] && <ModelStep key={step.key} shape={shape} game={lesson.games.find((g) => g.id === shape.model.id) ?? lesson.games[0]} />}
          {shape && step.kind === 'playon' && (
            <PlayoutBoard key={step.key} initialFen={shape.playOn.fen} goal="win" target={shape.playOn.target} kicker="Play it on"
              says={<div className="sh-says">{shape.playOn.says.map((x) => <p key={x.text} className="sh-plain">{sentence(x.text)}</p>)}</div>}
              end={hasPage('Classics') && <p><Link className="ls-link" to={`/master-games?game=${encodeURIComponent(shape.playOn.game)}`}>See how the game went</Link></p>}
              onMoved={() => record(step.key, 'tried')} onDone={(ok) => record(step.key, ok ? 'solved' : 'tried')} />
          )}
          {shape && step.kind === 'mine' && (shape.structure ? <MineStep key={step.key} courseId={p.courseId} lessonId={lesson.id} structure={shape.structure} fallback={near} />
            : shape.opening ? <OpeningStep key={step.key} courseId={p.courseId} lessonId={lesson.id} side={shape.side} fallback={near} />
            : <AheadStep key={step.key} courseId={p.courseId} lessonId={lesson.id} kind={shape.mine!} fallback={near} />)}
          {step.kind === 'wrap' && near && (
            <StepSplit look={near} board={<Board fen={lesson.shape?.picture.fen ?? near.fen} orientation={lesson.shape?.side ?? near.side} overlays={marksOf(lesson.shape?.picture.show)} />}>
              <Wrap {...p} steps={steps} outcome={outcome} goTo={goTo} onMarkDone={(d) => { tick.current.undone = !d; p.onMarkDone(d); }} />
            </StepSplit>
          )}
        </div>
      </div>
    </LessonFrame.Provider>
  );
}
