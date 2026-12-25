import type { SearchEntry } from '../../../../shared/search';
import pawnPlans from './pawn-plans.json';
import shelf from './shelf.json';

export const TOPICS = ['All', 'Pawn structures', 'Middlegame plans', 'Endgames', 'Openings', 'Attack and defence'] as const;
export type Topic = typeof TOPICS[number];
export type Subject = Exclude<Topic, 'All'>;

export interface Chapter { title: string; page: number; fen?: string;  practice?: readonly string[] }
export interface Book {
  slug: string; title: string; author: string; year: number; pages: number;

  topic: string; subjects: Subject[]; source?: string; credit: string; licence?: { label: string; url: string };

  board?: true;

  margins?: readonly [number, number];

  older?: 'old notation' | 'basics';
  chapters: Chapter[];
}

const scan = 'Scan of the old printing.';
const NC = { label: 'CC BY-NC-ND 4.0', url: 'https://creativecommons.org/licenses/by-nc-nd/4.0/' };

const chessage = (id: string, words: string) => ({ board: true as const, margins: [0.15, 0.15] as const, source: `https://archive.org/details/chessage-${id}`, credit: `${words} The old text is in the public domain in the US. New material \u00a9 2026 Chessage.`, licence: NC });
const ch = (page: number, title: string, ...practice: string[]): Chapter => ({ title, page, ...(practice.length && { practice }) });

const WORKBOOK: Record<number, string[]> = {
  4: ['o:Sicilian_Defense_Alapin_Variation'], 7: ['o:Sicilian_Defense_Alapin_Variation'], 13: ['o:Sicilian_Defense_Accelerated_Dragon'],
  16: ['o:Sicilian_Defense_Nyezhmetdinov-Rossolimo_Attack'], 22: ['o:French_Defense_Advance_Variation'], 25: ['o:Nimzo-Indian_Defense'],
  28: ['o:Sicilian_Defense'], 34: ['o:Vienna_Game_Vienna_Gambit'], 37: ['o:Vienna_Game'],
};

