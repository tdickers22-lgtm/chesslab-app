import {courseModules} from '../../shared/courseModules';
import type {Course} from '../../shared/types';

export interface PathV3 { edition?: number; lessons: Array<{ course: string; lesson: string; prereqs?: string[]; week?: number }> }

const shaped = (c: Course) => c.lessons.length > 0 && c.lessons.every((l) => l.shape);

export function pathV3Active(courses: Course[], p: PathV3 | null | undefined): p is PathV3 {
  if (!p || !Array.isArray(p.lessons) || !p.lessons.length) return false;
  const inPath = new Set(p.lessons.map((x) => x.course));
  const path = courses.filter((c) => !c.library);
  return path.length > 0 && path.every((c) => inPath.has(c.id) || shaped(c)) && path.some((c) => inPath.has(c.id));
}

const keyOf = (c: string, l: string) => `${c}/${l}`;

export function lessonNow(courses: Course[], courseId: string, lessonId: string): { courseId: string; lessonId: string } {
  const c = courses.find((x) => x.id === courseId), to = c && !c.lessons.some((l) => l.id === lessonId) ? c.was?.[lessonId] : undefined;
  if (!to) return { courseId, lessonId };
  const [lesson, course = courseId] = to.split('/').reverse();
  return { courseId: course, lessonId: lesson };
}

export function progressNow(courses: Course[], raw: Record<string, string[]>): Record<string, string[]> {
  const out = { ...raw };
  for (const c of courses) for (const id of c.was && Array.isArray(raw[c.id]) ? raw[c.id] : []) {
    const to = lessonNow(courses, c.id, id);
    if (to.lessonId !== id || to.courseId !== c.id) out[to.courseId] = [...new Set([...(out[to.courseId] ?? []), to.lessonId])];
  }
  return out;
}

export function bookmarkNow<T extends StudyBookmark>(courses: Course[], b: T | null): T | null {
  if (!b?.courseId || !b.lessonId) return b;
  const to = lessonNow(courses, b.courseId, b.lessonId);
  return to.lessonId === b.lessonId && to.courseId === b.courseId ? b : { ...b, ...to, step: 0 };
}

function publishedPath(courses: Course[], p: PathV3) {
  const byId = new Map(courses.map((c) => [c.id, c]));
  const out: Array<{ course: Course; lessonId: string; title: string; prereqs: string[] }> = [];
  const seen = new Set<string>();
  const inPath = new Set(p.lessons.map((e) => e.course));
  for (const c of courses) {
    if (c.library || inPath.has(c.id) || !shaped(c)) continue;
    for (const l of c.lessons) { seen.add(keyOf(c.id, l.id)); out.push({ course: c, lessonId: l.id, title: l.title, prereqs: [] }); }
  }

  const turn = new Map<string, number>(), needs = new Map(p.lessons.map((e) => [keyOf(e.course, e.lesson), e.prereqs ?? []]));
  for (const e of p.lessons) {
    const c = byId.get(e.course), n = turn.get(e.course) ?? 0;
    turn.set(e.course, n + 1);
    const l = c && shaped(c) ? c.lessons[n] : c?.lessons.find((x) => x.id === e.lesson);
    if (!c || !l || seen.has(keyOf(c.id, l.id))) continue;
    seen.add(keyOf(c.id, l.id));
    out.push({ course: c, lessonId: l.id, title: l.title, prereqs: needs.get(keyOf(c.id, l.id)) ?? [] });
  }
  for (const c of courses) {
    if (c.library) continue;
    for (const l of c.lessons) if (!seen.has(keyOf(c.id, l.id))) { seen.add(keyOf(c.id, l.id)); out.push({ course: c, lessonId: l.id, title: l.title, prereqs: [] }); }
  }
  return out;
}

export function nextInPath(courses: Course[], progress: Record<string, string[]>, p: PathV3, after?: string): { courseId: string; lessonId: string; title: string } | null {
  const entries = publishedPath(courses, p);
  const published = new Set(entries.map((e) => keyOf(e.course.id, e.lessonId)));
  const done = (k: string) => { const [c, l] = k.split('/'); return (progress[c] ?? []).includes(l); };
  const at = after ? entries.findIndex((e) => keyOf(e.course.id, e.lessonId) === after) : -1;

  if (after && at < 0) return null;
  const start = at + 1;
  for (const e of entries.slice(Math.max(0, start))) {
    const k = keyOf(e.course.id, e.lessonId);
    if (k === after || done(k)) continue;
    if (e.prereqs.every((r) => done(r) || !published.has(r))) return { courseId: e.course.id, lessonId: e.lessonId, title: e.title };
  }
  return null;
}

export function pathNextByLesson(courses: Course[], progress: Record<string, string[]>, p: PathV3, courseId: string) {
  const c = courses.find((x) => x.id === courseId);

  if (!c || c.library) return undefined;
  const out: Record<string, { courseId: string; lessonId: string; title: string } | null> = {};
  for (const l of c?.lessons ?? []) out[l.id] = nextInPath(courses, progress, p, keyOf(courseId, l.id));
  return out;
}

