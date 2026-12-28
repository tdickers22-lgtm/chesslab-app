import { STUDY_TZ } from '../../shared/study';
import { Router } from 'express';
import { readdirSync, readFileSync, existsSync, statSync } from 'fs';
import path from 'path';
import { Chess } from 'chess.js';
import { DATA_DIR, db, getMeta, setMeta } from '../db/index';
import { registerTruthFns } from '../db/sqlfns';
import { addCard } from '../model/index';
import { getEvidence } from './evidence';
import { renderEvidence } from '../../shared/text/evtokens';
import { bookmarkNow, currentLesson, lessonNow, progressNow, studyPath, pathV3Active, pathNextByLesson, type PathV3, type StudyBookmark } from '../model/studypath';
import { withTrueReviews } from '../model/courseReviews';
import { LAST_GAMES, myGamesOn, myPlans, myStructures } from '../model/structures';
import { isMineKind, myAhead, myWays } from '../model/ahead';
import { myOpening, openingCounts } from '../model/openingLessons';
import { lessonsOfGame, lessonsOfLine } from '../model/pawnLessons';
import { SKELETONS, type StructureId } from '../../shared/structures';
import { firstSans, gamesCount } from '../repertoire/games';
import { judge } from '../judge';
import { currentRapidRating } from '../model/points';
import { offsetForTarget } from '../model/themefit';
import { endgameTheme } from '../analysis/phase';
import type { Course, CourseLesson, CourseExercise } from '../../shared/types';

registerTruthFns(db);
const router = Router();

async function sound(fen: string, uci: string): Promise<boolean> {
  const v = await judge({ fen, uci, rating: currentRapidRating() });
  if (v.unavailable) throw new Error('no engine');
  return v.equivalent;
}
const COURSES_DIR = path.join(DATA_DIR, 'courses');

const fileCache = new Map<string, { mtime: number; course: Course }>();

let settled: { from: Course[]; out: Course[] } | null = null;

export function loadCourses(): Course[] {
  if (!existsSync(COURSES_DIR)) return [];
  const out: Course[] = [];
  for (const f of readdirSync(COURSES_DIR).sort()) {
    if (!f.endsWith('.json')) continue;
    const full = path.join(COURSES_DIR, f);
    try {
      const mtime = statSync(full).mtimeMs;
      const hit = fileCache.get(f);
      if (hit && hit.mtime === mtime) { out.push(hit.course); continue; }
      const course = JSON.parse(readFileSync(full, 'utf8'));

      if (!course || typeof course.id !== 'string' || !Array.isArray(course.lessons)) {
        console.error(`bad course file ${f}: missing id or lessons[]`);
        continue;
      }
      fileCache.set(f, { mtime, course });
      out.push(course);
    } catch (e) { console.error(`bad course file ${f}:`, (e as Error).message); }
  }
  if (!settled || settled.from.length !== out.length || settled.from.some((c, k) => c !== out[k])) settled = { from: out, out: withTrueReviews(out) };
  return settled.out;
}

function liveExercise(r:any):CourseExercise|null {try{const c=new Chess(r.fen);const u=r.best_move;c.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]});return{fen:r.fen,solution:[u],accept:[[u]],prompt:`From your game against ${r.opp_name??'your opponent'}, ${new Date(r.end_time*1000).toLocaleDateString('en-CA', { timeZone: STUDY_TZ })}, move ${Math.ceil(r.ply/2)}. Find a strong move.`,fromGame:r.game_id,source:'mistake',sourceRef:`${r.game_id}:${r.ply}`,themes:JSON.parse(r.motifs||'[]').map((t:string)=>t.replace(/^allowed:/,'')),verification:{method:'recorded-game-analysis',ts:'search-date-not-recorded'},explanationKind:'mechanical',goal:{kind:'bestMove'}}}catch{return null}}
function findExercise(course:Course,fen:string):CourseExercise|undefined {const compiled=course.lessons.flatMap(l=>l.exercises??[]).find(e=>e.fen===fen);if(compiled)return compiled;const row=db.prepare('SELECT m.*,g.opp_name,g.end_time FROM mistakes m JOIN games g ON g.id=m.game_id WHERE m.fen=? ORDER BY g.end_time DESC LIMIT 1').get(fen) as any;return row?liveExercise(row)??undefined:undefined}

export function studyLog(): Array<{ c: string; l: string; ts: number }> {
  try { const v = JSON.parse(getMeta('course_study_log') ?? '[]'); return Array.isArray(v) ? v : []; } catch { return []; }
}
function progress(): Record<string, string[]> {
  const raw=JSON.parse(getMeta('course_progress')??'{}') as Record<string,string[]>;
  try{const map=JSON.parse(readFileSync(path.join(DATA_DIR,'course_sources/course_map.json'),'utf8'));for(const [key,dest] of Object.entries(map.lessons??{}) as [string,{courseId:string;lessonId:string}][]){const sep=key.indexOf(':');const oldCourse=key.slice(0,sep),oldLesson=key.slice(sep+1);if(raw[oldCourse]?.includes(oldLesson)){raw[dest.courseId]=[...new Set([...(raw[dest.courseId]??[]),dest.lessonId])]}}}catch{}
  const all=loadCourses(),now=progressNow(all,raw);
  for(const c of all)if(now[c.id])now[c.id]=now[c.id].filter(id=>c.lessons.some(l=>l.id===id));
  return now;
}

