import { useState } from 'react';
import { Link } from 'react-router-dom';
import { chapterRead, pagesIn, type BookGame, type BookPlaces } from '../../../../shared/books';
import { Button, ButtonLink } from '../../ui/Button';
import { Segmented } from '../../ui/Tabs';
import Spinner from '../../ui/Spinner';
import { bookOf, bookPage, BOOKS, chapterAt, TOPICS, type Subject } from './catalogue';
import { lastRead, pickNow, spoken } from './now';
import { Bar, Cover, Entry, PracticeLinks } from './parts';
import { practicesOf } from './practice';
import { PLAN, planFor } from './readingPlan';
import { useShelf } from './useShelf';

const SUBJECTS = TOPICS.filter((t): t is Subject => t !== 'All');
const FEW = 5;

function GoOn({ places }: { places: BookPlaces }) {
  const last = lastRead(places), book = last?.book ?? PLAN[0].book, page = last ? Math.min(last.place.page, book.pages) : PLAN[0].page, at = chapterAt(book, page);
  const seen = last ? pagesIn(last.place.seen, 1, book.pages) : 0;
  return (
    <section className="bk-go" aria-label={last ? 'Go on reading' : 'Start here'}>
      <Cover book={book} page={page} />
      <div className="bk-text">
        <p className="ui-muted">{last ? 'Where you stopped' : 'Start here'}</p>
        <h2>{book.title}</h2>
        <p>{at ? `${at.chapter.title}, page ${page} of ${book.pages}` : `Page ${page} of ${book.pages}`}</p>
        {last ? seen > 0 && <><Bar part={seen / book.pages} label={`${seen} of ${book.pages} pages read`} /><p className="ui-muted">{seen === 1 ? '1 page' : `${seen} pages`} read</p></> : <p>{PLAN[0].prompt}</p>}
        <p className="ui-row"><ButtonLink to={bookPage(book, page)}>{last ? 'Go on' : 'Read'}</ButtonLink></p>
        {at && <PracticeLinks items={practicesOf(at.chapter.practice)} />}
      </div>
    </section>
  );
}

const from = (g: BookGame) => `${spoken(g.opening)}, as ${g.color === 'white' ? 'White' : 'Black'}`;

function firstFew(games: readonly BookGame[]): BookGame[] {
  const n = new Map<string, number>();
  return games.filter((g) => { const k = from(g).split(',')[0] + g.color, had = n.get(k) ?? 0; n.set(k, had + 1); return had < 2; }).slice(0, FEW);
}
function Games({ games }: { games: readonly BookGame[] }) {
  const [all, setAll] = useState(false), here = games.filter((g) => bookOf(g.slug)), show = all ? here : firstFew(here);
  if (!here.length) return null;
  return (
    <section>
      <h2>Games in your openings</h2>
      <p className="ui-muted">They begin as your own games do. The book explains the rest.</p>
      <div className="bk-items two">
        {show.map((g) => {
          const book = bookOf(g.slug)!;
          return (
            <Entry key={`${g.slug}${g.n}`} book={book} page={g.page} name={g.title}>
              <p>{from(g)}. The first {g.plies > 1 && g.plies % 2 === 0 ? `${g.plies / 2} moves` : `${Math.ceil(g.plies / 2)} moves`} are yours: you had this position in {g.times} games.</p>
            </Entry>
          );
        })}
      </div>
      {here.length > show.length && <p><Button variant="plain" size="sm" onClick={() => setAll(true)}>All {here.length} games</Button></p>}
    </section>
  );
}

export function ReadNext() {
  const { places, ready, facts, factsFailed } = useShelf(true), [picked, setTopic] = useState<Subject | null>(null);
  if (!ready) return <Spinner label="Opening the shelf" />;
  const picks = facts ? pickNow(facts, places) : [], subjects = SUBJECTS.filter((s) => planFor(s).length);
  const read = (slug: string, page: number) => { const b = bookOf(slug)!, at = chapterAt(b, page)!; return chapterRead(places[slug], at.chapter.page, at.end); };

  const topic = picked ?? subjects.find((s) => planFor(s).some((x) => !read(x.slug, x.page))) ?? subjects[0];
  return (
    <>
      <GoOn places={places} />
      {!facts && !factsFailed && <section className="bk-wait"><h2>For you now</h2><Spinner label="Looking at your games and ratings" /></section>}
      {picks.length > 0 && (
        <section>
          <h2>For you now</h2>
          <div className="bk-items">
            {picks.map((p) => (
              <Entry key={`${p.book.slug}${p.chapter.page}`} book={p.book} page={p.chapter.page} name={p.chapter.title}
                actions={<><ButtonLink variant="plain" size="sm" to={bookPage(p.book, p.chapter.page)}>Read</ButtonLink><ButtonLink variant="plain" size="sm" to={p.practice.to}>{p.practice.label}</ButtonLink></>}>
                <p>{p.why}</p>
              </Entry>
            ))}
          </div>
        </section>
      )}
      {facts && <Games games={facts.games} />}
      <section>
        <h2>A plan to read by</h2>
        <div className="bk-topics"><Segmented value={topic} options={subjects.map((s) => ({ value: s, label: s }))} onChange={setTopic} label="Subject" /></div>
        <div className="bk-items two">
          {planFor(topic).map((s) => <Entry key={s.title} book={s.book} page={s.page} name={s.title} done={read(s.slug, s.page)}><p>{s.prompt}</p><PracticeLinks items={practicesOf(s.chapter.practice)} /></Entry>)}
        </div>
      </section>
      <p className="tl-foot">{BOOKS.length} books are on the shelf, free and complete. <Link to="/books?s=all">All books</Link></p>
    </>
  );
}
