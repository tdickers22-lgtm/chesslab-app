import { moveName, viewSide } from '../lib/settings';
import { courseModules, lessonUrl } from '../../../shared/courseModules';
import LessonStepper from './courses/LessonStepper';
import PawnPicture from './courses/PawnPicture';
import { uciApply, type ExerciseOutcome } from './courses/LessonBoards';
import { firstUnfinished } from '../lib/courseResume';
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams, useNavigate, useLocation, Link } from 'react-router-dom';
import { api } from '../lib/api';
import Board from '../components/Board';
import { useStudyBusy } from '../lib/studyTracker';
import type { Course, CourseLesson } from '../../../shared/types';
import { Button, ButtonLink } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { Page, usePageBar } from '../ui/Page';
import { StepBar, ToMove } from '../ui/StepBar';
import { TrainerLayout } from '../ui/TrainerLayout';
import { Verdict } from '../ui/Verdict';
import './courseview.css';

const LOCAL_STEPS = 'chesslab.lessonSteps';
function localStep(lessonId: string): number | null {
  try {
    const v = (JSON.parse(localStorage.getItem(LOCAL_STEPS) ?? '{}') as Record<string, number>)[lessonId];
    return typeof v === 'number' ? v : null;
  } catch { return null; }
}
function saveLocalStep(lessonId: string, step: number) {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_STEPS) ?? '{}') as Record<string, number>;
    delete all[lessonId];
    all[lessonId] = step;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete all[k];
    localStorage.setItem(LOCAL_STEPS, JSON.stringify(all));
  } catch {  }
}

const LOCAL_OUTCOMES = 'chesslab.lessonOutcomes';
type Outcomes = Record<string, ExerciseOutcome>;
function localOutcomes(lessonId: string): Outcomes {
  try {
    const v = (JSON.parse(localStorage.getItem(LOCAL_OUTCOMES) ?? '{}') as Record<string, Outcomes>)[lessonId];
    return v && typeof v === 'object' ? v : {};
  } catch { return {}; }
}
function saveLocalOutcomes(lessonId: string, outcome: Outcomes) {
  try {
    const all = JSON.parse(localStorage.getItem(LOCAL_OUTCOMES) ?? '{}') as Record<string, Outcomes>;
    delete all[lessonId];
    all[lessonId] = outcome;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 60))) delete all[k];
    localStorage.setItem(LOCAL_OUTCOMES, JSON.stringify(all));
  } catch {  }
}

type PathNext = { courseId: string; lessonId: string; title: string } | null;
type CoursePayload = Course & { resumeLessonId?: string | null; resumeStep?: number | null; doneLessons: string[]; yourGames?: { gameId: string; opponent: string; endTime: number; ply: number }[]; exam?: ExamMeta;

  pathNext?: Record<string, PathNext>;

  redirect?: { from: { courseId: string; lessonId: string | null }; lessonId: string | null; retired: boolean } };

interface ExamMeta { passRate: number; timeLimitSec: number | null; count: number }
interface ExamPos { index: number; fen: string; prompt: string; plies: number }