const sourceCache = new Map<string, { mtime: number; value: unknown }>();
function sourceJson<T>(name: string): T | null {
  const f = path.join(DATA_DIR, 'course_sources', name);
  try {
    const mtime = statSync(f).mtimeMs;
    const hit = sourceCache.get(f);
    if (hit && hit.mtime === mtime) return hit.value as T;
    const value = JSON.parse(readFileSync(f, 'utf8')) as T;
    sourceCache.set(f, { mtime, value });
    return value;
  } catch { return null; }
}

function pathV3(): PathV3 | null { return sourceJson<PathV3>('path-v3.json'); }
type MapTarget = { courseId: string; lessonId: string } | { retired: true; reason?: string };
interface LessonMapV3 { courses?: Record<string, string>; lessons?: Record<string, MapTarget>; july?: Record<string, MapTarget>; julyCourses?: Record<string, string> }

export function resolveOldLink(courseId: string, lessonId: string | null, courses: Course[]): { courseId: string; lessonId: string | null; retired: boolean; legacy: boolean } | null {
  const byId = new Map(courses.map((c) => [c.id, c]));
  const has = (c: string, l?: string | null) => { const x = byId.get(c); return !!x && (!l || x.lessons.some((y) => y.id === l)); };
  const july = sourceJson<{ courses?: Record<string, string> }>('course_map.json');
  const current = july?.courses?.[courseId];
  if (current && has(current)) return { courseId: current, lessonId: null, retired: false, legacy: true };
  const m = sourceJson<LessonMapV3>('course_map_v3.json');
  if (!m) return null;
  let retired = false;
  if (lessonId) {
    for (const t of [m.lessons?.[`${courseId}/${lessonId}`], m.july?.[`${courseId}:${lessonId}`]]) {
      if (!t) continue;
      if ('courseId' in t) {
        const to = lessonNow(courses, t.courseId, t.lessonId);
        if (has(to.courseId, to.lessonId)) return { ...to, retired: false, legacy: false };
        if (has(t.courseId)) return { courseId: t.courseId, lessonId: null, retired: true, legacy: false };
      } else retired = true;
    }
    retired = true;
  }
  for (const to of [m.courses?.[courseId], current ? m.courses?.[current] : undefined, m.julyCourses?.[courseId]]) {
    if (to && to !== 'retired' && has(to)) return { courseId: to, lessonId: null, retired, legacy: false };
  }
  return null;
}

function earlierVersion(courses: Course[]): { lessons: number; courses: Array<{ id: string; lessons: number }> } {
  const m = sourceJson<LessonMapV3>('course_map_v3.json');
  let raw: Record<string, unknown> = {};
  try { raw = JSON.parse(getMeta('course_progress') ?? '{}'); } catch { raw = {}; }
  const loaded = new Set(courses.map((c) => c.id));
  const out: Array<{ id: string; lessons: number }> = [];
  for (const id of Object.keys(m?.courses ?? {})) {
    const ids = raw[id];
    if (loaded.has(id) || !Array.isArray(ids) || !ids.length) continue;
    out.push({ id, lessons: new Set(ids.filter((x) => typeof x === 'string')).size });
  }
  return { lessons: out.reduce((a, c) => a + c.lessons, 0), courses: out };
}

const DEFAULT_TIERS: Record<number, { title: string; band: string }> = {
  1: { title: 'Foundations', band: '1500-1700' },
  2: { title: 'Consolidation', band: '1700-1900' },
  3: { title: 'Advanced', band: '1900-2100' },
  4: { title: 'Master Craft', band: '2100-2300' },
  5: { title: 'Capstone', band: '2300+' },
};
interface CurriculumPlan {
  philosophy?: string;
  tiers?: Array<{ tier: number; title: string; eloBand?: number[]; goal?: string; exitCriteria?: string[] }>;
}
let planCache: { mtime: number; plan: CurriculumPlan } | null = null;
function curriculumPlan(): CurriculumPlan | null {
  const f = path.join(DATA_DIR, 'curriculum.json');
  try {
    const mtime = statSync(f).mtimeMs;
    if (planCache?.mtime === mtime) return planCache.plan;
    const plan = JSON.parse(readFileSync(f, 'utf8')) as CurriculumPlan;
    planCache = { mtime, plan };
    return plan;
  } catch { return null; }
}

function examStats(): Map<string, { attempts: number; best: number; passed: boolean; lastTs: number }> {
  const rows = db.prepare(`SELECT course_id, COUNT(*) n, MAX(CAST(correct AS REAL) / MAX(total,1)) best,
      MAX(passed) passed, MAX(finished_ts) last_ts
    FROM course_exam_runs WHERE finished_ts IS NOT NULL GROUP BY course_id`).all() as
    { course_id: string; n: number; best: number; passed: number; last_ts: number }[];
  return new Map(rows.map((r) => [r.course_id, { attempts: r.n, best: r.best ?? 0, passed: !!r.passed, lastTs: r.last_ts ?? 0 }]));
}

