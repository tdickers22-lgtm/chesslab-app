import { useEffect, useSyncExternalStore } from 'react';
import type { BookFacts, BookPlace, BookPlaces } from '../../../../shared/books';
import { api } from '../../lib/api';
import { bookmark, BOOKS, savedPage, type Book } from './catalogue';

interface Shelf { places: BookPlaces;  ready: boolean; facts: BookFacts | null; factsFailed: boolean }

const local = (): BookPlaces => Object.fromEntries(BOOKS.flatMap((b) => { const page = savedPage(b); return page ? [[b.slug, { page, at: 0, seen: [], read: [] }]] : []; }));
let shelf: Shelf = { places: local(), ready: false, facts: null, factsFailed: false };
const subs = new Set<() => void>();
const set = (next: Partial<Shelf>) => { shelf = { ...shelf, ...next }; subs.forEach((f) => f()); };

let asked: Promise<void> | null = null, askedAt = 0;
function load(): Promise<void> {
  if (asked && Date.now() - askedAt > 30_000) asked = null;
  return (asked ??= (askedAt = Date.now(), api<{ places: BookPlaces }>('/books')).then(async ({ places }) => {
    const mine = local(), missing = Object.keys(mine).filter((slug) => !places[slug]);
    set({ places: { ...mine, ...places }, ready: true });
    for (const slug of missing) await send(slug, { page: mine[slug].page, at: 1 });
  }).catch(() => { asked = null; set({ places: { ...local(), ...shelf.places }, ready: true }); }));
}
let askedFacts: Promise<void> | null = null, factsAt = 0;
function loadFacts(): Promise<void> {
  if (askedFacts && Date.now() - factsAt > 60_000) askedFacts = null;
  return (askedFacts ??= (factsAt = Date.now(), api<BookFacts>('/books/facts').then((facts) => set({ facts, factsFailed: false })).catch(() => { askedFacts = null; set({ factsFailed: true }); })));
}
interface Change { page?: number; seen?: boolean; chapter?: number; read?: boolean; at?: number }
async function send(slug: string, change: Change): Promise<void> {
  try { const p = await api<BookPlace>(`/books/${slug}`, { json: change }); set({ places: { ...shelf.places, [slug]: p } }); } catch {  }
}

export function atPage(book: Book, page: number, { seen = false, peek = false } = {}): void {
  if (peek) { if (seen) void send(book.slug, { page, seen, at: 1 }); return; }
  try { localStorage.setItem(bookmark(book), String(page)); } catch {  }
  void send(book.slug, seen ? { page, seen } : { page });
}
export const tickChapter = (book: Book, chapter: number, read: boolean): Promise<void> => send(book.slug, { chapter, read });

const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export function useShelf(withFacts = false): Shelf {
  const now = useSyncExternalStore(subscribe, () => shelf, () => shelf);
  useEffect(() => { void load(); if (withFacts) void loadFacts(); }, [withFacts]);
  return now;
}