function ExamRunner({ courseId, title, meta, onDone }: { courseId: string; title: string; meta: ExamMeta; onDone: () => void }) {
  usePageBar(`Exam: ${title}`);
  const [flip, setFlip] = useState(false);
  const [runId, setRunId] = useState<number | null>(null);
  const [positions, setPositions] = useState<ExamPos[]>([]);
  const [at, setAt] = useState(0);
  const [fen, setFen] = useState('');
  const [played, setPlayed] = useState<string[]>([]);
  const [verdict, setVerdict] = useState<{ status: 'solved' | 'failed'; solution: string[] } | null>(null);
  const [results, setResults] = useState<boolean[]>([]);
  const [final, setFinal] = useState<{ correct: number; total: number; passed: boolean } | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ runId: number; exercises: ExamPos[] }>(`/courses/${courseId}/exam/start`, { json: {} })
      .then((r) => { setRunId(r.runId); setPositions(r.exercises); setFen(r.exercises[0]?.fen ?? ''); })
      .catch((e) => setError(String(e)));
  }, [courseId]);

  const pos = positions[at];
  const userColor = fen.includes(' w ') ? 'white' : 'black';

  useStudyBusy('course-exam', !!pos && !final);

  const advance = async () => {
    if (at + 1 >= positions.length) {
      const f = await api<{ correct: number; total: number; passed: boolean }>(`/courses/${courseId}/exam/finish`, { json: { runId } })
        .catch(() => null);
      if (f) setFinal(f);
      onDone();
      return;
    }
    setAt(at + 1); setFen(positions[at + 1].fen); setPlayed([]); setVerdict(null);
  };

  const onMove = async (from: string, to: string, promotion?: string) => {
    if (verdict || !pos || runId === null) return;
    const uci = from + to + (promotion ?? '');
    const applied = uciApply(fen, uci);
    if (!applied) return;
    const moves = [...played, uci];
    setPlayed(moves); setFen(applied.fen);
    const r = await api<{ status: string; reply?: string | null; solution?: string[] }>(
      `/courses/${courseId}/exam/answer`, { json: { runId, index: pos.index, moves } },
    ).catch(() => null);
    if (!r) return;
    if (r.status === 'continue' && r.reply) {
      const next = uciApply(applied.fen, r.reply);
      if (next) setTimeout(() => setFen(next.fen), 350);
      return;
    }
    if (r.status === 'solved' || r.status === 'failed') {
      setVerdict({ status: r.status, solution: r.solution ?? [] });
      setResults([...results, r.status === 'solved']);
    }
  };

  const giveUp = async () => {
    if (!pos || runId === null || verdict) return;
    const r = await api<{ solution: string[] }>(`/courses/${courseId}/exam/skip`, { json: { runId, index: pos.index } }).catch(() => null);
    setVerdict({ status: 'failed', solution: r?.solution ?? [] });
    setResults([...results, false]);
  };

  if (error) return <Page><EmptyState title="The exam did not start" body="The server gave no positions for it." action={<Button onClick={onDone}>Back to the course</Button>} /></Page>;
  if (final) {
    return (
      <Page>
        <h2>{final.passed ? 'You passed' : 'Not yet'}</h2>
        <p>You solved {final.correct} of {final.total}. {final.passed ? 'This course now counts as mastered.' : `${Math.round(meta.passRate * 100)} in 100 are needed. Work through the lessons again and sit it again.`}</p>
        <Button onClick={onDone}>Back to the course</Button>
      </Page>
    );
  }
  if (!pos) return <p className="loading">Getting the exam ready</p>;

  const last = at + 1 >= positions.length;
  return (
    <TrainerLayout
      board={<Board fen={fen} orientation={viewSide(userColor, flip)} movableColor={verdict ? 'none' : userColor} onMove={onMove} />}
      strip={<StepBar onFlip={() => setFlip(!flip)} />}
      actions={verdict
        ? <Button onClick={advance}>{last ? 'See the result' : 'Next position'}</Button>
        : <Button variant="plain" onClick={giveUp}>I do not see it</Button>}>
      <ToMove side={userColor} you />
      <p className="ui-prompt">{pos.prompt}</p>
      <p className="tl-foot">{pos.plies > 1 ? `${Math.ceil(pos.plies / 2)} moves to find.` : 'One move.'} Position {at + 1} of {positions.length}, {results.filter(Boolean).length} solved. {Math.round(meta.passRate * 100)} in 100 to pass.</p>
      {verdict && <Verdict tone={verdict.status === 'solved' ? 'right' : 'wrong'}
        title={verdict.status === 'solved' ? 'Solved' : 'Missed'}
      >{verdict.status === 'failed' && verdict.solution.length > 0 ? `The answer: ${verdict.solution.filter((_, i) => i % 2 === 0).join(' ')}` : null}</Verdict>}
    </TrainerLayout>
  );
}