const ALL: readonly Book[] = [
  {
    slug: 'pawn-plans', title: 'Pawn Plans', author: 'ChessLab', year: 2026, pages: 45,
    topic: 'Structures of the Sicilian, the French, the Vienna and the Nimzo, with a plan for each side', subjects: ['Pawn structures', 'Middlegame plans', 'Openings'],
    credit: 'Written for ChessLab. Each diagram is reached by the line on its page.',
    chapters: (pawnPlans as Chapter[]).map((c) => (WORKBOOK[c.page] ? { ...c, practice: WORKBOOK[c.page] } : c)),
  },
  {
    slug: 'nimzowitsch-my-system', title: 'My System', author: 'Aron Nimzowitsch', year: 1930, pages: 470,
    topic: 'Open files, passed pawns, blockade, restraint', subjects: ['Pawn structures', 'Middlegame plans', 'Endgames'],
    ...chessage('my-system', 'Translated by Philip Hereford, in modern notation, with checks where the old analysis is wrong.'),
    chapters: [
      ch(7, 'The centre and development', 'p:opening'), ch(24, 'Open files', 'e:rook'), ch(41, 'The seventh and eighth ranks', 'p:backRankMate'),
      ch(54, 'The passed pawn', 'p:advancedPawn', 'e:protected-passer'), ch(87, 'Exchanging pieces', 'e:convert'), ch(94, 'Endgame strategy', 'e:lucena-win'),
      ch(112, 'The pin', 'p:pin'), ch(129, 'Discovered check', 'p:discoveredCheck,doubleCheck'), ch(138, 'The pawn chain', 'o:French_Defense_Advance_Variation', 'o:Caro-Kann_Defense_Advance_Variation'),
      ch(157, 'Position play and the centre', 'm:tactic-or-not'), ch(187, 'Doubled pawns and restraint', 'o:Sicilian_Defense_Nyezhmetdinov-Rossolimo_Attack'),
      ch(211, 'The isolated queen\u2019s pawn', 'o:Sicilian_Defense_Alapin_Variation'), ch(225, 'The two bishops', 'e:minor'),
      ch(236, 'Overprotection', 'm:guess'), ch(246, 'Playing against weaknesses', 'e:convert'), ch(259, 'Fifty games', 'm:guess'),
    ],
  },
  {
    slug: 'tarrasch-300-games', title: 'Three Hundred Chess Games', author: 'Siegbert Tarrasch', year: 1895, pages: 915,
    topic: 'Clear plans from one great teacher\u2019s own games', subjects: ['Middlegame plans', 'Openings'],
    ...chessage('three-hundred-chess-games', 'Dreihundert Schachpartien, translated from the German by Chessage (2026), in modern notation.'),
    chapters: [
      ch(14, 'Breslau 1862 to 1880'), ch(54, 'Berlin 1880 to 1882'), ch(88, 'Halle 1882 to 1885'), ch(144, 'Hamburg 1885'), ch(198, 'Geroldsgr\u00fcn 1886'),
      ch(207, 'Frankfurt 1887'), ch(266, 'Nuremberg 1887 to 1888'), ch(320, 'Nuremberg tournament 1888'), ch(376, 'Leipzig 1888'), ch(399, 'Breslau 1889'),
      ch(473, 'Nuremberg 1889 to 1890'), ch(541, 'Manchester 1890'), ch(604, 'Nuremberg 1890 to 1892'), ch(684, 'Dresden 1892'), ch(735, 'Nuremberg 1892 to 1894'),
      ch(787, 'The match with Chigorin 1893', 'm:guess'),
    ],
  },
  {
    slug: 'capablanca-career', title: 'My Chess Career', author: 'Jos\u00e9 Ra\u00fal Capablanca', year: 1920, pages: 198,
    topic: 'Simple plans that lead into won endings', subjects: ['Middlegame plans', 'Endgames'],
    ...chessage('my-chess-career', '35 of his wins with his own notes, in modern notation.'),
    chapters: [
      ch(11, 'How he learned'), ch(13, 'The match with Corzo'), ch(23, 'The years 1906 to 1908'), ch(38, 'The match with Marshall', 'e:convert'),
      ch(60, 'San Sebastian 1911'), ch(97, 'Second visit to Europe'), ch(136, 'Up to the Rice Memorial'), ch(164, 'Manhattan Chess Club', 'm:guess'),
      ch(177, 'Kostic and Hastings 1919'), ch(194, 'His advice at the end'),
    ],
  },
  {
    slug: 'laskers-manual', title: 'Lasker\u2019s Manual of Chess', author: 'Emanuel Lasker', year: 1927, pages: 459,
    topic: 'How to judge a position and find the plan', subjects: ['Middlegame plans', 'Attack and defence', 'Openings'],
    ...chessage('laskers-manual-of-chess', 'In modern notation, 469 diagrams, with checks set apart from Lasker\u2019s own words.'),
    chapters: [
      ch(9, 'The elements of chess'), ch(23, 'A piece ahead', 'e:mates'), ch(44, 'Attacking several things at once', 'p:fork'), ch(66, 'The theory of the openings'),
      ch(86, 'Ponziani, Vienna and Scotch', 'o:Vienna_Game'), ch(141, 'Scandinavian, Sicilian, French, English', 'o:Sicilian_Defense'),
      ch(158, 'The combination: first examples', 'p:sacrifice'), ch(166, 'The patterns in combinations', 'p:deflection,attraction,clearance'),
      ch(191, 'Typical combinations: attack and defence', 'p:kingsideAttack'), ch(215, 'Zugzwang and stalemate', 'e:zugzwang'), ch(224, 'The promotion of the pawn', 'p:promotion'),
      ch(238, 'Position play and the plan', 'm:tactic-or-not'), ch(260, 'The theory of Steinitz'), ch(271, 'Lasting advantages', 'e:convert'),
      ch(284, 'The principle of attack', 'p:kingsideAttack'), ch(297, 'The principle of defence', 'm:defend'), ch(363, 'Twenty-one annotated games', 'm:guess'),
    ],
  },
  {
    slug: 'capablanca', title: 'Chess Fundamentals', author: 'Jos\u00e9 Ra\u00fal Capablanca', year: 1921, pages: 210, margins: [0.12, 0.06],
    topic: 'The endings and the technique everybody needs', subjects: ['Endgames', 'Middlegame plans'], source: 'https://github.com/lordlinks/Chess_Fundamentals',
    credit: 'Algebraic edition by lordlinks (2021). The 1934 preface is left out.',
    licence: { label: 'CC0 for additions', url: '/books/capablanca-CC0.txt' },
    chapters: [
      { title: 'Rook mate', page: 26, fen: '7k/8/8/8/8/8/8/R6K w - - 0 1', practice: ['e:mate-rook'] },
      { title: 'Pawn endings', page: 35, fen: '5k2/6p1/4K1P1/5P2/8/8/8/8 w - - 0 1', practice: ['e:pawn'] },
      { title: 'Opposition', page: 58, fen: '8/8/4k3/1p5p/1P2K2P/8/8/8 w - - 0 1', practice: ['e:opposition'] },
      { title: 'Initiative', page: 82, practice: ['m:chances'] }, { title: 'Rook endings', page: 111, practice: ['e:rook'] }, { title: 'Illustrative games', page: 138, practice: ['m:guess'] },
    ],
  },
  {
    slug: 'berger', title: 'Theory and Practice of Endgames', author: 'Johann Berger', year: 1890, pages: 539,
    topic: 'The endgame reference: look an ending up', subjects: ['Endgames'],
    ...chessage('theory-and-practice-of-endgames', 'Theorie und Praxis der Endspiele, translated by Chessage (2026), 550 positions by material, checked with modern tables.'),
    chapters: [
      { title: 'Mate with the queen', page: 20, fen: '8/8/4k3/8/8/8/8/KQ6 w - - 0 1', practice: ['e:mate-queen'] },
      { title: 'Mate with the rook', page: 22, fen: '8/8/8/3k4/8/8/8/KR6 w - - 0 1', practice: ['e:mate-rook'] },
      ch(28, 'Mate with bishop and knight', 'e:mate-bishop-knight'), ch(40, 'A passed pawn alone', 'e:square'),
      { title: 'King and pawn: the opposition', page: 45, fen: '8/8/8/8/8/1k4P1/8/2K5 w - - 0 1', practice: ['e:opposition', 'e:key-squares'] },
      ch(151, 'Queen against rook', 'e:queen-v-rook'), ch(183, 'Queen against pawns', 'e:queen-v-pawn'), ch(225, 'Rook and bishop against rook', 'e:rook-bishop-v-rook'),
      ch(269, 'Rook and pawns against rook', 'e:lucena', 'e:philidor'), ch(348, 'Rook against pawns', 'e:rook-v-pawn'), ch(399, 'Bishops of the same colour', 'e:same-bishops'),
      ch(415, 'Opposite bishops', 'e:opposite-bishops'), ch(423, 'Bishop against knight', 'e:bishop-v-knight'), ch(437, 'Knight against knight', 'e:knight-pawn-v-knight'),
      ch(476, 'Pawn against pawn', 'e:pawn-race'), ch(479, 'Two pawns against one', 'e:two-against-one'), ch(499, 'Two pawns against two', 'e:pawn'), ch(524, 'Many pawns', 'e:breakthrough'),
    ],
  },
  {
    slug: 'kling-horwitz-studies', title: 'Chess Studies', author: 'Josef Kling and Bernhard Horwitz', year: 1851, pages: 173,
    topic: 'Short endings to work out before you look', subjects: ['Endgames'],
    ...chessage('chess-studies', 'Edited by Henry C. Mott, in modern notation, with checks where a claimed win is a draw.'),
    chapters: [
      ch(9, 'King and pawns', 'e:opposition', 'e:pawn'), ch(27, 'Bishops and pawns', 'e:same-bishops'), ch(41, 'Knights, bishops and pawns', 'e:bishop-v-knight'),
      ch(51, 'Two pieces against one', 'e:minor'), ch(59, 'Rook against pawns', 'e:rook-v-pawn', 'e:rook-v-two-pawns'), ch(67, 'Rook against bishop or knight', 'e:rook-v-minor'),
      ch(84, 'Rooks against bishops or knights', 'e:rook-v-minor'), ch(103, 'Rook against rook', 'e:rook'), ch(111, 'Queen against pawns', 'e:queen-v-pawn', 'e:queen-v-two-pawns'),
      ch(119, 'Queens and pawns', 'e:queen-pawn-v-queen'), ch(128, 'Queen against rook', 'e:queen-v-rook'), ch(136, 'Queen against bishops and knights', 'e:queen'),
    ],
  },
  {
    slug: 'alekhine-best-games', title: 'My Best Games of Chess 1908-1923', author: 'Alexander Alekhine', year: 1927, pages: 586,
    topic: 'Attack and long calculation, explained by the winner', subjects: ['Attack and defence', 'Openings'],
    ...chessage('my-best-games-1908-1923', '100 games with his own notes, in modern notation.'),
    chapters: [
      ch(7, 'St. Petersburg 1909'), ch(19, 'Hamburg 1910'), ch(31, 'Carlsbad 1911'), ch(56, 'Stockholm 1912'), ch(74, 'Vilna 1912'), ch(98, 'St. Petersburg 1913'),
      ch(110, 'Scheveningen 1913'), ch(122, 'St. Petersburg 1913 to 1914'), ch(145, 'St. Petersburg 1914'), ch(162, 'Mannheim 1914'), ch(190, 'Local, exhibition and match games', 'p:sacrifice'),
      ch(294, 'Moscow 1920'), ch(300, 'Triberg 1921'), ch(315, 'Budapest 1921'), ch(338, 'The Hague 1921'), ch(353, 'Pistyan 1922'), ch(387, 'London 1922'),
      ch(407, 'Hastings 1922', 'm:calculation'), ch(427, 'Vienna 1922'), ch(457, 'Margate 1923'), ch(463, 'Carlsbad 1923', 'p:kingsideAttack'), ch(509, 'Portsmouth 1923'), ch(524, 'Exhibition games'),
    ],
  },
  {
    slug: 'marshall-swindles', title: 'Marshall\u2019s Chess \u201cSwindles\u201d', author: 'Frank J. Marshall', year: 1914, pages: 335,
    topic: 'Fighting on from a bad position', subjects: ['Attack and defence', 'Openings'],
    ...chessage('chess-swindles', '133 games, in modern notation.'),
    chapters: [
      ch(9, 'What a swindle is'), ch(13, 'The queen\u2019s-side openings'), ch(22, 'The King\u2019s Gambit', 'o:Kings_Gambit'), ch(27, 'The games', 'm:defend'), ch(325, 'Three endgame puzzles', 'p:mateIn2'),
    ],
  },
  {
    slug: 'morphy-games', title: 'Morphy\u2019s Games of Chess', author: 'Paul Morphy, notes by Johann L\u00f6wenthal', year: 1860, pages: 785,
    topic: 'Quick development against slow play', subjects: ['Attack and defence', 'Openings'],
    ...chessage('morphys-games-of-chess', '206 games, in modern notation.'),
    chapters: [
      ch(8, 'Match with Anderssen'), ch(51, 'Match with Harrwitz'), ch(82, 'Match with L\u00f6wenthal'), ch(136, 'Match with Mongredien'), ch(185, 'Blindfold games', 'm:blindfold'),
      ch(320, 'Consultation games', 'p:operaMate'), ch(354, 'Simultaneous games'), ch(375, 'Casual games', 'p:sacrifice'), ch(619, 'Games at odds'), ch(682, 'Miscellaneous games'), ch(719, 'New York 1857'),
    ],
  },
  {
    slug: 'lasker-common-sense', title: 'Common Sense in Chess', author: 'Emanuel Lasker', year: 1896, pages: 77,
    topic: 'Twelve lectures, short enough for a weekend', subjects: ['Attack and defence', 'Openings', 'Endgames'],
    ...chessage('common-sense-in-chess', 'His London lectures, in modern notation.'),
    chapters: [
      ch(8, 'Development', 'p:opening'), ch(13, 'Ruy Lopez with 3...Nf6'), ch(18, 'Ruy Lopez with 3...a6'), ch(24, 'The Evans Gambit', 'o:Italian_Game_Evans_Gambit'),
      ch(30, 'The King\u2019s Bishop\u2019s Gambit', 'o:Kings_Gambit_Accepted'), ch(35, 'The French Defence', 'o:French_Defense'), ch(40, 'The attack', 'p:kingsideAttack'), ch(53, 'The defence', 'm:defend'), ch(60, 'The endgame', 'e:mixed'),
    ],
  },
  {
    slug: 'new-york-1924', title: 'New York 1924', author: 'Alexander Alekhine', year: 1925, pages: 700,
    topic: 'All 110 games of one great tournament, with Alekhine\u2019s notes', subjects: ['Middlegame plans', 'Openings'],
    ...chessage('new-york-1924', 'Edited by Hermann Helms, in modern notation, with the openings survey and the round reports.'),
    chapters: [
      ch(11, 'Introduction'), ch(14, 'Review of the tournament'), ch(21, 'Rounds 1 to 5'), ch(153, 'Rounds 6 to 10'), ch(306, 'Rounds 11 to 15', 'm:guess'),
      ch(446, 'Rounds 16 to 22'), ch(646, 'The openings: 1.e4'), ch(664, 'The openings: 1.d4'), ch(676, 'The openings: Indian and R\u00e9ti'),
    ],
  },
  {
    slug: 'hastings-1895', title: 'The Hastings Chess Tournament 1895', author: 'ed. Horace F. Cheshire', year: 1896, pages: 600,
    topic: 'All the games of one tournament, noted by the players themselves', subjects: ['Attack and defence', 'Openings'],
    ...chessage('hastings-1895', 'The games of the tournament with notes by other players in it, in modern notation.'),
    chapters: [
      ch(13, 'Introduction'), ch(23, 'Rounds 1 to 5'), ch(154, 'Rounds 6 to 10'), ch(288, 'Rounds 11 to 15', 'm:guess'), ch(421, 'Rounds 16 to 21'), ch(587, 'The prizes'),
    ],
  },
  {
    slug: 'steinitz-instructor', title: 'The Modern Chess Instructor', author: 'Wilhelm Steinitz', year: 1889, pages: 474,
    topic: 'The first world champion on 1.e4 e5', subjects: ['Openings'],
    ...chessage('modern-chess-instructor', 'In modern notation. The opening lines are from 1889: check them before you play them.'),
    chapters: [
      ch(32, 'How to improve'), ch(38, 'The modern school'), ch(41, 'What the pieces are worth'), ch(51, 'Ruy Lopez', 'o:Ruy_Lopez'), ch(143, 'Four Knights and Three Knights', 'o:Four_Knights_Game'),
      ch(176, 'Scotch Gambit', 'o:Scotch_Game'), ch(242, 'Two Knights Defence', 'o:Italian_Game'), ch(290, 'Petroff\u2019s Defence', 'o:Petrovs_Defense'), ch(337, 'Philidor\u2019s Defence', 'o:Philidor_Defense'), ch(385, 'The match with Chigorin 1889'),
    ],
  },
  {
    slug: 'middle-game', title: 'The Middle Game in Chess', author: 'Eugene Znosko-Borovsky', year: 1930, pages: 248,
    topic: 'Space, time and force', subjects: ['Middlegame plans'], older: 'old notation',
    source: 'https://archive.org/details/middlegameinches00znos',
    credit: '1922 work, 1930 printing. Translation revised by P. W. Sergeant. ' + scan,
    chapters: [
      { title: 'Space, time and force', page: 17 }, { title: 'The pieces and their control', page: 44 }, { title: 'What the game is about', page: 66 }, { title: 'The opening', page: 77 },
      { title: 'Judging the position', page: 81 }, { title: 'Making a plan and carrying it out', page: 96 }, { title: 'Playing with an advantage', page: 126, practice: ['e:convert'] },
      { title: 'Defending worse positions', page: 158, practice: ['m:defend'] }, { title: 'Equal positions', page: 179 },
      { title: 'Manoeuvres', page: 203, fen: '1rq1nrk1/2pb1ppp/2np1b2/pp2p3/3PP3/1BP1BNNP/PP3PP1/R2QR1K1 w - - 0 1' },
      { title: 'Attack', page: 208, practice: ['p:kingsideAttack'] }, { title: 'Defence', page: 223, practice: ['m:defend'] }, { title: 'Counterplay', page: 230 },
    ],
  },
  {
    slug: 'chess-openings', title: 'Chess Openings Ancient and Modern', author: 'E. Freeborough and C. E. Ranken', year: 1905, pages: 302,
    topic: 'What people played before 1900', subjects: ['Openings'], older: 'old notation',
    source: 'https://archive.org/details/chessopeningsanc00freerich',
    credit: '1905 catalogue date. For ideas and history, not for current theory. ' + scan,
    chapters: [
      { title: 'Principles', page: 17 }, { title: 'Notation', page: 21 }, { title: 'King\u2019s knight openings', page: 23 }, { title: 'Bishop\u2019s Opening', page: 149 }, { title: 'King\u2019s gambits', page: 161, practice: ['o:Kings_Gambit'] },
      { title: 'Vienna', page: 226, fen: 'rnbqkbnr/pppp1ppp/8/4p3/4P3/2N5/PPPP1PPP/R1BQKBNR b KQkq - 1 2', practice: ['o:Vienna_Game'] },
      { title: 'French', page: 252, practice: ['o:French_Defense'] },
      { title: 'Sicilian', page: 258, fen: 'r1bqkbnr/pp1p1ppp/2n1p3/8/3NP3/2N5/PPP2PPP/R1BQKB1R b KQkq - 0 5', practice: ['o:Sicilian_Defense'] },
      { title: 'Queen\u2019s pawn', page: 262 }, { title: 'Games at odds', page: 275 },
    ],
  },
  {
    slug: 'euclid', title: 'The Chess Euclid', author: 'Josef Kling', year: 1849, pages: 170,
    topic: 'Composed mates to solve', subjects: ['Attack and defence'], older: 'old notation', source: 'https://archive.org/details/chesseuclidcolle00klin', credit: scan,
    chapters: [
      { title: 'Mate in two', page: 17, fen: 'r2q3r/1pp1p2p/p2p4/6p1/R7/5kBQ/8/7K w - - 0 1', practice: ['p:mateIn2'] },
      { title: 'Mate in three (top)', page: 29, fen: '8/8/8/7B/3p4/1RpK4/8/2k5 w - - 0 1', practice: ['p:mateIn3'] },
      { title: 'Mate in four', page: 50, practice: ['p:mateIn4'] },
    ],
  },
  {
    slug: 'wikibooks', title: 'Chess', author: 'Wikibooks contributors', year: 2006, pages: 84, margins: [0.07, 0.07],
    topic: 'The rules and the first steps', subjects: ['Openings'], older: 'basics', source: 'https://commons.wikimedia.org/wiki/File:Chess.pdf',
    credit: 'Unchanged edition. The contributors are named on page 77.',
    licence: { label: 'CC BY-SA 3.0', url: 'https://creativecommons.org/licenses/by-sa/3.0/' },
    chapters: [
      { title: 'Notation', page: 14 }, { title: 'Tactics', page: 19 }, { title: 'Strategy', page: 26 },
      { title: 'Openings', page: 36 }, { title: 'Queen mate', page: 61, fen: '8/8/3k4/8/8/8/8/KQ6 w - - 0 1', practice: ['e:mate-queen'] },
    ],
  },
];

