import type { Course, CourseExercise } from '../../shared/types';

const PROMPT = /^Review from an earlier lesson in your study path, (White|Black) to move\. (?:Find the move that lesson teaches\.)?/;
const EXPLANATION = /^This position comes from an earlier lesson in your study path\. /;

type Ex = CourseExercise & { reviewFrom?: string };
export const positionKey = (fen: string) => fen.split(' ').slice(0, 4).join(' ');

export function taughtPositions(courses: Course[]): Map<string, Set<string>> {
  return new Map(courses.flatMap((c) => c.lessons.map((l) => [`${c.id}/${l.id}`,
    new Set(((l.exercises ?? []) as Ex[]).filter((e) => !e.reviewFrom).map((e) => positionKey(e.fen)))] as [string, Set<string>])));
}

export function withTrueReviews(courses: Course[]): Course[] {
  const taught = taughtPositions(courses);
  const gone = (e: Ex) => !!e.reviewFrom && !taught.get(e.reviewFrom)?.has(positionKey(e.fen));
  const plain = (e: Ex): CourseExercise => {
    const { reviewFrom: _gone, ...rest } = e;
    const prompt = e.prompt?.replace(PROMPT, (all, side: string) => `${side} to move. ${all.endsWith('teaches.') ? 'Find a strong move.' : ''}`);
    const explanation = e.explanation?.replace(EXPLANATION, '');
    return { ...rest, ...(prompt === undefined ? {} : { prompt }), ...(explanation === undefined ? {} : { explanation }) };
  };
  return courses.map((c) => c.lessons.some((l) => (l.exercises ?? []).some(gone))
    ? { ...c, lessons: c.lessons.map((l) => (l.exercises ?? []).some(gone) ? { ...l, exercises: l.exercises.map((e) => gone(e) ? plain(e) : e) } : l) }
    : c);
}