function statusOf(c: Course, doneCount: number, exam: { passed: boolean } | undefined, doneByCourse: Map<string, number>, byId: Map<string, Course>): string {
  const unmet = (c.prereqs ?? []).filter((p) => {
    const pc = byId.get(p);
    if (!pc) return false;
    return (doneByCourse.get(p) ?? 0) < pc.lessons.length;
  });
  if (unmet.length) return 'locked';
  if (doneCount === 0) return 'available';
  if (doneCount < c.lessons.length) return 'in-progress';
  return exam?.passed ? 'mastered' : 'complete';
}

function summarize(c: Course, prog: Record<string, string[]>, exams: ReturnType<typeof examStats>, doneByCourse: Map<string, number>, byId: Map<string, Course>) {
  const done = (prog[c.id] ?? []).filter((id) => c.lessons.some((l) => l.id === id)).length;
  const exam = exams.get(c.id);
  return {
    id: c.id, title: c.title, category: c.category, summary: c.summary,
    library: !!c.library, pathOrder:c.pathOrder, tier: c.tier, track: c.track, prereqs: c.prereqs ?? [], eloBand: c.eloBand,
    goal: c.goal, estMinutes: c.estMinutes,
    lessons: c.lessons.length,
    exercises: c.lessons.reduce((a, l) => a + (l.exercises?.length ?? 0), 0),
    games: c.lessons.reduce((a, l) => a + (l.games?.length ?? 0), 0),
    words: c.lessons.reduce((a, l) => a + (l.content ?? '').split(/\s+/).length, 0),
    hasExam: !!c.exam?.exercises?.length,
    examBest: exam?.best ?? null, examPassed: !!exam?.passed, examAttempts: exam?.attempts ?? 0,
    done,
    status: statusOf(c, done, exam, doneByCourse, byId),
  };
}

router.get('/', (_req, res) => {
  const prog = progress();
  const courses = loadCourses();
  const byId = new Map(courses.map((c) => [c.id, c]));
  const doneByCourse = new Map(courses.map((c) => [c.id, (prog[c.id] ?? []).length]));
  const exams = examStats();
  res.json(courses.map((c) => summarize(c, prog, exams, doneByCourse, byId)));
});

router.get('/curriculum', (_req, res) => {
  const prog = progress();
  const courses = loadCourses();
  const byId = new Map(courses.map((c) => [c.id, c]));
  const doneByCourse = new Map(courses.map((c) => [c.id, (prog[c.id] ?? []).length]));
  const exams = examStats();
  const cards = courses.map((c) => summarize(c, prog, exams, doneByCourse, byId));

  const plan = curriculumPlan();
  const tiers = [1, 2, 3, 4, 5].map((t) => {
    const inTier = cards.filter((c) => c.tier === t);
    const meta = plan?.tiers?.find((x) => x.tier === t);
    return {
      tier: t,
      title: meta?.title ?? DEFAULT_TIERS[t].title,
      band: meta?.eloBand?.length === 2 ? `${meta.eloBand[0]}, ${meta.eloBand[1]}` : DEFAULT_TIERS[t].band,
      goal: meta?.goal,
      exitCriteria: meta?.exitCriteria ?? [],
      courses: inTier,
      lessons: inTier.reduce((a, c) => a + c.lessons, 0),
      done: inTier.reduce((a, c) => a + c.done, 0),
      mastered: inTier.filter((c) => c.status === 'mastered').length,
    };
  }).filter((t) => t.courses.length);

  const untiered = cards.filter((c) => !c.tier);

  const next = [...cards]
    .filter((c) => c.status === 'in-progress' || c.status === 'available' || c.status === 'complete')
    .sort((a, b) => {
      const rank = (s: string) => (s === 'in-progress' ? 0 : s === 'complete' ? 1 : 2);
      return rank(a.status) - rank(b.status) || (a.tier ?? 9) - (b.tier ?? 9) || a.id.localeCompare(b.id);
    })
    .slice(0, 3);

  res.json({
    tiers, untiered, next,
    philosophy: plan?.philosophy,
    totals: {
      courses: cards.length,
      lessons: cards.reduce((a, c) => a + c.lessons, 0),
      done: cards.reduce((a, c) => a + c.done, 0),
      exercises: cards.reduce((a, c) => a + c.exercises, 0),
      games: cards.reduce((a, c) => a + c.games, 0),
      words: cards.reduce((a, c) => a + c.words, 0),
      mastered: cards.filter((c) => c.status === 'mastered').length,
      estMinutes: cards.reduce((a, c) => a + (c.estMinutes ?? 0), 0),
    },
  });
});

function studyBookmark(): (StudyBookmark & { updatedAt: number }) | null {
  try { return bookmarkNow(loadCourses(), JSON.parse(getMeta('course_bookmark') ?? 'null')); } catch { return null; }
}

