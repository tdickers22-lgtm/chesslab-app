import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { hubPages } from '../../../shared/routes';
import { lessonUrl } from '../../../shared/courseModules';
import { STUDY_TZ } from '../../../shared/study';
import { api } from '../lib/api';
import { Button, ButtonLink } from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { Page } from '../ui/Page';
import { Row, Rows } from '../ui/Row';
import Spinner from '../ui/Spinner';
import { lastRead } from './books/now';
import { useShelf } from './books/useShelf';

interface Step { id: string; title: string; summary: string; lessons: number; done: number; nextLesson: { id: string; title: string; minutes: number } | null; exam?: { passed: boolean; best: number; attempts: number } | null }
interface Plan {
  path: Step[]; library: { id: string; title: string; lessons: number }[]; next?: Step; asOf: string;
  resume?: { courseId: string; courseTitle: string; lessonId: string; title: string; step?: number | null } | null;
  carried?: { courseId: string; courseTitle: string; lessonId: string; title: string };

  earlier?: { lessons: number };
}

const exam = (e: Step['exam']) => (e?.passed ? ', exam passed' : e?.attempts ? `, exam ${Math.round(e.best * 100)}%` : '');

const KEPT = 'chesslab.courses';
type List = Pick<Plan, 'path' | 'library'>;
const kept = (): List | null => { try { const k = JSON.parse(localStorage.getItem(KEPT) ?? 'null'); return Array.isArray(k?.path) && Array.isArray(k?.library) ? k : null; } catch { return null; } };

export default function Learn() {
  const [plan, setPlan] = useState<Plan | null>(null), [error, setError] = useState(false), [last] = useState(kept);
  const load = () => { setError(false); api<Plan>('/courses/plan', { priority: 'high' }).then((p) => { setPlan(p); try { localStorage.setItem(KEPT, JSON.stringify({ path: p.path, library: p.library })); } catch {  } }).catch(() => setError(true)); };
  useEffect(load, []);
  const { resume, next } = plan ?? {}, reading = lastRead(useShelf().places);
  const step = resume ? { course: resume.courseTitle, title: resume.title, to: lessonUrl(resume.courseId, resume.lessonId), again: true, note: resume.step ? `Step ${resume.step + 1}` : '' }
    : next?.nextLesson ? { course: next.title, title: next.nextLesson.title, to: lessonUrl(next.id, next.nextLesson.id), again: false, note: `About ${next.nextLesson.minutes} minutes` } : null;
  const list: List | null = plan ?? (error ? null : last);

  const shared = new Set((list?.path ?? []).map((c) => c.summary).filter((s, i, all) => all.indexOf(s) !== i));
  return (
    <Page>
      {error && <EmptyState title="Your courses could not be loaded" action={<Button onClick={load}>Try again</Button>} />}
      {!plan && !error && <section className="ui-card next-lesson"><Spinner label="Loading your courses" /></section>}
      {step && (
        <section className="ui-card next-lesson" aria-label="Next lesson">
          <p className="ui-muted">{step.again ? 'Where you stopped' : 'Next lesson'}: {step.course}</p>
          <p className="ui-prompt">{step.title}</p>
          <p className="ui-row"><ButtonLink to={step.to}>{step.again ? 'Go on' : 'Start'}</ButtonLink><span className="ui-muted">{step.note}</span></p>
          {plan!.carried && !resume && <p className="ui-muted">Your place in the older courses moved to <Link to={lessonUrl(plan!.carried.courseId, plan!.carried.lessonId)}>{plan!.carried.title}</Link>.</p>}
        </section>
      )}
      <h2>Read and look up</h2>
      <Rows>{hubPages('learn').map((r) => <Row key={r.path} to={r.path} name={r.label} note={r.path === '/books' && reading ? `You are on page ${reading.place.page} of ${reading.book.title}` : r.description} />)}</Rows>
      {list && (
        <>
          <h2>Courses</h2>
          <Rows>
            {list.path.map((c) => (
              <Row key={c.id} to={`/courses/${c.id}`} name={c.title} note={shared.has(c.summary) ? undefined : c.summary}
                count={c.lessons > 0 && c.done === c.lessons ? `done${exam(c.exam)}` : `${c.done} of ${c.lessons}${exam(c.exam)}`} />
            ))}
            {list.library.map((c) => <Row key={c.id} to={`/courses/${c.id}`} name={c.title} note="Games the lessons use, with notes" count={`${c.lessons} games`} />)}
          </Rows>
          {plan && <p className="tl-foot">
            The order follows your analysed games up to {new Date(plan.asOf).toLocaleDateString('en-US', { timeZone: STUDY_TZ, month: 'long', day: 'numeric' })}.
            {plan.earlier?.lessons ? ` You also finished ${plan.earlier.lessons} ${plan.earlier.lessons === 1 ? 'lesson' : 'lessons'} in courses that were rebuilt since. They stay in your history.` : ''}
            {' '}<Link to="/progress?s=study">Your study time</Link>
          </p>}
        </>
      )}
    </Page>
  );
}