export default function CourseView() {
  const { id, lessonId } = useParams();
  const navigate = useNavigate();
  const { hash, state: navState } = useLocation();
  const retiredFrom = (navState as { retiredFrom?: { courseId: string; lessonId: string | null } } | null)?.retiredFrom ?? null;
  const [params] = useSearchParams();
  const lessonParam = lessonId ?? params.get('lesson');
  const isLesson = Boolean(lessonParam);
  const [course, setCourse] = useState<CoursePayload | null>(null);
  const [lessonIdx, setLessonIdx] = useState(0);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [bookmarkError, setBookmarkError] = useState(false);
  const [examOpen, setExamOpen] = useState(false);
  const [courseRetired, setCourseRetired] = useState(false);

  useEffect(() => {
    let active = true;
    setLoadError(false);
    setExamOpen(false);
    setCourseRetired(false);
    api<CoursePayload>(`/courses/${id}${lessonParam ? `?lesson=${encodeURIComponent(lessonParam)}` : ''}`)
      .then(c => {
        if (!active) return;

        if (c.redirect && (c.id !== id || c.redirect.lessonId !== lessonParam)) {
          navigate(c.redirect.lessonId ? lessonUrl(c.id, c.redirect.lessonId) : `/courses/${encodeURIComponent(c.id)}`,
            { replace: true, state: c.redirect.retired ? { retiredFrom: c.redirect.from } : null });
          return;
        }
        const bookmark = c.resumeLessonId && !c.doneLessons.includes(c.resumeLessonId) ? c.resumeLessonId : null;
        const index = firstUnfinished(c.lessons ?? [], c.doneLessons ?? [], lessonParam ?? bookmark, id);
        setCourse(c); setLessonIdx(index); setSaveError('');
      })
      .catch((e) => { if (active) { setLoadError(true); setCourseRetired(e?.data?.retired === true); } });
    return () => { active = false; };
  }, [id, lessonParam]);

  useEffect(() => {
    if (isLesson || !course || !hash.startsWith('#module-')) return;
    document.getElementById(decodeURIComponent(hash.slice(1)))?.scrollIntoView({ block: 'nearest' });
  }, [isLesson, course, hash]);

  const lesson: CourseLesson | undefined = course?.lessons[lessonIdx];

  const saveStep = useCallback((step: number) => {
    if (!course || !lesson) return;
    saveLocalStep(lesson.id, step);
    api(`/courses/${course.id}/bookmark`, { json: { lessonId: lesson.id, step } })
      .then(() => setBookmarkError(false)).catch(() => setBookmarkError(true));
  }, [course?.id, lesson?.id]);

  if (loadError) return (
    <Page>{courseRetired
      ? <EmptyState title="This course is gone" body="It was part of an earlier version of your courses. The lessons you finished in it are kept in your history." action={<ButtonLink to="/learn">Your courses</ButtonLink>} />
      : <EmptyState title="This course did not load" body="Try again, or go back to your courses." action={<><Button onClick={() => window.location.reload()}>Try again</Button><ButtonLink variant="plain" to="/learn">Your courses</ButtonLink></>} />}
    </Page>
  );
  if (!course || (course.id !== id && !course.lessons.some(l => l.id.startsWith(id + '--')))) return <p className="loading">Loading</p>;
  const done = new Set(course.doneLessons);
  const examMeta = course.exam as ExamMeta | undefined;
  const allDone = course.lessons.every((l) => done.has(l.id));

  if (examOpen && examMeta) {
    return <ExamRunner courseId={course.id} title={course.title} meta={examMeta} onDone={() => setExamOpen(false)} />;
  }

  const markDone = async (isDone: boolean) => {
    if (saving || !lesson) return;
    setSaving(true); setSaveError('');
    try {
      const result = await api<{ done: string[] }>(`/courses/${course.id}/progress`, { json: { lessonId: lesson.id, done: isDone } });

      setCourse((c) => (c?.id === course.id ? { ...c, doneLessons: result.done } : c));
    } catch { setSaveError('That was not saved. Try again.'); }
    finally { setSaving(false); }
  };

  const selectLesson = (index: number) => {
    if (saving) return;
    setLessonIdx(index);
    navigate(lessonUrl(course.id, course.lessons[index].id));
  };

  const modules = courseModules(course, course.doneLessons);
  const currentModule = modules.find(m => m.lessons.some(l => l.id === lesson?.id));
  if (isLesson && lessonParam && !course.lessons.some(l => l.id === lessonParam || l.id === id + '--' + lessonParam)) return <Page><EmptyState title="No such lesson" body={`It is not in ${course.title}.`} action={<ButtonLink to={`/courses/${course.id}`}>All lessons</ButtonLink>} /></Page>;

  if (!isLesson) {
    const resume = course.resumeLessonId && !done.has(course.resumeLessonId) ? course.resumeLessonId : null;
    const nextLesson = allDone ? null : course.lessons[firstUnfinished(course.lessons, course.doneLessons, resume, id)];
    const hashModule = hash.startsWith('#module-') ? decodeURIComponent(hash.slice('#module-'.length)) : null;
    const openModule = modules.find(m => m.id === hashModule)?.id
      ?? modules.find(m => m.lessons.some(l => l.id === nextLesson?.id))?.id ?? modules[0]?.id;
    return <Outline {...{ course, modules, done, nextLesson, openModule, examMeta, allDone, retiredFrom: !!retiredFrom, resuming: done.size > 0 || !!resume, onExam: () => setExamOpen(true) }} />;
  }

  if (!lesson) return <p className="loading">Loading</p>;
  const initialStep = course.resumeLessonId === lesson.id && typeof course.resumeStep === 'number' ? course.resumeStep : localStep(lesson.id);
  return (
    <LessonStepper
      key={lesson.id}
      courseId={course.id}
      courseTitle={course.title}
      lesson={lesson}
      lessonIndex={lessonIdx}
      lessonCount={course.lessons.length}
      moduleTitle={currentModule?.title}
      moduleHref={`/courses/${encodeURIComponent(course.id)}${currentModule ? `#module-${encodeURIComponent(currentModule.id)}` : ''}`}
      initialStep={initialStep}
      done={done.has(lesson.id)}
      allDone={allDone}
      exam={!!examMeta}
      saving={saving}
      saveError={saveError}
      bookmarkError={bookmarkError}
      nextLessonTitle={course.lessons[lessonIdx + 1]?.title ?? null}
      pathNext={course.pathNext ? (course.pathNext[lesson.id] ?? null) : undefined}
      onMarkDone={markDone}
      onNextLesson={() => selectLesson(lessonIdx + 1)}
      onStep={saveStep}
      initialOutcome={localOutcomes(lesson.id)}
      onOutcome={(o) => saveLocalOutcomes(lesson.id, o)}
    />
  );
}

function Outline({ course, modules, done, nextLesson, openModule, examMeta, allDone, retiredFrom, resuming, onExam }: {
  course: CoursePayload; modules: { id: string; title: string; done: number; lessons: CourseLesson[] }[]; done: Set<string>; nextLesson: CourseLesson | null; openModule?: string;
  examMeta?: ExamMeta; allDone: boolean; retiredFrom: boolean; resuming: boolean; onExam: () => void;
}) {
  usePageBar(course.title);

  const pictures = course.lessons.length > 0 && course.lessons.every((l) => l.shape), [mine, setMine] = useState<{ of: number; lessons: Record<string, number>; side?: 'white' | 'black' } | null>(null);
  useEffect(() => {
    if (!pictures) return;
    let on = true;
    api<{ of: number; lessons: Record<string, number>; side?: 'white' | 'black' }>(`/courses/${course.id}/mine`).then((m) => { if (on) setMine(m); }).catch(() => {  });
    return () => { on = false; };
  }, [course.id, pictures]);
  return (
    <Page className={`course-outline${pictures ? ' with-pictures' : ''}`}>
      <div className="page-start">
        <p>{done.size} of {course.lessons.length} lessons done</p>
        <progress aria-label="Lessons done" value={done.size} max={course.lessons.length || 1} />
        {retiredFrom && <p role="status">The lesson you opened was part of an earlier version of your courses. This course took over its topic.</p>}
        <div className="outline-cta">
          {nextLesson
            ? <ButtonLink to={lessonUrl(course.id, nextLesson.id)}>{resuming ? 'Continue' : 'Start'}: {nextLesson.title}</ButtonLink>
            : <strong className="reader-saved">Every lesson done</strong>}
          {examMeta && <Button variant={allDone ? 'main' : 'plain'} onClick={onExam}>Take the exam</Button>}
        </div>
        {examMeta && <p className="tl-foot">The exam has {examMeta.count} positions. You need {Math.round(examMeta.passRate * 100)} in 100 to pass. It counts apart from the lessons.</p>}
      </div>
      {modules.map((module, i) => (

        <details key={module.id} id={`module-${module.id}`} open={pictures || module.id === openModule} className="outline-module">
          <summary>
            <strong>{i + 1}. {module.title}</strong>
            <span className="outline-module-count">{module.done} of {module.lessons.length}</span>
          </summary>
          <ol>
            {module.lessons.map(l => (
              <li key={l.id}>
                <Link to={lessonUrl(course.id, l.id)} className={l.id === nextLesson?.id ? 'is-next' : undefined}>
                  <span className={`outline-check${done.has(l.id) ? ' checked' : ''}`}>{done.has(l.id) ? 'Done' : course.lessons.indexOf(l) + 1}</span>
                  {pictures && l.shape && <PawnPicture fen={l.shape.picture.fen} side={l.shape.side} all={!l.shape.structure && !l.shape.reads?.some((r) => r.lesson)} />}
                  <span className="outline-lesson-title">{l.title}{l.shape && <small>{moveName(l.shape.about)}</small>}
                    {!!mine?.lessons[l.id] && <small className="outline-mine">In {mine.lessons[l.id]} of your last {mine.of.toLocaleString('en-GB')} games{mine.side && ` with ${mine.side === 'white' ? 'White' : 'Black'}`}</small>}</span>
                  <span className="outline-lesson-meta">{l.id === nextLesson?.id ? 'Next' : `${l.exercises.length} positions`}</span>
                </Link>
              </li>
            ))}
          </ol>
        </details>
      ))}
      {course.method?.refs?.length ? (
        <details className="reader-reference"><summary>Sources of this course</summary>{course.method.refs.map(ref => <p key={ref.url}><a href={ref.url} target="_blank" rel="noreferrer">{ref.author}, {ref.title}</a></p>)}</details>
      ) : null}
    </Page>
  );
}