const MAX_BOOKMARK_STEP = 500;
router.get('/plan', async (_req, res) => {
  try {
    const courses = loadCourses(), completed = progress(), exams = examStats();
    const { report } = await getEvidence();
    const shares = Object.fromEntries(['opening','middlegame','endgame'].map(p => [p, report.metrics[`loss.share.${p}` as keyof typeof report.metrics]?.value ?? 0]));
    const p3 = pathV3(), v3 = pathV3Active(courses, p3);
    const path = studyPath(courses, completed, shares, p3).map(c => ({ ...c, exam: exams.get(c.id) ?? null }));
    const bookmark = studyBookmark(), course = courses.find(c => c.id === bookmark?.courseId);
    const lesson = course?.lessons.find(l => l.id === bookmark?.lessonId);
    const open = course && lesson && !(completed[course.id] ?? []).includes(lesson.id)
      ? { courseId: course.id, courseTitle: course.title, lessonId: lesson.id, title: lesson.title, step: bookmark!.step ?? null, updatedAt: bookmark!.updatedAt } : null;

    const at = currentLesson(courses, completed, bookmark, p3, studyLog());
    const resume = open && bookmark?.opened && at?.courseId === open.courseId && at.lessonId === open.lessonId ? open : null;
    const carried = open && !bookmark?.opened ? open : null;
    const next = path.find(c => c.nextLesson && (resume || c.id === at?.courseId));
    const earlier = earlierVersion(courses);
    res.json({ path, resume, library: courses.filter(c => c.library).map(c => ({id:c.id,title:c.title,lessons:c.lessons.length})), next, asOf:report.asOf,
      studyPath: v3 ? 'v3' : 'courses', ...(earlier.lessons ? { earlier } : {}), ...(carried ? { carried } : {}) });
  } catch(e) { res.status(500).json({error:String(e)}); }
});

router.post('/:id/bookmark', (req, res) => {
  const course = loadCourses().find(c => c.id === req.params.id);
  if (!course?.lessons.some(l => l.id === req.body?.lessonId)) { res.status(404).json({error:'No such lesson'}); return; }
  const step = req.body?.step;
  if (step !== undefined && !(Number.isInteger(step) && step >= 0 && step <= MAX_BOOKMARK_STEP)) { res.status(400).json({error:`step must be a whole number from 0 to ${MAX_BOOKMARK_STEP}`}); return; }
  const before = studyBookmark();
  const kept = before?.courseId === course.id && before.lessonId === req.body.lessonId ? before.step : undefined;
  const saved = step ?? kept;

  setMeta('course_bookmark', JSON.stringify({courseId:course.id,lessonId:req.body.lessonId,...(saved === undefined ? {} : {step:saved}),updatedAt:Date.now(),opened:true}));
  res.json({ok:true,step:saved ?? null});
});

const UCI_MOVE = /^[a-h][1-8][a-h][1-8][nbrq]?$/;

const samePosition = (a: string, b: string) => a.trim().split(/\s+/).slice(0, 3).join(' ') === b.trim().split(/\s+/).slice(0, 3).join(' ');

function lineAt(ex:CourseExercise,ply:number):string|null{try{const c=new Chess(ex.fen);for(let i=0;i<ply;i++){const u=ex.solution[i];c.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]})}return c.fen()}catch{return null}}

export function exerciseFor(course: Course | undefined, fen: unknown, lessonId: unknown, line: unknown): CourseExercise[] {
  if (!course || typeof fen !== 'string') return [];
  const lessons = course.lessons.filter((l) => typeof lessonId !== 'string' || l.id === lessonId);
  let same = lessons.flatMap((l) => l.exercises ?? []).filter((e) => e.fen === fen);
  if (Array.isArray(line) && line.every((u) => typeof u === 'string')) {
    const named = same.filter((e) => e.solution.join(' ') === line.join(' '));
    if (named.length) same = named;
  }

  return typeof lessonId === 'string' ? same.slice(0, 1) : same;
}
router.post('/:id/answer',async(req,res)=>{
  const {fen,move,current,ply,lessonId,line}=req.body??{};
  const course=loadCourses().find(c=>c.id===req.params.id);
  let same=exerciseFor(course,fen,lessonId,line);

  const ex=same[0]??(course&&typeof fen==='string'?findExercise(course,fen):undefined);
  if(!ex||typeof move!=='string'||!UCI_MOVE.test(move)){res.status(400).json({error:'Choose a move from this lesson.'});return}
  if(!same.length)same=[ex];
  let at=ex.fen,k=0;
  if(current!==undefined||ply!==undefined){
    if(typeof current!=='string'||!Number.isInteger(ply)||ply<0||ply%2!==0){res.status(400).json({error:'Send the current position and its ply on the exercise line.'});return}
    same=same.filter(e=>ply<e.solution.length&&(()=>{const f=lineAt(e,ply);return f!==null&&samePosition(f,current)})());
    if(!same.length){res.status(400).json({error:'That position is not on this exercise line.'});return}
    at=lineAt(same[0],ply)!;k=ply
  }
  let mated=false;
  try{const c=new Chess(at);c.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});mated=c.isCheckmate()}catch{res.status(400).json({error:'That move is not legal here.'});return}
  const accepts=(e:CourseExercise)=>e.accept?.[k/2]?.includes(move)||move===e.solution[k];
  if(mated||same.every(accepts)){res.json({equivalent:true});return}
  if(same.some(e=>e.drill==='line')){res.json({equivalent:false});return}
  try{const v=await judge({fen:at,uci:move,rating:currentRapidRating()});if(v.unavailable)throw new Error('no engine');res.json(v)}catch{res.status(503).json({error:'The move could not be checked. Try again.'})}
});

