import { lazy, Suspense, useLayoutEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BOOKS, bookPage, fileFor, savedPage, validPage, type Book, type Topic } from './books/catalogue';
import { Guide } from './books/Guide';
import { booksFor } from './books/readingPlan';
import { ButtonLink } from '../ui/Button';
import { Page } from '../ui/Page';
import './books/books.css';

const Reader = lazy(() => import('./books/Reader'));

function Diagram({ fen }: { fen: string }) {
  return <Link className="bk-board" to={'/games/board?fen=' + encodeURIComponent(fen) +
    (fen.split(' ')[1] === 'b' ? '&orientation=black' : '')}>Board</Link>;
}

function ShelfEntry({ book }: { book: Book }) {
  const last = savedPage(book);
  const to = bookPage(book, last ?? book.chapters[0].page);
  return (
    <article className="bk-entry" data-book={book.slug}>
      <Link className="bk-preview" to={to} aria-label={`Read ${book.title}`}>
        <img src={`/books/${book.slug}.jpg`} alt="" loading="lazy" />
      </Link>
      <div className="bk-copy">
        <p className="bk-meta">{book.topic}, {book.year}, {book.pages} pages</p>
        <h2><Link to={to}>{book.title}</Link></h2>
        <p className="bk-author">{book.author}</p>
        <div className="bk-actions">
          <ButtonLink variant="plain" size="sm" to={to} className="bk-read">{last ? `Go on at page ${last}` : 'Read'}</ButtonLink>
          <a download href={fileFor(book)} aria-label={`Download ${book.title} PDF`}>Download</a>
        </div>
      </div>
      <details className="bk-index">
        <summary>Chapters and source</summary>
        <nav aria-label={`Jump to a page of ${book.title}`}>
          {book.chapters.map(c => <div key={c.page}>
            <Link to={bookPage(book, c.page)}>{c.title}<span>page {c.page}</span></Link>
            {c.fen && <Diagram fen={c.fen} />}
          </div>)}
        </nav>
        <p>{book.credit} {book.licence && <a href={book.licence.url} target="_blank" rel="noreferrer">{book.licence.label}</a>}</p>
        {book.source && <a target="_blank" rel="noreferrer" href={book.source}>Source</a>}
      </details>
    </article>
  );
}

export default function Books() {
  const [params] = useSearchParams();
  const [topic, setTopic] = useState<Topic>('All');
  const book = BOOKS.find(b => b.slug === params.get('book'));
  useLayoutEffect(() => { document.querySelector('main.content')?.scrollTo(0, 0); }, [book]);
  if (!book) return (
    <Page wide className="bk-shelf">
      <Guide topic={topic} onTopic={setTopic} actions={step => <>
        <Link to={bookPage(step.book,step.page)}>Read page {step.page}</Link>
        {step.chapter.fen && <Diagram fen={step.chapter.fen} />}
      </>} />
      <div className="bk-list">{booksFor(topic).map(b => <ShelfEntry key={b.slug} book={b} />)}</div>
    </Page>
  );
  const page = validPage(book, params.get('page')) ?? savedPage(book) ?? book.chapters[0].page;
  return (
    <Suspense fallback={<p role="status" className="loading">Opening {book.title}. <a href={fileFor(book)} download>Download PDF</a></p>}>
      <Reader key={book.slug} book={book} page={page} />
    </Suspense>
  );
}
