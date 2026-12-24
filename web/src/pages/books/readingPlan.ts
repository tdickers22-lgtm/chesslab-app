import { BOOKS, type Subject, type Topic } from './catalogue';

type Step = { topic: Subject; slug: string; page: number; title: string; prompt: string };
const steps: Step[] = [
  { topic: 'Pawn structures', slug: 'pawn-plans', page: 4, title: 'Read your first pawn skeleton',
    prompt: 'Read the method on p. 2 first. In the Alapin, give White a plan for d4. Flip the board, find Black’s blockade, then compare pp. 7 and 10.' },
  { topic: 'Pawn structures', slug: 'my-system', page: 209, title: 'Test the blockade',
    prompt: 'Find a route to d5 for Black. Compare this position with the Alapin. Then go to p. 217 and explain what changes when the isolated pawn gains a neighbour.' },
  { topic: 'Pawn structures', slug: 'pawn-plans', page: 25, title: 'Make the Nimzo exchange count',
    prompt: 'As Black, plan an attack on c4. As White, decide whether your bishop pair and a central break are faster. Compare the Rossolimo on p. 16.' },
  { topic: 'Middlegame plans', slug: 'middle-game', page: 203, title: 'Improve a piece before pushing',
    prompt: 'Name White’s least useful piece. Give it a route and check what Black can do in the same time. Revisit p. 81 if you disagree with the author’s assessment.' },
  { topic: 'Endgames', slug: 'chess-studies', page: 18, title: 'Calculate the king route',
    prompt: 'Predict win or draw before moving. Play both sides on pp. 18, 20 and 25. Track which side still has a spare pawn move. Then try the rook study on p. 110.' },
  { topic: 'Endgames', slug: 'capablanca', page: 111, title: 'Look for active rook moves',
    prompt: 'For each position, find a checking square and a route behind a passed pawn. Compare those moves with defending passively. Review opposition on p. 58 if the rooks come off.' },
  { topic: 'Openings', slug: 'pawn-plans', page: 34, title: 'Choose a Vienna plan',
    prompt: 'Trace your f-pawn after the central exchange. Compare the closed position on p. 37. Check current moves in your repertoire before adopting a historical line.' },
  { topic: 'Openings', slug: 'pawn-plans', page: 28, title: 'Prepare both Sicilian centres',
    prompt: 'Compare Black’s ...d5 break with the hole on d5 after ...e5 on p. 31. Against 2.c3, return to pp. 4 and 7. Play both colours before checking the engine.' },
  { topic: 'Middlegame plans', slug: 'my-system', page: 138, title: 'Find the base of a chain',
    prompt: 'Which pawn can attack d4? Compare attacking the base with ...f6 against the head. Test the choice again in the French Advance on p. 22 of Pawn Plans.' },
  { topic: 'Calculation', slug: 'chess-studies', page: 170, title: 'Calculate a promotion race',
    prompt: 'Set a two-minute clock. Name the promotion threat first, then calculate checks until you see a safe king route. Test your answer for both sides.' },
  { topic: 'Calculation', slug: 'pawn-plans', page: 40, title: 'Transfer the patterns',
    prompt: 'Try pp. 40 to 43 without the engine. Give yourself one point for the structure and one for the plan. Check the explanations on pp. 44 and 45.' },
  { topic: 'Endgames', slug: 'berger', page: 45, title: 'Win the king and pawn ending',
    prompt: 'Play No. 22 both ways from p. 45: push the pawn first and watch it fall, then win with the king. Then read Nos. 23 to 25 and name the rule for a rook pawn.' },
  { topic: 'Endgames', slug: 'laskers-manual', page: 238, title: 'Judge a position by its lasting features',
    prompt: 'Read the plan chapter, then the Steinitz theory on p. 260. Write down the three small advantages you would collect before looking for anything forcing.' },
  { topic: 'Middlegame plans', slug: 'chess-strategy', page: 109, title: 'Learn one middlegame principle at a time',
    prompt: 'The middle game chapter gives each idea with a game. For the first three ideas, stop at each diagram and say the move before reading the note.' },
  { topic: 'Middlegame plans', slug: 'new-york-1924', page: 391, title: 'Watch a world champion defend',
    prompt: 'Capablanca vs. Lasker, round 14. Guess Lasker\u2019s defensive moves at each diagram. Then compare how Alekhine judged the same moment.' },
  { topic: 'Middlegame plans', slug: 'hastings-1895', page: 35, title: 'Study a tournament the old way',
    prompt: 'Tchigorin vs. Pillsbury, with Lasker\u2019s notes. Cover the moves after the diagram on p. 35 and find the move Tchigorin missed.' },
];

export const GUIDE = steps.filter((step) => BOOKS.some((b) => b.slug === step.slug)).map(step => {
  const book = BOOKS.find(b => b.slug === step.slug)!;
  const chapter = book.chapters.find(c => c.page === step.page)!;
  return { ...step, book, chapter };
});

export const booksFor = (topic: Topic) => BOOKS.filter(b => topic === 'All' || b.subjects.includes(topic));
export const guideFor = (topic: Topic) => GUIDE.filter(s => topic === 'All' || s.topic === topic);

const publisher = 'https://www.newinchess.com/';
const previews = publisher + 'media/wysiwyg/product_pdf/';
export const MODERN = [
  { title: 'Chess Structures: A Grandmaster Guide', author: 'Mauricio Flores Rios',
    why: 'First choice. Start with chapters 1 and 2 on isolated and hanging pawns. Continue with 11, 5, 8 and 9. The excerpt covers the Symmetric Benoni.',
    url: publisher + 'chess-structures-a-grandmaster-guide', excerpt: previews + 'Flores_Rios_Chess_Structures-excerpt.pdf' },
  { title: '100 Endgames You Must Know', author: 'Jesús de la Villa',
    why: 'Test the rook endings first. Replay any position you cannot defend from the weaker side.',
    url: publisher + '100-endgames-you-must-know', excerpt: previews + '9026.pdf' },
  { title: 'Mastering Chess Strategy', author: 'Johan Hellsten',
    why: 'For positions with no forcing move. Write down your worst piece and its best route before reading the plan.',
    url: publisher + 'mastering-chess-strategy', excerpt: previews + '5047.pdf' },
  { title: 'The Complete c3 Sicilian', author: 'Evgeny Sveshnikov',
    why: 'Compare the plans after 2...d5 and 2...Nf6 from both sides. Check sharp lines against current analysis.',
    excerpt: previews + '944.pdf' },
];