router.get('/of-game/:gameId', (req, res) => {
  const g = db.prepare('SELECT color, pgn FROM games WHERE id = ? -- one game, any kind').get(req.params.gameId) as { color: 'white' | 'black'; pgn: string | null } | undefined;
  if (!g) { res.status(404).json({ error: 'no such game' }); return; }
  res.json({ lessons: lessonsOfGame(loadCourses(), firstSans(g.pgn ?? '', 400), g.color) });
});
router.get('/of-line', (req, res) => {
  const { m, color } = req.query;
  if (typeof m !== 'string' || (color !== 'white' && color !== 'black')) { res.status(400).json({ error: 'need m and color' }); return; }
  res.json({ lessons: lessonsOfLine(loadCourses(), m.split(',').filter(Boolean).slice(0, 80), color) });
});

router.get('/:id/mine', async (req, res) => {
  const id = req.query.structure, course = loadCourses().find((c) => c.id === req.params.id);

  if (req.query.kind !== undefined) {
    if (!isMineKind(req.query.kind)) { res.status(400).json({ error: 'no such kind of game' }); return; }
    const shape = course?.lessons.find((l) => l.id === req.query.lesson)?.shape;
    res.json({ ...await myAhead(req.query.kind), ...(shape?.ahead && { plans: await myWays(shape) }) }); return;
  }

  if (req.query.opening !== undefined) {
    const shape = course?.lessons.find((l) => l.id === req.query.lesson)?.shape;
    if (!shape?.opening) { res.status(400).json({ error: 'no lesson about an opening' }); return; }
    res.json(await myOpening(shape)); return;
  }
  const openings = (course?.lessons ?? []).flatMap((l) => (l.shape?.opening ? [[l.id, l.shape] as const] : []));
  if (id === undefined && openings.length) { res.json({ ...await openingCounts(openings), side: openings[0][1].side }); return; }
  if (id === undefined && course?.lessons.some((l) => l.shape?.mine)) {
    const his = await Promise.all(course.lessons.map(async (l) => [l.id, l.shape?.mine ? await myAhead(l.shape.mine) : null] as const));
    res.json({ of: his.find(([, m]) => m)?.[1]?.of ?? 0, lessons: Object.fromEntries(his.flatMap(([l, m]) => (m?.n ? [[l, m.n]] : []))) }); return;
  }
  if (id !== undefined && !(typeof id === 'string' && id in SKELETONS)) { res.status(400).json({ error: 'no such structure' }); return; }
  const mine = await myStructures(), of = [...mine.values()][0]?.of ?? Math.min(LAST_GAMES, gamesCount());
  if (id === undefined) {

    const lessons = Object.fromEntries((course?.lessons ?? []).flatMap((l) => {
      const m = l.shape?.structure ? mine.get(l.shape.structure) : undefined;
      return m ? [[l.id, (l.shape!.side === l.shape!.plans.holder ? m.own : m.other)?.n ?? 0]] : [];
    }));
    res.json({ of, lessons }); return;
  }
  const his = mine.get(id as StructureId), about = course?.lessons.filter((l) => l.shape?.structure === id) ?? [];
  const shape = (about.find((l) => l.id === req.query.lesson) ?? about[0])?.shape;

  const games = shape && about.length > 1 ? await myGamesOn(id as StructureId, shape.side === shape.plans.holder) : null;
  res.json(his ? { ...his, ...games, ...(shape && { plans: await myPlans(shape) }) } : { id, n: 0, of });
});

