import { Link } from 'react-router-dom';
import type { CourseLesson } from '../../../../shared/types';
import { themeName } from '../../../../shared/puzzleThemes';
import { coveredItems, stillOpen, type ExerciseOutcome, type LessonStep } from '../../lib/lessonSteps';
import { Button } from '../../ui/Button';
import { Row, Rows } from '../../ui/Row';
import Keep from './Keep';
import { sentence } from './show';

interface WrapProps {
  lesson: CourseLesson; steps: LessonStep[]; outcome: Record<string, ExerciseOutcome>; goTo: (i: number) => void;
  done: boolean; allDone: boolean;  exam: boolean; saving: boolean; saveError: string; onMarkDone: (done: boolean) => void;
}

export default function Wrap(p: WrapProps) {
  const { lesson } = p;
  return (
    <div className="ls-wrap">
      <div className="ls-complete" aria-live="polite">
        <h2 className="sh-title">{lesson.shape ? 'Take this with you' : 'What this lesson covered'}</h2>
        {p.done
          ? <><strong className="reader-saved">Lesson done</strong><Button variant="quiet" size="sm" className="ls-undo" disabled={p.saving} onClick={() => p.onMarkDone(false)}>Undo</Button></>
          : <Button variant="plain" size="sm" disabled={p.saving} onClick={() => p.onMarkDone(true)}>{p.saving ? 'Saving' : 'Mark lesson done'}</Button>}
        {p.saveError && <p role="alert" className="feedback-bad">{p.saveError}</p>}
      </div>
      {lesson.shape ? <Idea {...p} rule={lesson.shape.rule.text} /> : <Covered {...p} />}
      {p.allDone && <p>That was the last open lesson of this course.{p.exam && ' Its exam is a separate check, on the page of the course.'}</p>}
      <Keep lesson={lesson} />
    </div>
  );
}

function Idea({ rule, steps, outcome, goTo }: WrapProps & { rule: string }) {
  const { of, solved, open } = stillOpen(steps, outcome);
  return (
    <>
      <p className="ls-rule">{sentence(rule)}</p>
      {of > 0 && <div className="ls-result">
        <p>You solved {solved === of ? `all ${of} positions` : `${solved} of the ${of} positions yourself`}.{open.length > 0 && ' Still open:'}</p>
        {open.length > 0 && <div className="ui-chips">{open.map((x) => <button key={x.step} type="button" className="ui-chip" onClick={() => goTo(x.step)}>{x.label}</button>)}</div>}
      </div>}
    </>
  );
}

function Covered({ lesson, steps, outcome, goTo }: WrapProps) {
  const themes = lesson.themes ?? [];
  return (
    <>
      <ul className="ls-covered"><Rows>
        {coveredItems(steps, outcome).map((it) => (
          <li key={it.label + it.step}><Row name={it.label} note={it.detail} onClick={() => goTo(it.step)} /></li>
        ))}
      </Rows></ul>
      {lesson.objectives?.length ? (
        <>
          <h3>After this lesson you can</h3>
          <ul className="ls-objectives">{lesson.objectives.map((o, k) => <li key={k}>{o}</li>)}</ul>
        </>
      ) : null}
      {themes.length > 0 && (
        <p className="ls-drills">Puzzles on this: {themes.map((t, i) => <span key={t}>{i ? ', ' : ''}<Link to={`/puzzles?theme=${t}`}>{themeName(t)}</Link></span>)}</p>
      )}
    </>
  );
}