export const BOOKS: readonly Book[] = shelf.length ? ALL.filter((b) => (shelf as string[]).includes(b.slug)) : ALL;
export const bookOf = (slug: string | null | undefined): Book | undefined => BOOKS.find((b) => b.slug === slug);

export interface Gone { title: string;  why?: string; now?: string; pages?: ReadonlyArray<readonly [old: number, now: number]> }
export const GONE: Readonly<Record<string, Gone>> = {
  'my-system': { title: 'My System', now: 'nimzowitsch-my-system', pages: [[1, 7], [23, 7], [40, 24], [138, 138], [159, 157], [185, 187], [209, 211], [217, 220], [222, 225]] },
  'chess-studies': { title: 'Chess Studies', now: 'kling-horwitz-studies', pages: [[1, 9], [110, 67], [170, 111]] },
  'common-sense': { title: 'Common Sense in Chess', now: 'lasker-common-sense', pages: [[1, 8], [34, 24], [60, 40], [88, 53], [102, 60]] },
  morphy: { title: 'Morphy\u2019s Games of Chess', now: 'morphy-games', pages: [[1, 8], [149, 185], [245, 339]] },
  instructor: { title: 'The Modern Chess Instructor', now: 'steinitz-instructor', pages: [[1, 32], [51, 51], [216, 385]] },
  'chess-strategy': { title: 'Chess Strategy by Edward Lasker', why: 'He died in 1981, so it is not free to share yet.' },
};