router.get('/:id', async (req, res) => {
  const all = loadCourses();
  let course = all.find((c) => c.id === req.params.id);
  let redirect: { from: { courseId: string; lessonId: string | null }; lessonId: string | null; retired: boolean } | undefined;
  const asked = typeof req.query.lesson === 'string' && req.query.lesson ? req.query.lesson : null;
  if (course && asked) {
    const from = { courseId: course.id, lessonId: asked }, to = lessonNow(all, course.id, asked), there = all.find((c) => c.id === to.courseId);
    if (there && (to.courseId !== from.courseId || to.lessonId !== asked)) { course = there; redirect = { from, lessonId: to.lessonId, retired: false }; }
  }
  if (!course) {
    const to = resolveOldLink(String(req.params.id), asked, all);
    if (to) {
      course = all.find((c) => c.id === to.courseId);
      if (!to.legacy) redirect = { from: { courseId: String(req.params.id), lessonId: asked }, lessonId: to.lessonId, retired: to.retired };
    }
  }
  if (!course) {
    const m = sourceJson<LessonMapV3>('course_map_v3.json');
    res.status(404).json({ error: 'no such course', retired: m?.courses?.[String(req.params.id)] === 'retired' || m?.julyCourses?.[String(req.params.id)] === 'retired' || !!m?.lessons?.[`${req.params.id}/${req.query.lesson}`] });
    return;
  }

  const { exam, ...rest } = course;
  const {report}=await getEvidence();
  const strength=db.prepare("SELECT rating,rd FROM ratings WHERE track='standard'").get() as {rating:number;rd:number}|undefined;
  const target=(strength?.rating??1500)-offsetForTarget(.75,strength?.rd??100);
  const phase=course.category==='endgame'?'endgame':course.category==='opening'?'opening':'middlegame';
  const recent=db.prepare(`SELECT m.*,g.opp_name,g.end_time FROM rated_mistakes m JOIN games g ON g.id=m.game_id WHERE g.time_class IS NOT 'bullet' AND m.phase=? AND g.user_rating>=? AND g.end_time>=? ORDER BY g.end_time DESC LIMIT 300`).all(phase,report.opts.ratingFloor,Math.floor(Date.now()/1000)-180*86400) as any[];
  const heldout=new Set((exam?.exercises??[]).map(e=>e.fen.split(' ').slice(0,4).join(' '))),used=new Set<string>();
  const lessons=rest.lessons.map(l=>{if(l.practice==='authored'){const blocks=l.blocks?.map(b=>({...b,md:renderEvidence(b.md,report.metrics)}));return {...l,blocks,content:blocks?blocks.map(b=>b.md).join('\n\n'):renderEvidence(l.content,report.metrics)}}const tagged=new Set(l.themes??[]);const own=recent.filter(r=>{if(used.has(r.fen)||heldout.has(r.fen.split(' ').slice(0,4).join(' ')))return false;const eg=endgameTheme(r.fen);if(course!.id.includes('pawn-endings')&&eg!=='pawnEndgame')return false;if(course!.id.includes('rook-endings')&&eg!=='rookEndgame')return false;try{return JSON.parse(r.motifs||'[]').some((t:string)=>tagged.has(t.replace(/^allowed:/,'')))}catch{return false}}).slice(0,4).map(r=>liveExercise(r)).filter((x):x is CourseExercise=>!!x);for(const e of own)used.add(e.fen);const pool=[...l.exercises].sort((a,b)=>Math.abs((a.rating??target)-target)-Math.abs((b.rating??target)-target));const local=new Set(own.map(e=>e.fen));const selected=[...own,...pool.filter(e=>!local.has(e.fen))].slice(0,10);const blocks=l.blocks?.map(b=>({...b,md:renderEvidence(b.md,report.metrics)}));return {...l,exercises:selected,practiceTarget:{solveProbability:.75,rating:target,liveOwnPositions:own.length},blocks,content:blocks?blocks.map(b=>b.md).join('\n\n'):renderEvidence(l.content,report.metrics)}});

  const p3 = pathV3(), progressNow = progress();
  const pathNext = pathV3Active(all, p3) && !course.library ? pathNextByLesson(all, progressNow, p3, course.id) : undefined;
  res.json({
    ...rest,lessons,evidenceAsOf:report.asOf,
    ...(redirect ? { redirect } : {}),
    ...(pathNext ? { pathNext } : {}),
    yourGames: db.prepare(`SELECT g.id gameId,g.opp_name opponent,g.end_time endTime,m.ply,m.fen,m.best_move bestMove FROM rated_mistakes m JOIN games g ON g.id=m.game_id WHERE g.time_class IS NOT 'bullet' AND m.phase=? AND g.end_time>=? ORDER BY g.end_time DESC,es_loss(m.eval_before,m.eval_after) DESC,m.ply,g.id LIMIT 3`).all(course.category==='endgame'?'endgame':course.category==='opening'?'opening':'middlegame',Math.floor(Date.now()/1000)-180*86400),
    doneLessons: progress()[course.id] ?? [],
    resumeLessonId: studyBookmark()?.courseId === course.id ? studyBookmark()?.lessonId : null,
    resumeStep: studyBookmark()?.courseId === course.id ? studyBookmark()?.step ?? null : null,
    exam: exam ? { passRate: exam.passRate, timeLimitSec: exam.timeLimitSec, count: exam.exercises.length } : undefined,
  });
});

router.post('/:id/progress', (req, res) => {
  const { lessonId, done } = (req.body ?? {}) as { lessonId?: unknown; done?: unknown };
  if (typeof done !== 'boolean') { res.status(400).json({ error: 'done must be true or false' }); return; }
  if (typeof lessonId !== 'string' || !lessonId) { res.status(400).json({ error: 'need { lessonId }' }); return; }
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course) { res.status(404).json({ error: 'no such course' }); return; }
  if (!course.lessons.some((l) => l.id === lessonId)) { res.status(404).json({ error: 'no such lesson' }); return; }
  const prog = progress();
  const set = new Set(prog[course.id] ?? []);
  const wasDone = set.has(lessonId);
  if (done) set.add(lessonId); else set.delete(lessonId);
  prog[course.id] = [...set];
  setMeta('course_progress', JSON.stringify(prog));

  if (done && !wasDone) {
    const logRows = studyLog();
    logRows.push({ c: course.id, l: lessonId, ts: Date.now() });
    setMeta('course_study_log', JSON.stringify(logRows.slice(-600)));
  }
  res.json({ done: prog[course.id] });
});

