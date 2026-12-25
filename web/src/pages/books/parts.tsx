import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { bookPage, fileFor, type Book } from './catalogue';
import type { Licence } from './licence';
import type { Practice } from './practice';
import { tickChapter } from './useShelf';

export function Cover({ book, page, small }: { book: Book; page: number; small?: boolean }) {
  return (
    <Link className={`bk-cover${small ? ' small' : ''}`} to={bookPage(book, page)} tabIndex={-1} aria-hidden="true">
      <img src={`/books/${book.slug}.jpg`} alt="" loading="lazy" />
    </Link>
  );
}

export function Entry({ book, page, name, where, children, actions, done }: { book: Book; page: number; name: ReactNode; where?: ReactNode; children?: ReactNode; actions?: ReactNode; done?: boolean }) {
  return (
    <article className="bk-item" data-book={book.slug} data-page={page}>
      <Cover book={book} page={page} small />
      <div className="bk-text">
        <h3><Link to={bookPage(book, page)}>{name}</Link>{done && <span className="bk-done"> Read</span>}</h3>
        <p className="ui-muted">{where ?? `${book.title}, page ${page}`}</p>
        {children}
      </div>
      {actions && <div className="bk-do">{actions}</div>}
    </article>
  );
}

export function PracticeLinks({ items, lead = 'Practise:' }: { items: readonly Practice[]; lead?: string }) {
  if (!items.length) return null;
  return <p className="bk-practice"><span className="ui-muted">{lead}</span> {items.map((p) => <Link key={p.code} to={p.to}>{p.label}</Link>)}</p>;
}
export function Bar({ part, label }: { part: number; label: string }) {
  return <svg className="bk-bar" viewBox="0 0 100 4" preserveAspectRatio="none" role="img" aria-label={label}><rect className="all" width="100" height="4" /><rect width={Math.max(0, Math.min(100, part * 100))} height="4" /></svg>;
}

export function Tick({ book, page, title, on }: { book: Book; page: number; title: string; on: boolean }) {
  return (
    <button type="button" className="bk-tick" aria-pressed={on} aria-label={`${title} is read`} title={on ? 'Read. Press to take it back' : 'Mark as read'} onClick={() => { void tickChapter(book, page, !on); }}>
      <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><rect x="1.5" y="1.5" width="13" height="13" rx="3" />{on && <path d="M4.5 8.5l2.4 2.4 4.6-5.2" />}</svg>
    </button>
  );
}

export function About({ book }: { book: Book }) {
  const [l, set] = useState<Licence | null>(null);
  useEffect(() => { let live = true; fetch(`/books/${book.slug}.licence.json`).then((r) => (r.ok ? r.json() : null)).then((x) => { if (live) set(x as Licence | null); }).catch(() => {  }); return () => { live = false; }; }, [book]);
  return (
    <div className="bk-about">
      <p>{book.credit}{book.licence && <> <a href={book.licence.url} target="_blank" rel="noreferrer">{book.licence.label}</a></>}{book.source && <> <a href={book.source} target="_blank" rel="noreferrer">Source</a></>} <a download href={fileFor(book)} aria-label={`Download ${book.title} as a PDF`}>Download the PDF</a></p>
      {l?.line && l.source && <p>The source says: {l.line}</p>}
      {l && l.people.some((p) => p.died) && <p>{l.people.filter((p) => p.died).map((p) => `${p.name}, ${p.role}, died in ${p.died}`).join('. ')}.{l.changed ? ` ${l.changed}` : ' The file is unchanged.'}</p>}
    </div>
  );
}
