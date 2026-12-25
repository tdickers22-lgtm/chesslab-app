import { lazy, Suspense, useLayoutEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Page } from '../ui/Page';
import { Tabs } from '../ui/Tabs';
import { AllBooks } from './books/AllBooks';
import { bookOf, fileFor, GONE, savedPage, validPage } from './books/catalogue';
import { GoneNotes } from './books/GoneNote';
import { ReadNext } from './books/ReadNext';
import { ToBuy } from './books/ToBuy';
import './books/books.css';

const Reader = lazy(() => import('./books/Reader'));

const VIEWS = [['next', 'Read next'], ['all', 'All books'], ['buy', 'Books to buy']] as const;

export default function Books() {
  const [params, setParams] = useSearchParams(), slug = params.get('book'), book = bookOf(slug), s = params.get('s');
  const asked = slug && !book && slug in GONE ? slug : null, view = VIEWS.find(([k]) => k === s)?.[0] ?? (asked ? 'all' : 'next');
  useLayoutEffect(() => { document.querySelector('main.content')?.scrollTo(0, 0); }, [book, view]);
  if (book) {
    const page = validPage(book, params.get('page')) ?? savedPage(book) ?? book.chapters[0].page;
    return (
      <Suspense fallback={<p role="status" className="loading">Opening {book.title}. <a href={fileFor(book)} download>Download the PDF</a></p>}>
        <Reader key={book.slug} book={book} page={page} />
      </Suspense>
    );
  }
  return (
    <Page wide className="bk-shelf">
      <Tabs label="Books" items={VIEWS.map(([key, label]) => ({ key, label, to: key === 'next' ? '/books' : `/books?s=${key}`, active: key === view }))} />
      <GoneNotes asked={asked} page={params.get('page')} onClose={() => setParams({ s: 'all' }, { replace: true })} />
      {view === 'next' ? <ReadNext /> : view === 'all' ? <AllBooks /> : <ToBuy />}
    </Page>
  );
}
