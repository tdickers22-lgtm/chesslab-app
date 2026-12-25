import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { BookPlace } from '../../../../shared/books';
import { ButtonLink, Button } from '../../ui/Button';
import { bookPage, BOOKS, TOPICS, type Book, type Subject } from './catalogue';
import { isRead } from './now';
import { About, Bar, Cover, Tick } from './parts';
import { practicesOf } from './practice';
import { useShelf } from './useShelf';

function ShelfBook({ book, place }: { book: Book; place: BookPlace | undefined }) {
  const [open, setOpen] = useState(false), places = place ? { [book.slug]: place } : {}, read = book.chapters.filter((c) => isRead(places, book, c)).length;
  const page = place ? Math.min(place.page, book.pages) : book.chapters[0].page;
  return (
    <article className="bk-entry" data-book={book.slug}>
      <Cover book={book} page={page} />
      <div className="bk-text">
        <h3><Link to={bookPage(book, page)}>{book.title}</Link></h3>
        <p className="ui-muted">{book.author}, {book.year}. {book.pages} pages</p>
        <p>{book.topic}</p>
        {read > 0 && <><Bar part={read / book.chapters.length} label={`${read} of ${book.chapters.length} chapters read`} /><p className="ui-muted">{read} of {book.chapters.length} chapters read</p></>}
        <p className="ui-row">
          <ButtonLink variant="plain" size="sm" to={bookPage(book, page)}>{place ? `Go on at page ${page}` : 'Read'}</ButtonLink>
          <Button variant="quiet" size="sm" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{open ? 'Close' : `${book.chapters.length} chapters`}</Button>
        </p>
      </div>
      {open && (
        <div className="bk-inside">
          <ul className="bk-chapters">
            {book.chapters.map((c) => (
              <li key={c.page}>
                <Tick book={book} page={c.page} title={c.title} on={isRead(places, book, c)} />
                <Link className="to" to={bookPage(book, c.page)}>{c.title} <span className="ui-muted">page {c.page}</span></Link>
                <span className="after">{practicesOf(c.practice).map((p) => <Link key={p.code} to={p.to}>{p.label}</Link>)}</span>
              </li>
            ))}
          </ul>
          <About book={book} />
        </div>
      )}
    </article>
  );
}

const HEADS: ReadonlyArray<{ title: string; note?: string; of: (b: Book) => boolean }> = [
  ...TOPICS.filter((t): t is Subject => t !== 'All').map((t) => ({ title: t, of: (b: Book) => !b.older && b.subjects[0] === t })),
  { title: 'First steps and older books', note: 'Three of them write moves the old way: P-K4 is e4 for White and ...e5 for Black, Kt is a knight.', of: (b) => !!b.older },
];

export function AllBooks() {
  const { places } = useShelf();
  return (
    <>
      {HEADS.map((h) => {
        const books = BOOKS.filter(h.of);
        return books.length > 0 && (
          <section key={h.title}>
            <h2>{h.title}</h2>
            {h.note && books.some((b) => b.older === 'old notation') && <p className="ui-muted">{h.note}</p>}
            <div className="bk-list">{books.map((b) => <ShelfBook key={b.slug} book={b} place={places[b.slug]} />)}</div>
          </section>
        );
      })}
    </>
  );
}