export function pageNow(old: string, page: number | null): { book: Book; page: number } | null {
  const g = Object.hasOwn(GONE, old) ? GONE[old] : undefined, book = bookOf(g?.now);
  if (!g || !book) return null;
  let to = book.chapters[0].page;
  for (const [from, now] of g.pages ?? []) if (page !== null && page >= from) to = now;
  return { book, page: to };
}

export const fileFor = (book: Book) => `/books/${book.slug}.pdf`;
export const bookPage = (book: Book, page: number) => `/books?book=${book.slug}&page=${page}`;
export const bookmark = (book: Book | string) => `chesslab.books.${typeof book === 'string' ? book : book.slug}.page`;

export function validPage(book: Book, raw: string | null): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n <= book.pages ? n : null;
}

export function savedPage(book: Book): number | null {
  try { return validPage(book, localStorage.getItem(bookmark(book))); } catch { return null; }
}

export function chapterAt(book: Book, page: number): { chapter: Chapter; end: number } | null {
  const i = book.chapters.filter((c) => c.page <= page).length - 1;
  return i < 0 ? null : { chapter: book.chapters[i], end: (book.chapters[i + 1]?.page ?? book.pages + 1) - 1 };
}

export function bookEntries(): SearchEntry[] {
  return BOOKS.flatMap((b) => [
    { kind: 'book' as const, label: b.title, hint: b.author, to: bookPage(b, b.chapters[0].page), words: `${b.topic} ${b.subjects.join(' ')}` },
    ...b.chapters.slice(1).map((c) => ({ kind: 'chapter' as const, label: c.title, hint: `${b.title}, page ${c.page}`, to: bookPage(b, c.page) })),
  ]);
}
