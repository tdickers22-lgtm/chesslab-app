export interface Buy {
  need: string; title: string; author: string; publisher: string; year: number;

  contents: string;
  band?: string;
  why: string;
  start: string;
  practice: readonly string[];

  free?: { slug: string; page: number };

  opening?: string;
}

export const BANDS = 'https://www.chessdojo.club/learn/books';
const sample = (n: number) => `https://www.newinchess.com/media/wysiwyg/product_pdf/${n}.pdf`;

export const BUY: readonly Buy[] = [
  {
    need: 'Pawn structures', title: 'Chess Structures: A Grandmaster Guide', author: 'Mauricio Flores Rios', publisher: 'Quality Chess', year: 2015, contents: sample(7495), band: '2100 to 2300',
    why: 'Buy this one first. It goes through the structures one by one, with the plans of both sides and whole games. The free books say little about today\u2019s openings.',
    start: 'Chapter 11, the Maroczy bind. Then 1, the isolated pawn, 5, the structure after cxd5 exd5 in the Queen\u2019s Gambit, 10, the hedgehog, and in 22 the parts on the Dragon and the Scheveningen.',
    practice: ['o:Sicilian_Defense_Accelerated_Dragon', 'o:Sicilian_Defense_Alapin_Variation'], free: { slug: 'pawn-plans', page: 13 },
  },
  {
    need: 'Endings to know by heart', title: '100 Endgames You Must Know', author: 'Jes\u00fas de la Villa', publisher: 'New In Chess', year: 2015, contents: sample(9026), band: '2100 to 2300',
    why: 'A hundred endings with a known result, one short lesson each.',
    start: 'Chapter 10, rook and pawn against rook: ending 52 is Philidor, 53 Lucena, 54 the long side, 66 Vancura. Then endings 1 to 9 and the test after them.',
    practice: ['e:philidor', 'e:lucena', 'e:vancura', 'e:key-squares'], free: { slug: 'berger', page: 269 },
  },
  {
    need: 'Playing endings well', title: 'Endgame Strategy', author: 'Mikhail Shereshevsky', publisher: 'New In Chess', year: 2022, contents: sample(9144), band: '1700 to 2100',
    why: 'How to win the endings no table of positions covers: with a plan and without hurry.',
    start: 'Chapter 1, the king to the centre, chapter 2, the second weakness, chapter 3, thinking in set-ups, and chapter 12, do not hurry.',
    practice: ['e:convert', 'e:wins', 'e:master'], free: { slug: 'nimzowitsch-my-system', page: 94 },
  },
  {
    need: 'Quiet positions', title: 'Mastering Chess Strategy', author: 'Johan Hellsten', publisher: 'Everyman Chess', year: 2010, contents: sample(5047), band: '2000 to 2300',
    why: 'For the moment when nothing is forced. The second half is exercises, sorted the same way as the chapters.',
    start: 'Chapter 2, improving the pieces, and its exercises 1 to 90. Then chapter 3, trades, and chapter 4, pawn play.',
    practice: ['m:tactic-or-not', 'm:guess'], free: { slug: 'laskers-manual', page: 238 },
  },
  {
    need: 'Calculation', title: 'Forcing Chess Moves', author: 'Charles Hertan', publisher: 'New In Chess', year: 2019, contents: sample(9087), band: '1700 to 1800',
    why: 'Trains one habit: look at the most forcing move first, also when it looks wrong.',
    start: 'Chapters 1 and 2 for the patterns, then 4, surprise moves, 6, quiet moves, and 8, in-between moves. Each ends with exercises.',
    practice: ['m:calculation', 'p:quietMove,intermezzo', 'm:chances'], free: { slug: 'alekhine-best-games', page: 419 },
  },
  {
    need: 'Defence', title: 'How to Defend in Chess', author: 'Colin Crouch', publisher: 'Gambit', year: 2007, contents: 'http://www.gambitbooks.com/books/How_to_Defend_in_Chess.html',
    why: 'How two world champions held bad positions: Lasker made trouble, Petrosian stopped the attack before it began.',
    start: 'The first part on ways to defend, then the games of Lasker, then those of Petrosian.',
    practice: ['m:defend', 'p:defensiveMove'], free: { slug: 'lasker-common-sense', page: 53 },
  },
  {
    need: 'White with the Vienna Gambit', title: 'The Vienna Gambit for the Club Player', author: 'Colin Payne and Mike Read', publisher: 'by the authors', year: 2021,
    contents: 'https://books.google.com/books/about/The_Vienna_Gambit_for_the_Club_Player.html?id=fKN1zgEACAAJ',
    why: 'If you play 2.Nc3 and 3.f4 against 2...Nf6. Every chapter ends with a game that has notes.',
    start: 'The first three chapters: Black takes on f4, plays 3...d6, or something else that is not best. Then the main line with 3...d5.',
    practice: ['o:Vienna_Game_Vienna_Gambit'], opening: 'Vienna_Game_Vienna_Gambit',
  },
  {
    need: 'White with the Vienna and Bc4', title: 'The Modern Vienna Game', author: 'Roman Ovetchkin and Sergei Soloviov', publisher: 'Chess Stars', year: 2015,
    contents: 'https://www.niggemann.com/en/the-modern-vienna-game.html',
    why: 'If you put the bishop on c4, play d3 and push f4 later.',
    start: 'Part 1 (chapters 1 to 14), where Black plays both ...Nf6 and ...Nc6. Then part 3 (chapters 22 to 24), where Black plays 2...Nc6 without ...Nf6.',
    practice: ['o:Vienna_Game'], opening: 'Vienna_Game_Max_Lange_Defense',
  },
  {
    need: 'Black with the Accelerated Dragon', title: 'The Sicilian Accelerated Dragon', author: 'Peter Heine Nielsen and Carsten Hansen', publisher: '20th anniversary edition', year: 2018, contents: sample(7961),
    why: 'Eight of its sixteen chapters are about the Maroczy bind, White\u2019s set-up with pawns on c4 and e4.',
    start: 'Chapter 1, 7...Ng4, and chapters 3 to 5, the classical set-up. Choose one of them, then read chapters 10 and 11 for 7.Bc4.',
    practice: ['o:Sicilian_Defense_Accelerated_Dragon'], opening: 'Sicilian_Defense_Accelerated_Dragon', free: { slug: 'pawn-plans', page: 13 },
  },
  {
    need: 'Black against the other Sicilians', title: 'Beat the Anti-Sicilians', author: 'Robert Ris', publisher: 'Thinkers Publishing', year: 2022, contents: 'https://thinkerspublishing.com/product/beat-the-anti-sicilians/',
    why: 'Answers to everything but the open Sicilian, for Black with 2...Nc6.',
    start: 'Chapters 5 to 7, the Alapin, and chapters 1 to 4, the Rossolimo. Chapter 9 is the Grand Prix Attack, 11 the Closed Sicilian.',
    practice: ['o:Sicilian_Defense_Alapin_Variation', 'o:Sicilian_Defense_Nyezhmetdinov-Rossolimo_Attack'], opening: 'Sicilian_Defense_Alapin_Variation', free: { slug: 'pawn-plans', page: 16 },
  },
];

export const LATER: ReadonlyArray<{ title: string; author: string; why: string }> = [
  { title: 'Evaluate Like a Grandmaster', author: 'Eugene Perelshteyn and Nate Solon, 2022', why: 'Next: say who is better, and why.' },
  { title: 'Improve Your Chess Calculation', author: 'R. B. Ramesh, New In Chess, 2022', why: 'Next, after Hertan. Its hard exercises take a long time.' },
  { title: 'Endgame Manual', author: 'Mark Dvoretsky', why: 'Not yet. ChessDojo lists it from 2300.' },
  { title: 'Grandmaster Preparation: Calculation', author: 'Jacob Aagaard', why: 'Not yet. ChessDojo lists it from 2200.' },
];
