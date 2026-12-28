import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { lessonUrl } from '../../../../shared/courseModules';
import type { PawnLesson } from '../../../../shared/lessonShape';
import { api } from '../../lib/api';
import { moveName } from '../../lib/settings';

export interface Back { to: string; label: string }
const move = (ply: number) => Math.floor(ply / 2) + 1;

export function whenOf(l: PawnLesson): string {
  if (l.opening !== undefined) return `This opening, from move ${Math.ceil(l.opening / 2)}.`;
  if (l.from !== undefined && l.to !== undefined) return `These pawns stood from move ${move(l.from)} to move ${move(Math.max(l.from, l.to - 1))}.`;
  return l.left ? 'Your line can still lead to these pawns.' : 'These pawns are on the board now.';
}

export default function PawnLessons({ url, title, back }: { url: string; title: string; back: Back }) {
  const [list, setList] = useState<{ url: string; lessons: PawnLesson[] } | null>(null);
  useEffect(() => {
    let on = true;
    api<{ lessons: PawnLesson[] }>(url).then((r) => { if (on) setList({ url, lessons: r.lessons }); }).catch(() => {  });
    return () => { on = false; };
  }, [url]);

  if (!list?.lessons.length) return null;
  return (
    <section className="pawn-lessons" aria-label={title}>
      <h3>{title}</h3>
      <div className="ui-rows">
        {list.lessons.map((l) => (
          <Link key={l.lessonId} className="ui-rowlink" to={lessonUrl(l.courseId, l.lessonId)} state={{ back }}>
            <span className="name">{l.title}</span><span className="count">Lesson</span>
            <span className="note">{whenOf(l)} {moveName(l.about)}</span>
          </Link>
        ))}
      </div>
    </section>
  );
}
