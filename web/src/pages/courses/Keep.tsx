import type { CourseLesson } from '../../../../shared/types';
import { bookOf, bookPage, chapterAt } from '../books/catalogue';
import { practicesOf } from '../books/practice';
import { lessonUrl } from '../../../../shared/courseModules';
import { Row, Rows } from '../../ui/Row';

export default function Keep({ lesson }: { lesson: Pick<CourseLesson, 'practise' | 'reading'> }) {
  const practise = practicesOf(lesson.practise);
  const read = (lesson.reading ?? []).map((r) => {
    if ('lesson' in r) { const [course, id] = r.lesson.split('/'); return { key: r.lesson, to: lessonUrl(course, id), name: `Lesson: ${r.title}`, note: r.why }; }
    if ('buy' in r) return { key: r.buy, to: '/books?s=buy', name: r.buy, note: `${r.chapter}. A book to buy` };
    const b = bookOf(r.slug);
    return b ? { key: `${r.slug}.${r.page}`, to: bookPage(b, r.page), name: `${b.title}, page ${r.page}`, note: r.why || chapterAt(b, r.page)?.chapter.title } : null;
  }).filter((x) => x !== null);
  if (!practise.length && !read.length) return null;
  return (
    <div className="ls-keep">
      {practise.length > 0 && <><h3>Practise it</h3><Rows>{practise.map((p) => <Row key={p.code} to={p.to} name={p.label} />)}</Rows></>}
      {read.length > 0 && <><h3>Read on</h3><Rows>{read.map((r) => <Row key={r.key} to={r.to} name={r.name} note={r.note} />)}</Rows></>}
    </div>
  );
}
