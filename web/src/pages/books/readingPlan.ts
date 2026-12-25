import { bookOf, BOOKS, chapterAt, type Book, type Chapter, type Subject, type Topic } from './catalogue';

interface Task { topic: Subject; slug: string; page: number; title: string; prompt: string }
export interface Step extends Task { book: Book;  chapter: Chapter }

const TASKS: readonly Task[] = [
  { topic: 'Pawn structures', slug: 'pawn-plans', page: 4, title: 'Read your first pawn structure',
    prompt: 'Read page 2 first, it says how to look. Then give White a plan for the pawn on d4, turn the board and find Black\u2019s blockade.' },
  { topic: 'Pawn structures', slug: 'nimzowitsch-my-system', page: 211, title: 'Is the isolated pawn weak or strong?',
    prompt: 'Nimzowitsch weighs what the pawn costs against what it gives. Read on to page 220, where a neighbour joins it and the two become hanging pawns.' },
  { topic: 'Pawn structures', slug: 'nimzowitsch-my-system', page: 138, title: 'Hit a pawn chain at its base',
    prompt: 'White\u2019s chain starts at d4, so Black plays ...c5 and not ...f6. Then do page 22 of Pawn Plans, the same chain in the French Advance.' },
  { topic: 'Pawn structures', slug: 'pawn-plans', page: 13, title: 'Keep a bind, or get out of it',
    prompt: 'White has pawns on c4 and e4. Find what Black wants to trade, and what White has to keep an eye on. Page 15 goes on with it.' },
  { topic: 'Pawn structures', slug: 'pawn-plans', page: 25, title: 'Make the Nimzo exchange count',
    prompt: 'As Black, plan an attack on c4. As White, say which is faster: the bishop pair or a break in the centre. Compare page 16.' },
  { topic: 'Middlegame plans', slug: 'laskers-manual', page: 238, title: 'Make a plan from what you see',
    prompt: 'Read the chapter on the plan, then Steinitz\u2019s theory from page 260. Write down three small advantages you would collect before you look for anything forcing.' },
  { topic: 'Middlegame plans', slug: 'capablanca-career', page: 54, title: 'Win with more pawns on one side',
    prompt: 'The last game of the match with Marshall. Step through it on the board and stop when Black has his queenside majority. Say the plan, then read on.' },
  { topic: 'Middlegame plans', slug: 'tarrasch-300-games', page: 894, title: 'Guess Tarrasch\u2019s moves',
    prompt: 'The 21st game of the match with Chigorin. Cover the page, say your move and your reason, then read his note.' },
  { topic: 'Middlegame plans', slug: 'new-york-1924', page: 390, title: 'Watch a champion defend',
    prompt: 'Capablanca against Emanuel Lasker. Black holds a hard position for a long time. Guess his moves at each diagram, and look for the one Alekhine blames for the loss.' },
  { topic: 'Middlegame plans', slug: 'middle-game', page: 203, title: 'Improve a piece before you push',
    prompt: 'Name White\u2019s least useful piece. Give it a route and check what Black can do in the same time.' },
  { topic: 'Endgames', slug: 'capablanca', page: 58, title: 'Take the opposition',
    prompt: 'Read the pawn endings from page 35 up to here. Before each move say which king has to give way.' },
  { topic: 'Endgames', slug: 'berger', page: 45, title: 'Win with king and pawn',
    prompt: 'Play No. 22 both ways: push the pawn first and see it fall, then win with the king. Then do Nos. 23 to 25.' },
  { topic: 'Endgames', slug: 'kling-horwitz-studies', page: 9, title: 'Win or draw?',
    prompt: 'Say win or draw for Nos. I to VIII before you move a piece. Then play them on the board.' },
  { topic: 'Endgames', slug: 'capablanca', page: 111, title: 'Look for active rook moves',
    prompt: 'In each position find a check from far away and a way to get the rook behind the passed pawn. Compare them with waiting.' },
  { topic: 'Endgames', slug: 'kling-horwitz-studies', page: 59, title: 'Rook against running pawns',
    prompt: 'Count first: can the rook and the king stop the pawns together? Then read the line.' },
  { topic: 'Openings', slug: 'pawn-plans', page: 34, title: 'Choose a plan in the Vienna',
    prompt: 'See what happens to the f-pawn after the trade in the centre. Compare the closed position on page 37.' },
  { topic: 'Openings', slug: 'pawn-plans', page: 28, title: 'Two Sicilian centres',
    prompt: 'Compare Black\u2019s ...d5 break with the hole on d5 after ...e5 on page 31. Look at both from both sides.' },
  { topic: 'Attack and defence', slug: 'lasker-common-sense', page: 40, title: 'When to attack, and where',
    prompt: 'Lasker\u2019s rules for an attack, with his two bishop sacrifices against Bauer. Say the next move at each diagram.' },
  { topic: 'Attack and defence', slug: 'lasker-common-sense', page: 53, title: 'When not to worry',
    prompt: 'His rules for defence. Look for the moves you often play without need, and what he does instead.' },
  { topic: 'Attack and defence', slug: 'morphy-games', page: 343, title: 'Count the developing moves',
    prompt: 'Morphy at the opera. Count the moves each side spends on bringing out new pieces before the end.' },
  { topic: 'Attack and defence', slug: 'marshall-swindles', page: 156, title: 'Find the famous queen move',
    prompt: 'Levitsky against Marshall. Go through the game on the board, stop before Black\u2019s 23rd move and find it.' },
  { topic: 'Attack and defence', slug: 'alekhine-best-games', page: 419, title: 'Calculate as far as you can',
    prompt: 'Bogoljubow against Alekhine. Pick your move at each diagram and say your line to the end before you read his.' },
];

export const PLAN: readonly Step[] = TASKS.flatMap((t) => {
  const book = bookOf(t.slug), at = book && chapterAt(book, t.page);
  return book && at ? [{ ...t, book, chapter: at.chapter }] : [];
});

export const booksFor = (topic: Topic): readonly Book[] => (topic === 'All' ? BOOKS : BOOKS.filter((b) => b.subjects.includes(topic)));
export const planFor = (topic: Topic): readonly Step[] => (topic === 'All' ? PLAN : PLAN.filter((s) => s.topic === topic));
