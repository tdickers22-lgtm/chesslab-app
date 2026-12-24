import type { SearchEntry } from '../../../../shared/search';
import pawnPlans from './pawn-plans.json';
import shelf from './shelf.json';

export const TOPICS = ['All', 'Pawn structures', 'Middlegame plans', 'Endgames', 'Openings', 'Calculation'] as const;
export type Topic = typeof TOPICS[number];
export type Subject = Exclude<Topic, 'All'>;

export interface Chapter { title: string; page: number; fen?: string }
export interface Book {
  slug: string; title: string; author: string; year: number; pages: number;
  topic: string; subjects: Subject[]; source?: string; credit: string; licence?: { label: string; url: string };
  chapters: Chapter[];
}

const scan = 'Public domain scan · Historical notation';
const ALL: readonly Book[] = [
  {
    slug: 'pawn-plans', title: 'Pawn Plans', author: 'ChessLab', year: 2026, pages: 45,
    topic: 'Advanced workbook', subjects: ['Pawn structures', 'Middlegame plans', 'Openings', 'Calculation'],
    credit: 'Original ChessLab workbook. Algebraic notation. Each diagram is reached by the line on its page.',
    chapters: pawnPlans,
  },
  {
    slug: 'my-system', title: 'My System', author: 'Aron Nimzowitsch', year: 1930, pages: 330,
    topic: 'Positional play', subjects: ['Pawn structures', 'Middlegame plans'],
    source: 'https://commons.wikimedia.org/wiki/File:My_System.pdf',
    credit: 'English translation by Philip Hereford. ' + scan,
    chapters: [
      { title: 'Centre', page: 23 }, { title: 'Open files', page: 40 },
      { title: 'Pawn chains', page: 138, fen: 'rnbqkbnr/ppp2ppp/4p3/3pP3/3P4/8/PPP2PPP/RNBQKBNR b KQkq - 0 3' },
      { title: 'Position play', page: 159 }, { title: 'Doubled pawns', page: 185 },
      { title: 'The isolated queen’s pawn', page: 209, fen: 'r2q1rk1/pb2bppp/1p2pn2/8/1nBP4/2N1BN2/PP2QPPP/R2R2K1 w - - 0 1' },
      { title: 'Hanging pawns', page: 217 }, { title: 'Two bishops', page: 222 },
    ],
  },
  {
    slug: 'chess-studies', title: 'Chess Studies', author: 'Josef Kling and Bernhard Horwitz', year: 1851, pages: 265,
    topic: 'Endgame studies', subjects: ['Endgames', 'Calculation'],
    source: 'https://archive.org/details/chessstudiesore00horwgoog', credit: 'Edited by H. C. Mott. ' + scan,
    chapters: [
      { title: 'Pawn opposition', page: 18, fen: '3k4/3p4/3K4/8/8/8/3P4/8 w - - 0 1' },
      { title: 'Holding two pawns', page: 20, fen: '8/4k3/3p1p2/8/4P3/4K3/8/8 b - - 0 1' },
      { title: 'King penetration', page: 25, fen: '8/8/3pkp2/8/8/3PK3/5P2/8 w - - 0 1' },
      { title: 'Rook against bishop and pawn', page: 110, fen: '5b2/6pk/4K1R1/8/8/8/8/8 w - - 0 1' },
      { title: 'Queen against three pawns', page: 170, fen: '8/8/8/1Q6/7p/7p/p6K/k7 w - - 0 1' },
    ],
  },
  {
    slug: 'middle-game', title: 'The Middle Game in Chess', author: 'Eugene Znosko-Borovsky', year: 1930, pages: 248,
    topic: 'Planning', subjects: ['Middlegame plans', 'Calculation'],
    source: 'https://archive.org/details/middlegameinches00znos',
    credit: '1922 work, 1930 printing. Translation revised by P. W. Sergeant. ' + scan,
    chapters: [
      { title: 'Evaluating the position', page: 81 }, { title: 'Playing with an advantage', page: 126 },
      { title: 'Defending worse positions', page: 158 }, { title: 'Equal positions', page: 179 },
      { title: 'Manoeuvres', page: 203, fen: '1rq1nrk1/2pb1ppp/2np1b2/pp2p3/3PP3/1BP1BNNP/PP3PP1/R2QR1K1 w - - 0 1' },
      { title: 'Attack', page: 208 }, { title: 'Defence', page: 223 }, { title: 'Counterplay', page: 230 },
    ],
  },
  {
    slug: 'chess-openings', title: 'Chess Openings Ancient and Modern', author: 'E. Freeborough and C. E. Ranken', year: 1905, pages: 302,
    topic: 'Historical openings', subjects: ['Openings'],
    source: 'https://archive.org/details/chessopeningsanc00freerich',
    credit: '1905 catalogue date. Use the examples to trace ideas. Check current theory separately. ' + scan,
    chapters: [
      { title: 'Principles', page: 17 }, { title: 'Notation', page: 21 }, { title: 'Bishop’s Opening', page: 149 },
      { title: 'Vienna', page: 226, fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 1 2' },
      { title: 'French', page: 252 },
      { title: 'Sicilian', page: 258, fen: 'r1bqkbnr/pp1p1ppp/2n1p3/8/3NP3/2N5/PPP2PPP/R1BQKB1R b KQkq - 0 5' },
      { title: 'Queen’s pawn', page: 262 },
    ],
  },
  {
    slug: 'capablanca', title: 'Chess Fundamentals', author: 'José Raúl Capablanca', year: 1921, pages: 210,
    topic: 'Technique', subjects: ['Endgames', 'Middlegame plans'], source: 'https://github.com/lordlinks/Chess_Fundamentals',
    credit: 'Algebraic edition by lordlinks (2021). The 1934 preface is omitted.',
    licence: { label: 'CC0 for additions', url: '/books/capablanca-CC0.txt' },
    chapters: [
      { title: 'Rook mate', page: 26, fen: '7k/8/8/8/8/8/8/R6K w - - 0 1' },
      { title: 'Pawn endings', page: 35, fen: '5k2/6p1/4K1P1/5P2/8/8/8/8 w - - 0 1' },
      { title: 'Opposition', page: 58, fen: '8/8/4k3/1p5p/1P2K2P/8/8/8 w - - 0 1' },
      { title: 'Initiative', page: 82 }, { title: 'Rook endings', page: 111 }, { title: 'Illustrative games', page: 138 },
    ],
  },
  {
    slug: 'wikibooks', title: 'Chess', author: 'Wikibooks contributors', year: 2006, pages: 84,
    topic: 'Essentials', subjects: ['Openings', 'Calculation'], source: 'https://commons.wikimedia.org/wiki/File:Chess.pdf',
    credit: 'Unchanged edition. Contributor credits on PDF page 77.',
    licence: { label: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
    chapters: [
      { title: 'Notation', page: 14 }, { title: 'Tactics', page: 19 }, { title: 'Strategy', page: 26 },
      { title: 'Openings', page: 36 }, { title: 'Queen mate', page: 61, fen: '8/8/3k4/8/8/8/8/KQ6 w - - 0 1' },
    ],
  },
  {
    slug: 'euclid', title: 'The Chess Euclid', author: 'Joseph Kling', year: 1849, pages: 170,
    topic: 'Mate problems', subjects: ['Calculation'], source: 'https://archive.org/details/chesseuclidcolle00klin', credit: scan,
    chapters: [
      { title: 'Mate in two', page: 17, fen: 'r2q3r/1pp1p2p/p2p4/6p1/R7/5kBQ/8/7K w - - 0 1' },
      { title: 'Mate in three (top)', page: 29, fen: '8/8/8/7B/3p4/1RpK4/8/2k5 w - - 0 1' },
      { title: 'Mate in four', page: 50 },
    ],
  },
  {
    slug: 'common-sense', title: 'Common Sense in Chess', author: 'Emanuel Lasker', year: 1910, pages: 148,
    topic: 'Principles', subjects: ['Openings', 'Middlegame plans', 'Endgames'], source: 'https://archive.org/details/commonsenseinche00laskrich', credit: scan,
    chapters: [
      { title: 'Opening principles', page: 11 }, { title: 'Evans Gambit', page: 34 },
      { title: 'Attack', page: 60 }, { title: 'Defence', page: 88 }, { title: 'Endgames', page: 102 },
    ],
  },
  {
    slug: 'morphy', title: 'Morphy’s Games of Chess', author: 'Paul Morphy, notes by J. Löwenthal', year: 1898, pages: 552,
    topic: 'Annotated games', subjects: ['Middlegame plans', 'Calculation'], source: 'https://archive.org/details/morphysgamesofch00morpiala', credit: scan,
    chapters: [
      { title: 'Anderssen match', page: 25 }, { title: 'Blindfold games', page: 149 }, { title: 'Opera Game', page: 245 },
      { title: 'After 11.Bxb5+', page: 246, fen: 'rn2kb1r/p3qppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/R3K2R b KQkq - 0 11' },
    ],
  },
  {
    slug: 'instructor', title: 'The Modern Chess Instructor', author: 'W. Steinitz', year: 1889, pages: 254,
    topic: 'Opening theory', subjects: ['Openings'], source: 'https://archive.org/details/cu31924029919481', credit: scan,
    chapters: [
      { title: 'Notation', page: 23 }, { title: 'How to improve', page: 35 },
      { title: 'Ruy Lopez', page: 51, fen: 'r1bqkbnr/pppp1ppp/2n5/1B2p3/4P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3' },
      { title: 'Steinitz vs Chigorin', page: 216 },
    ],
  },
  {
    slug: 'berger', title: 'Theory and Practice of Endgames', author: 'Johann Berger', year: 1890, pages: 539,
    topic: 'Endgame manual', subjects: ['Endgames', 'Calculation'],
    source: 'https://archive.org/details/chessage-theory-and-practice-of-endgames',
    credit: 'Theorie und Praxis der Endspiele, translated by Chessage (2026). Algebraic notation. ' +
      'The great 19th-century endgame encyclopedia: about 550 positions ordered by material.',
    licence: { label: 'CC BY-NC-ND 4.0 for additions', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
    chapters: [
      { title: 'Queen mates the bare king', page: 20, fen: '4k3/8/8/8/8/8/8/KQ6 w - - 0 1' },
      { title: 'Rook mates the bare king', page: 22, fen: '8/8/8/8/8/8/5K1k/7R w - - 0 1' },
      { title: 'Bishop and knight together', page: 28 },
      { title: 'An unsupported passed pawn', page: 40 },
      { title: 'King and pawn: the opposition', page: 45, fen: '8/8/8/8/3k4/6P1/8/3K4 w - - 0 1' },
      { title: 'Rook and bishop against rook', page: 225 },
      { title: 'Rook against pawns', page: 348 },
      { title: 'Pawns against pawns', page: 474 },
    ],
  },
  {
    slug: 'laskers-manual', title: 'Lasker\u2019s Manual of Chess', author: 'Emanuel Lasker', year: 1927, pages: 459,
    topic: 'Complete course', subjects: ['Endgames', 'Middlegame plans', 'Openings', 'Calculation'],
    source: 'https://archive.org/details/chessage-laskers-manual-of-chess',
    credit: 'Algebraic edition by Chessage (2026), 469 diagrams, editor\u2019s notes and modern checks set apart from Lasker\u2019s own words.',
    licence: { label: 'CC BY-NC-ND 4.0 for additions', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
    chapters: [
      { title: 'The elements of chess', page: 9 },
      { title: 'Castling: what is legal', page: 12, fen: 'r3k2r/8/8/8/1Q6/8/8/R3K2R b KQkq - 0 1' },
      { title: 'Mate, stalemate, draw', page: 14 },
      { title: 'The theory of the openings', page: 66 },
      { title: 'The combination', page: 159 },
      { title: 'Zugzwang and stalemate', page: 215 },
      { title: 'Position play and the plan', page: 238 },
      { title: 'The theory of Steinitz', page: 260 },
      { title: 'Twenty-one annotated games', page: 363 },
    ],
  },
  {
    slug: 'chess-strategy', title: 'Chess Strategy', author: 'Edward Lasker', year: 1915, pages: 331,
    topic: 'Principles and games', subjects: ['Middlegame plans', 'Endgames', 'Openings', 'Calculation'],
    source: 'https://archive.org/details/chessage-chess-strategy',
    credit: 'Translated by J. Du Mont; algebraic edition by Chessage (2026). Principles first, then 48 annotated master games.',
    licence: { label: 'CC BY-NC-ND 4.0 for additions', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
    chapters: [
      { title: 'Hints for beginners: counting', page: 17 },
      { title: 'The smothered mate', page: 22, fen: '5r1k/6pp/7N/3Q4/8/8/8/6K1 w - - 0 5' },
      { title: 'General principles of strategy', page: 28 },
      { title: 'The opening', page: 32 },
      { title: 'The end-game', page: 66 },
      { title: 'The middle game', page: 109 },
      { title: 'Rubinstein vs. Capablanca', page: 292, fen: '2rqk1nr/pp2bppp/2n1b3/2pp4/3P4/2N2NP1/PP2PPBP/R1BQ1RK1 w k - 5 9' },
    ],
  },
  {
    slug: 'hastings-1895', title: 'The Hastings Chess Tournament 1895', author: 'ed. Horace F. Cheshire', year: 1896, pages: 600,
    topic: 'Annotated tournament', subjects: ['Middlegame plans', 'Calculation', 'Openings'],
    source: 'https://archive.org/details/chessage-hastings-1895',
    credit: 'Algebraic edition by Chessage (2026). All 221 games, annotated by the competitors (Lasker, Tarrasch, Steinitz, Pillsbury and others, none by his own hand).',
    licence: { label: 'CC BY-NC-ND 4.0 for additions', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
    chapters: [
      { title: 'Introduction', page: 13 },
      { title: 'Round 1', page: 23 },
      { title: 'Tchigorin vs. Pillsbury', page: 35, fen: 'r2q3r/pppkbpQp/5n2/4p3/2B1P3/2NP3P/PP4P1/n1BK1R2 w - - 2 14' },
      { title: 'Lasker vs. Tchigorin', page: 53 },
      { title: 'Pillsbury vs. Tarrasch', page: 58 },
      { title: 'Steinitz vs. Schlechter', page: 72 },
      { title: 'Lasker vs. Steinitz', page: 245 },
      { title: 'Awarding the prizes', page: 587 },
    ],
  },
  {
    slug: 'new-york-1924', title: 'New York 1924', author: 'Alexander Alekhine', year: 1925, pages: 700,
    topic: 'Annotated tournament', subjects: ['Middlegame plans', 'Calculation', 'Openings'],
    source: 'https://archive.org/details/chessage-new-york-1924',
    credit: 'Algebraic edition by Chessage (2026). All 110 games with Alekhine\u2019s annotations, his openings survey and the round reports. Lasker, at 55, won it.',
    licence: { label: 'CC BY-NC-ND 4.0 for additions', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' },
    chapters: [
      { title: 'Introduction', page: 11 },
      { title: 'Review of the tournament', page: 14 },
      { title: 'Janowski vs. Capablanca', page: 23 },
      { title: 'Lasker vs. Capablanca', page: 52 },
      { title: 'Alekhine vs. R\u00e9ti', page: 232 },
      { title: 'Capablanca vs. Lasker', page: 391, fen: 'r2qb2k/pp2b1rp/2n1pp2/3p1p2/3P1P1N/P1NBP2R/1P4PP/2RQ2K1 w - - 1 18' },
      { title: 'Alekhine vs. Capablanca', page: 570 },
      { title: 'The openings survey', page: 646 },
    ],
  },
];

export const BOOKS: readonly Book[] = shelf.length ? ALL.filter((b) => (shelf as string[]).includes(b.slug)) : ALL;

export const fileFor = (book: Book) => `/books/${book.slug}.pdf`;
export const bookPage = (book: Book, page: number) => `/books?book=${book.slug}&page=${page}`;
export const bookmark = (book: Book) => `chesslab.books.${book.slug}.page`;

export function validPage(book: Book, raw: string | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= book.pages ? n : null;
}

export function savedPage(book: Book): number | null {
  try { return validPage(book, localStorage.getItem(bookmark(book))); } catch { return null; }
}

export function bookEntries(): SearchEntry[] {
  return BOOKS.flatMap((b) => [
    { kind: 'book' as const, label: b.title, hint: b.author, to: bookPage(b, b.chapters[0].page), words: `${b.topic} ${b.subjects.join(' ')}` },
    ...b.chapters.slice(1).map((c) => ({ kind: 'chapter' as const, label: c.title, hint: `${b.title}, page ${c.page}`, to: bookPage(b, c.page) })),
  ]);
}
