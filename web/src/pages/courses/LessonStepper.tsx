import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { lessonUrl } from '../../../../shared/courseModules';
import type { CourseLesson } from '../../../../shared/types';
import {
  canContinue, clickKeepsFocusOff, coveredItems, lessonSteps, mergeOutcome, resumeStep, stepKeyAction,
  type ExerciseOutcome, type LessonStep,
} from '../../lib/lessonSteps';
import Markdown from './Markdown';
import StepCredit from './StepCredit';
import { LessonFrame } from './StepSplit';
import { Button, ButtonLink } from '../../ui/Button';
import { Row, Rows } from '../../ui/Row';
import { usePageBar } from '../../ui/Page';
import { themeName } from '../../../../shared/puzzleThemes';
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
  text: 'Reading', diagram: 'Position', line: 'Line', game: 'Master game', exercise: 'Practice', wrap: 'Wrap-up',
};

function stepLabel(s: LessonStep): string {
  if (s.kind === 'exercise') return `Practice ${s.index + 1} of ${s.of}`;
  if (s.kind === 'game' && s.game) return `${s.game.white} vs ${s.game.black}`;
  return KICKER[s.kind];
}

export default function LessonStepper(p: LessonStepperProps) {
  const { lesson } = p;
  const steps = useMemo(() => lessonSteps(lesson), [lesson]);
  const [at, setAt] = useState(() => resumeStep(p.initialStep, steps.length, p.done));
  const [furthest, setFurthest] = useState(at);
  const [outcome, setOutcome] = useState<Record<string, ExerciseOutcome>>(() => {
    const out: Record<string, ExerciseOutcome> = {};
    for (const s of steps) if (s.kind === 'exercise' && p.initialOutcome?.[s.exercise.fen]) out[s.key] = p.initialOutcome[s.exercise.fen];
    return out;
  });
  const stageRef = useRef<HTMLDivElement>(null);
  const step = steps[Math.min(at, steps.length - 1)];
  const tried = useMemo(() => new Set(Object.keys(outcome)), [outcome]);
  const open = canContinue(step, tried);

  const goTo = useCallback((i: number) => {
    const n = Math.max(0, Math.min(steps.length - 1, i));
    setAt(n);
    setFurthest((f) => Math.max(f, n));
  }, [steps.length]);
  const next = useCallback(() => { if (canContinue(step, tried)) goTo(at + 1); }, [step, tried, at, goTo]);
  const back = useCallback(() => goTo(at - 1), [at, goTo]);

  const onStep = useRef(p.onStep);
  onStep.current = p.onStep;
  useEffect(() => {
    onStep.current(at);
    stageRef.current?.scrollTo?.({ top: 0 });
  }, [at]);

  const keyState = useRef({ next, back, kind: step?.kind });
  keyState.current = { next, back, kind: step?.kind };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = stepKeyAction({ key: e.key, altKey: e.altKey, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, target: e.target as HTMLElement | null }, keyState.current.kind);
      if (!action) return;
      e.preventDefault();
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
    : step.kind === 'game' || step.kind === 'line' ? { text: 'Left and right step the moves, Enter continues', kbd: true }
    : step.kind === 'wrap' ? { text: '' } : { text: 'Enter continues', kbd: true };

  const keepFocus = (e: MouseEvent) => { if (clickKeepsFocusOff(e.target as Element)) e.preventDefault(); };

  usePageBar(lesson.title);
  const head = (
    <header className="ls-head">
      <div className="ls-where">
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
      {hint.text && <span className={`ls-nav-hint${hint.kbd ? ' keys' : ''}`} role={p.bookmarkError ? 'status' : undefined}>{hint.text}</span>}
    </nav>
  );
  const read = (children: ReactNode, cls = '') => (
    <div className="ls-textstep">
      <div className="ls-scroll">{head}<div className={`ls-read${cls}`}>{children}</div></div>
      {nav}
    </div>
  );

  return (
    <LessonFrame.Provider value={{ head, nav }}>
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
              intro={step.intro} onOutcome={(o) => record(step.key, o)}>
              {credit}
            </ExercisePlayer>
          )}
          {step.kind === 'wrap' && read(<Wrap {...p} steps={steps} outcome={outcome} goTo={goTo} />, ' ls-wrap')}
        </div>
      </div>
    </LessonFrame.Provider>
  );
}

function Wrap(p: LessonStepperProps & { steps: LessonStep[]; outcome: Record<string, ExerciseOutcome>; goTo: (i: number) => void }) {
  const items = coveredItems(p.steps, p.outcome);
  const themes = p.lesson.themes ?? [];
  return (
    <>
      <h2>What this lesson covered</h2>
      <ul className="ls-covered"><Rows>
        {items.map((it) => (
          <li key={it.label + it.step}><Row name={it.label} note={it.detail} onClick={() => p.goTo(it.step)} /></li>
        ))}
      </Rows></ul>
      {p.lesson.objectives?.length ? (
        <>
          <h3>After this lesson you can</h3>
          <ul className="ls-objectives">{p.lesson.objectives.map((o, k) => <li key={k}>{o}</li>)}</ul>
        </>
      ) : null}
      {themes.length > 0 && (
        <p className="ls-drills">Puzzles on this: {themes.map((t, i) => <span key={t}>{i ? ', ' : ''}<Link to={`/puzzles?theme=${t}`}>{themeName(t)}</Link></span>)}</p>
      )}
      <div className="ls-complete" aria-live="polite">
        {p.done
          ? <p><strong className="reader-saved">Lesson done.</strong> It is saved.</p>
          : <p>Mark it done when you have worked through the reading and the positions.</p>}
        {p.saveError && <p role="alert" className="feedback-bad">{p.saveError}</p>}
        <div className="ls-complete-actions">
          {!p.done && <Button disabled={p.saving} onClick={() => p.onMarkDone(true)}>{p.saving ? 'Saving' : 'Mark lesson done'}</Button>}
          {p.pathNext !== undefined
            ? p.pathNext && <ButtonLink variant={p.done ? 'main' : 'plain'} className="ls-next" to={lessonUrl(p.pathNext.courseId, p.pathNext.lessonId)}>Next: {p.pathNext.title}</ButtonLink>
            : p.nextLessonTitle && <Button variant={p.done ? 'main' : 'plain'} disabled={p.saving} onClick={p.onNextLesson}>Next lesson</Button>}
          <ButtonLink variant="quiet" to={p.moduleHref} className="ls-module-link">All lessons</ButtonLink>
          {p.done && <Button variant="quiet" className="ls-undo" disabled={p.saving} onClick={() => p.onMarkDone(false)}>{p.saving ? 'Saving' : 'Mark not done'}</Button>}
        </div>
        {p.allDone && <p>Every lesson of this course is done. The exam is a separate check.</p>}
      </div>
    </>
  );
}