export function drillCard(lesson: CourseLesson | undefined, ex: CourseExercise): { fen: string; solution: string[] } {
  const key = (f: string) => f.split(' ').slice(0, 4).join(' ');
  const node = (lesson as (CourseLesson & { node?: string }) | undefined)?.node;
  const c = new Chess(ex.fen);
  const fens: string[] = [c.fen()];
  for (const u of ex.solution) {
    try { c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    fens.push(c.fen());
  }
  let k = -1;
  if (node) for (let i = 0; i < Math.min(fens.length, ex.solution.length); i += 2) if (key(fens[i]) === key(node)) k = i;
  if (k < 0) { const last = Math.max(0, Math.min(fens.length, ex.solution.length) - 1); k = last - (last % 2); }
  return { fen: fens[k], solution: ex.solution.slice(k) };
}

router.post('/:id/solved', (req, res) => {
  const fen = typeof req.body?.fen === 'string' ? req.body.fen : '';
  if (!fen) { res.status(400).json({ error: 'need { fen }' }); return; }
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course) { res.status(404).json({ error: 'no such course' }); return; }
  let lesson: CourseLesson | undefined;
  let exercise: CourseExercise | undefined;

  const lessonId = typeof req.body?.lessonId === 'string' ? req.body.lessonId : null;
  const sol = Array.isArray(req.body?.solution) ? (req.body.solution as unknown[]).join(' ') : null;
  for (const pass of sol !== null ? [true, false] : [false]) {
    for (const l of course.lessons) {
      if (lessonId && l.id !== lessonId) continue;
      const ex = (l.exercises ?? []).find((e) => e.fen === fen && (!pass || e.solution.join(' ') === sol));
      if (ex) { lesson = l; exercise = ex; break; }
    }
    if (exercise) break;
  }
  if(!exercise)exercise=findExercise(course,fen);
  if (!exercise) { res.status(404).json({ error: 'no such exercise in this course' }); return; }

  const rawThemes = (lesson as (CourseLesson & { themes?: unknown }) | undefined)?.themes;
  const lessonThemes = Array.isArray(rawThemes) ? rawThemes.filter((t): t is string => typeof t === 'string') : [];
  const themes = [...new Set([...lessonThemes, ...(exercise.themes ?? [])])];

  const card = exercise.drill === 'line' ? drillCard(lesson, exercise) : { fen, solution: exercise.solution };
  const nodeExercise = exercise.drill === 'line' ? lesson?.exercises?.find((e) => e.drill !== 'line' && e.fen.split(' ').slice(0, 4).join(' ') === card.fen.split(' ').slice(0, 4).join(' ') && e.solution[0] === card.solution[0]) : undefined;
  const ref = `${course.id}:${nodeExercise?.fen ?? card.fen}`;
  addCard('lesson', ref, nodeExercise?.fen ?? card.fen, {
    themes,
    solution: nodeExercise?.solution ?? card.solution,
    prompt: nodeExercise?.prompt || (exercise.drill === 'line' ? 'Play the move this lesson teaches here.' : exercise.prompt) || 'Recall the key move from this lesson.',
    courseId: course.id,
  });
  res.json({ ok: true });
});

router.post('/:id/exam/start', (req, res) => {
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course?.exam?.exercises?.length) { res.status(404).json({ error: 'this course has no exam' }); return; }
  const info = db.prepare(`INSERT INTO course_exam_runs (course_id, started_ts, total, correct, passed)
    VALUES (?, ?, ?, 0, 0)`).run(course.id, Date.now(), course.exam.exercises.length);
  res.json({
    runId: Number(info.lastInsertRowid),
    passRate: course.exam.passRate,
    timeLimitSec: course.exam.timeLimitSec ?? null,
    exercises: course.exam.exercises.map((e, i) => ({
      index: i, fen: e.fen, prompt: e.prompt,

      plies: e.solution.length,
    })),
  });
});