function minutesOf(next: { content?: string; exercises?: unknown[]; estMinutes?: number } | undefined, v3: boolean) {
  if (v3 && next?.estMinutes) return next.estMinutes;
  return Math.min(25, Math.max(5, Math.ceil((next?.content?.split(/\s+/).length ?? 0) / 200) + (next?.exercises?.length ?? 0)));
}

export function studyPath(courses: Course[], progress: Record<string, string[]>, shares: Record<string, number> = {}, p?: PathV3 | null) {
  if (pathV3Active(courses, p)) return studyPathV3(courses, progress, p);
  const left = courses.filter((c) => !c.library), out: Course[] = []; const done = new Set<string>();
  while (left.length) {
    const ready = left.filter((c) => (c.prereqs ?? []).every((x) => done.has(x) || !courses.some((y) => y.id === x)));
    if (!ready.length) throw Error('Study prerequisites contain a cycle');
    ready.sort((a, b) => { const phase = (c: Course) => c.category === 'endgame' ? 'endgame' : c.category === 'opening' ? 'opening' : 'middlegame'; return (shares[phase(b)] ?? 0) - (shares[phase(a)] ?? 0) || (a.pathOrder ?? 99) - (b.pathOrder ?? 99); });
    const c = ready[0]; left.splice(left.indexOf(c), 1); out.push(c); done.add(c.id);
  }
  return out.map((c) => summary(c, progress, c.lessons.find((l) => !new Set(progress[c.id] ?? []).has(l.id)), null));
}

function summary(c: Course, progress: Record<string, string[]>, next: Course['lessons'][number] | undefined, pathIndex: number | null, v3 = false) {
  const completed = new Set(progress[c.id] ?? []);
  const modules = courseModules(c, [...completed]);
  return {
    id: c.id, title: c.title, category: c.category, summary: c.summary,
    modules: modules.length, completedModules: modules.filter((m) => m.done === m.lessons.length).length,
    lessons: c.lessons.length, done: c.lessons.filter((l) => completed.has(l.id)).length,
    nextLesson: next ? { id: next.id, title: next.title, minutes: minutesOf(next, v3) } : null,
    prereqs: c.prereqs ?? [], credits: c.credits ?? [], pathIndex,
  };
}

function studyPathV3(courses: Course[], progress: Record<string, string[]>, p: PathV3) {
  const entries = publishedPath(courses, p);
  const published = new Set(entries.map((e) => keyOf(e.course.id, e.lessonId)));
  const done = (k: string) => { const [c, l] = k.split('/'); return (progress[c] ?? []).includes(l); };
  const nextOf = new Map<string, { index: number; lessonId: string }>();
  const firstSeen = new Map<string, number>();
  entries.forEach((e, i) => {
    if (!firstSeen.has(e.course.id)) firstSeen.set(e.course.id, i);
    const k = keyOf(e.course.id, e.lessonId);
    if (nextOf.has(e.course.id) || done(k)) return;
    if (e.prereqs.every((r) => done(r) || !published.has(r))) nextOf.set(e.course.id, { index: i, lessonId: e.lessonId });
  });
  const list = courses.filter((c) => !c.library && firstSeen.has(c.id));
  list.sort((a, b) => (nextOf.get(a.id)?.index ?? Infinity) - (nextOf.get(b.id)?.index ?? Infinity) || firstSeen.get(a.id)! - firstSeen.get(b.id)!);
  return list.map((c) => { const n = nextOf.get(c.id); return summary(c, progress, n ? c.lessons.find((l) => l.id === n.lessonId) : undefined, n?.index ?? null, true); });
}

export interface StudyBookmark { courseId: string; lessonId: string; step?: number; updatedAt?: number; opened?: boolean }

export function continueLesson(courses: Course[], progress: Record<string, string[]>, bookmark: StudyBookmark | null, p: PathV3 | null | undefined): { courseId: string; lessonId: string } | null {
  if (bookmark?.opened) {
    const c = courses.find((x) => x.id === bookmark.courseId);
    if (c && !c.library && c.lessons.some((l) => l.id === bookmark.lessonId) && !(progress[c.id] ?? []).includes(bookmark.lessonId)) return { courseId: c.id, lessonId: bookmark.lessonId };
  }
  if (pathV3Active(courses, p)) {
    const n = nextInPath(courses, progress, p);
    if (n) return { courseId: n.courseId, lessonId: n.lessonId };
  }
  return null;
}

export function currentLesson(courses: Course[], progress: Record<string, string[]>, bookmark: StudyBookmark | null, p: PathV3 | null | undefined, log: Array<{ c: string }> = []): { courseId: string; lessonId: string } | null {
  const own = continueLesson(courses, progress, bookmark, p);
  if (own || pathV3Active(courses, p)) return own;
  const studied = [...new Set([...log].reverse().map((r) => r?.c).concat(Object.keys(progress)))];
  const order = studyPath(courses, progress);
  for (const c of [...studied.flatMap((id) => order.filter((x) => x.id === id)), ...order]) if (c.nextLesson) return { courseId: c.id, lessonId: c.nextLesson.id };
  return null;
}
