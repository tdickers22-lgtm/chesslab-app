import type { Course } from '../../shared/types';

export interface OpeningTitlePlan {
  courses: Array<{ id: string; lessons: Array<{ id: string; line?: string }> }>;
}

export function withOpeningTitles(course: Course, plan: OpeningTitlePlan | null): Course {
  if (course.id !== 'white-vienna') return course;
  const module = course.modules?.find(item => item.id === 'vienna');
  if (!module) return course;
  const vienna = new Set(module.lessons);
  const entries = new Map(plan?.courses.find(item => item.id === course.id)?.lessons.map(lesson => [lesson.id, lesson.line]));
  const lessons = course.lessons.map(lesson => {
    if (!vienna.has(lesson.id) || /^Vienna\b/i.test(lesson.title)) return lesson;
    const gambit = /^e4 e5 Nc3 Nf6 f4(?: |$)/.test(entries.get(lesson.id) ?? '');
    return { ...lesson, title: (gambit ? 'Vienna Gambit, ' : 'Vienna Game, ') + lesson.title };
  });
  return { ...course, lessons };
}