router.post('/:id/exam/answer', async (req, res) => {
  const { runId, index, moves } = (req.body ?? {}) as { runId?: number; index?: number; moves?: unknown };
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course?.exam?.exercises?.length) { res.status(404).json({ error: 'this course has no exam' }); return; }
  const run = db.prepare('SELECT * FROM course_exam_runs WHERE id = ? AND course_id = ?').get(runId, course.id) as
    { id: number; finished_ts: number | null } | undefined;
  if (!run) { res.status(404).json({ error: 'no such exam run' }); return; }
  if (run.finished_ts) { res.status(409).json({ error: 'exam already finished' }); return; }
  const idx = Number(index);
  const ex = course.exam.exercises[idx];
  if (!ex) { res.status(400).json({ error: 'bad exercise index' }); return; }
  const graded = db.prepare('SELECT correct FROM course_exam_answers WHERE run_id = ? AND idx = ?').get(run.id, idx) as { correct: number } | undefined;
  if (graded) { res.status(409).json({ error: 'already answered', correct: !!graded.correct }); return; }
  const played = Array.isArray(moves) ? moves.filter((m): m is string => typeof m === 'string') : [];
  if (!played.length) { res.status(400).json({ error: 'need { moves }' }); return; }

  const want = ex.solution.filter((_, i) => i % 2 === 0);
  const record = (correct: boolean) => db.prepare(
    `INSERT INTO course_exam_answers (run_id, idx, correct, moves, ts) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(run_id, idx) DO NOTHING`,
  ).run(run.id, idx, correct ? 1 : 0, JSON.stringify(played), Date.now());

  const c = new Chess(ex.fen);
  for (let i = 0; i < played.length; i++) {
    const mv = played[i];
    try { c.move({ from: mv.slice(0, 2), to: mv.slice(2, 4), promotion: mv.length > 4 ? (mv[4] as never) : undefined }); }
    catch { record(false); res.json({ status: 'failed', solution: ex.solution, explanation: ex.explanation ?? null }); return; }
    if (mv !== want[i] && !ex.accept?.[i]?.includes(mv)) {

      if (c.isCheckmate()) { record(true); res.json({ status: 'solved', solution: ex.solution, explanation: ex.explanation ?? null }); return; }
      try{if(want.length===1&&await sound(ex.fen,mv)){record(true);res.json({status:'solved',solution:ex.solution,explanation:ex.explanation??null});return}}catch{res.status(503).json({error:'The engine could not check this move. Please retry.'});return}
      record(false);
      res.json({ status: 'failed', solution: ex.solution, explanation: ex.explanation ?? null });
      return;
    }
    if(mv!==want[i]&&ex.accept?.[i]?.includes(mv)){record(true);res.json({status:'solved',solution:ex.solution,explanation:ex.explanation??null});return}
    const reply = ex.solution[i * 2 + 1];
    if (reply) { try { c.move({ from: reply.slice(0, 2), to: reply.slice(2, 4), promotion: reply.length > 4 ? (reply[4] as never) : undefined }); } catch {  } }
  }
  if (played.length >= want.length) {
    record(true);
    res.json({ status: 'solved', solution: ex.solution, explanation: ex.explanation ?? null });
    return;
  }
  res.json({ status: 'continue', reply: ex.solution[played.length * 2 - 1] ?? null });
});

router.post('/:id/exam/skip', (req, res) => {
  const { runId, index } = (req.body ?? {}) as { runId?: number; index?: number };
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course?.exam?.exercises?.length) { res.status(404).json({ error: 'this course has no exam' }); return; }
  const run = db.prepare('SELECT * FROM course_exam_runs WHERE id = ? AND course_id = ? AND finished_ts IS NULL').get(runId, course.id);
  if (!run) { res.status(404).json({ error: 'no such open exam run' }); return; }
  const ex = course.exam.exercises[Number(index)];
  if (!ex) { res.status(400).json({ error: 'bad exercise index' }); return; }
  db.prepare(`INSERT INTO course_exam_answers (run_id, idx, correct, moves, ts) VALUES (?, ?, 0, '[]', ?)
    ON CONFLICT(run_id, idx) DO NOTHING`).run(Number(runId), Number(index), Date.now());
  res.json({ status: 'failed', solution: ex.solution, explanation: ex.explanation ?? null });
});

router.post('/:id/exam/finish', (req, res) => {
  const runId = Number((req.body ?? {}).runId);
  const course = loadCourses().find((c) => c.id === req.params.id);
  if (!course?.exam) { res.status(404).json({ error: 'this course has no exam' }); return; }
  const run = db.prepare('SELECT * FROM course_exam_runs WHERE id = ? AND course_id = ?').get(runId, course.id) as
    { id: number; total: number; finished_ts: number | null; correct: number; passed: number } | undefined;
  if (!run) { res.status(404).json({ error: 'no such exam run' }); return; }
  if (run.finished_ts) { res.json({ correct: run.correct, total: run.total, passed: !!run.passed, alreadyFinished: true }); return; }
  const correct = (db.prepare('SELECT COALESCE(SUM(correct),0) c FROM course_exam_answers WHERE run_id = ?').get(run.id) as { c: number }).c;
  const passed = correct / Math.max(run.total, 1) >= course.exam.passRate ? 1 : 0;
  db.prepare('UPDATE course_exam_runs SET finished_ts = ?, correct = ?, passed = ? WHERE id = ?')
    .run(Date.now(), correct, passed, run.id);

  const missed = db.prepare('SELECT idx FROM course_exam_answers WHERE run_id = ? AND correct = 0').all(run.id) as { idx: number }[];
  for (const m of missed) {
    const ex = course.exam.exercises[m.idx];
    if (!ex) continue;
    try {
      addCard('lesson', `${course.id}:exam:${ex.fen}`, ex.fen, {
        themes: ex.themes ?? [],
        solution: ex.solution,
        prompt: ex.prompt || 'You missed this in the certification exam.',
        courseId: course.id,
      });
    } catch {  }
  }
  res.json({ correct, total: run.total, passed: !!passed, passRate: course.exam.passRate, cardsAdded: missed.length });
});

export default router;
