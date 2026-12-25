export type EndgameGoal = 'W' | 'H' | 'L' | 'P' | 'J' | 'M';
export type EndgameGroup = 'rook' | 'pawn' | 'minor' | 'queen' | 'mates';
export interface EndgameFamily {
  id: string;
  group: EndgameGroup;
  label: string;

  hint: string;

  rule: string;

  engine?: boolean;
  words?: string;
}

export const GOAL_TEXT: Readonly<Record<EndgameGoal, string>> = {
  W: 'Win it', H: 'Hold it', L: 'Get to the Lucena', P: 'Get to the Philidor', J: 'Is it won or drawn?', M: 'Find the move',
};

export const PLAYED: readonly EndgameGoal[] = ['W', 'H', 'L', 'P'];

export const ENDGAME_GROUPS: ReadonlyArray<{ id: EndgameGroup; label: string; hint: string; words: string }> = [
  { id: 'rook', label: 'Rook endings', hint: 'All rook endings, shuffled', words: 'rook endgame endings' },
  { id: 'pawn', label: 'Pawn endings', hint: 'All king and pawn endings, shuffled', words: 'king pawn endgame endings' },
  { id: 'minor', label: 'Bishop and knight endings', hint: 'All bishop and knight endings, shuffled', words: 'minor piece endgame endings' },
  { id: 'queen', label: 'Queen endings', hint: 'All queen endings, shuffled', words: 'queen endgame endings' },
  { id: 'mates', label: 'Mates in the endgame', hint: 'Mate the bare king, shuffled', words: 'checkmate basic mates endgame' },
];

const f = (group: EndgameGroup, id: string, label: string, hint: string, rule: string, words = '', engine = false): EndgameFamily =>
  ({ id, group, label, hint, rule, ...(words && { words }), ...(engine && { engine }) });

export const FAMILIES: readonly EndgameFamily[] = [
  f('rook', 'lucena-reach', 'Lucena: get there', 'Reach the set-up that wins',
    'You want your king on the queening square, the pawn right behind it on the seventh, and your rook keeping their king off the next file. Bring king and pawn up while the rook cuts the king off.', 'lucena rook pawn reach set up far'),
  f('rook', 'lucena-win', 'Lucena: win it', 'Build the bridge and queen the pawn',
    'Build a bridge: put the rook on your fourth rank, step out with the king, and block the checks with the rook.', 'lucena bridge rook pawn'),
  f('rook', 'philidor-reach', 'Philidor: get there', 'Reach the set-up that draws',
    'You want your king in front of the pawn and your rook on the third rank from your side, before the pawn gets there.', 'philidor rook pawn reach set up far'),
  f('rook', 'philidor-hold', 'Philidor: hold it', 'Third-rank defence, then checks from behind',
    'Keep the rook on the third rank from your side until the pawn steps onto it. Then go to the far end and check from behind.', 'philidor third rank rook pawn draw'),
  f('rook', 'last-rank', 'Last-rank defence', 'Hold with a rook that has to wait',
    'Against a knight or rook pawn the rook can wait on the last rank, with the king in front of the pawn.', 'passive rook back rank first rank draw'),
  f('rook', 'short-side', 'Short side defence', 'King to the short side, checks from the long side',
    'Put your king on the short side of the pawn. The rook then has the long side for its checks, and needs room there.', 'side checks long side rook draw'),
  f('rook', 'front-checks', 'Checks from the front', 'Stop a pawn that is not far yet from in front',
    'Your rook checks from in front of the pawn, from the far end. The more ranks between them, the better.', 'frontal defence frontal checks rook draw'),
  f('rook', 'cut-off', 'King cut off', 'Keep the king away from the pawn, or get back to it',
    'The rook on a file next to their king keeps it away from the pawn. The more files between king and pawn, the better for the side with the pawn.', 'cut off rule of five rook'),
  f('rook', 'vancura', 'Vancura defence', 'Hold against a rook pawn from the side',
    'Put the rook beside the pawn, on the same rank. It hits the pawn, and it can check the king from the side when he comes to guard it.', 'vancura side rook pawn draw'),
  f('rook', 'rook-pawn-wins', 'Winning with a rook pawn', 'Get the king out from in front of the pawn',
    'Your king needs a way out from in front of the pawn. Keep their king cut off until it has one.', 'rook pawn a-pawn h-pawn win'),
  f('rook', 'rook-v-pawn', 'Rook against a pawn', 'Stop the passed pawn, or get it through',
    'The rook alone cannot win a pawn its king supports. Your king has to get close, or theirs has to be cut off.', 'rook versus passed pawn'),
  f('rook', 'rook-v-two-pawns', 'Rook against two pawns', 'One rook, two passed pawns',
    'Get the rook behind the pawns and the king in front of them.', 'rook versus connected pawns'),
  f('rook', 'rook-two-pawns', 'Rook and two pawns', 'Win with two pawns more',
    'Move king and pawns together. You may give one pawn back when the other one then gets to a won ending.', 'two extra pawns rook', true),
  f('rook', 'one-side', 'Three against two, four against three', 'All pawns on one side: press, or hold with a pawn less',
    'The side with more pawns wants a passed pawn. The side with fewer trades pawns whenever it can.', 'four against three three against two same side rook', true),

  f('pawn', 'square', 'The square of the pawn', 'Can the king catch the pawn?',
    'Draw a square from the pawn to its last rank. A king that can step into it catches the pawn. From its first square a pawn may go two steps, so count from one step ahead.', 'rule of the square catch passed pawn'),
  f('pawn', 'opposition', 'Opposition', 'Take the opposition, or keep it',
    'Put the kings opposite each other with one square between them, so that the other side has to move.', 'king pawn endgame'),
  f('pawn', 'key-squares', 'Key squares', 'Get the king to the squares that win',
    'Your king wants one of the three squares two ranks in front of the pawn. From the fifth rank on, the three right in front of it do as well.', 'king pawn critical squares'),
  f('pawn', 'shouldering', 'Shouldering', 'Keep the other king away from the pawn',
    'Put your king in the way of theirs while you go forward.', 'king pawn body check'),
  f('pawn', 'rook-pawn-corner', 'Rook pawn and the corner', 'Hold against a pawn on the edge',
    'A rook pawn does not win once the other king is in front of it. Run for the corner.', 'a-pawn h-pawn corner draw king'),
  f('pawn', 'two-against-one', 'Two pawns against one', 'Win with a pawn more, or hold with one less',
    'Bring the king up first. Trade the pawn only when the king and pawn ending after it is won.', 'extra pawn king'),
  f('pawn', 'outside-passer', 'Outside passed pawn', 'Send their king to the far side',
    'The far pawn pulls their king away. Your king then takes what he left behind.', 'distant passed pawn decoy'),
  f('pawn', 'protected-passer', 'Protected passed pawn', 'One pawn guards the other: bring the king',
    'Their king must stay near the passed pawn. Use that time to bring your own king round.', 'connected passed pawn guarded'),
  f('pawn', 'pawn-race', 'Pawn races', 'Both sides run. Count first',
    'Count the moves of both pawns. Then look who queens with check, or guards the other queening square.', 'race count tempo queen'),
  f('pawn', 'reti', "Reti's idea", 'Two aims with one king move',
    'Walk the diagonal: every step goes after their pawn and towards your own at the same time.', 'reti study diagonal king'),
  f('pawn', 'triangulation', 'Losing a move', 'Reach the same position with the other side to move',
    'Take three king moves for a step that needs two, so that the other side has to move first.', 'triangulation lost tempo spare'),
  f('pawn', 'zugzwang', 'Mutual zugzwang', 'Find the move that leaves them without a good one',
    'Look for the position in which whoever has to move loses something. Give them the move there.', 'mutual reciprocal zugzwang'),
  f('pawn', 'breakthrough', 'Breakthrough', 'Give up pawns so that one gets through',
    'Push a pawn into theirs. When they take, another one gets a free way.', 'sacrifice pawn majority', true),

  f('minor', 'wrong-bishop', 'Wrong bishop', 'Rook pawn and a bishop that misses its corner',
    "With a rook pawn, the bishop has to guard the queening square. If it does not, their king holds by getting to the corner.", 'wrong coloured bishop rook pawn corner draw'),
  f('minor', 'same-bishops', 'Bishops on the same colour', 'Bishop and pawn against bishop',
    'The defender holds when his king stands in front of the pawn on a square the bishop does not reach. Otherwise drive his bishop off the diagonal it guards.', 'same coloured bishops pawn'),
  f('minor', 'opposite-bishops', 'Opposite bishops', 'A pawn or two less, and still a draw',
    'Block the pawns on squares of the colour of your own bishop: theirs cannot chase you away.', 'opposite coloured bishops blockade draw'),
  f('minor', 'knight-pawn-v-knight', 'Knight and pawn against knight', 'Drive the knight away, or give it for the pawn',
    'The defender wants to give the knight for the pawn. The other side pushes it away from the squares it needs for that.', 'knight ending pawn'),
  f('minor', 'bishop-v-knight', 'Bishop against knight', 'With one pawn on the board',
    'A bishop stops a pawn from far away, a knight has to be close. Take squares away from the piece that defends.', 'bishop versus knight pawn'),
  f('minor', 'knight-v-pawn', 'Knight stops a pawn', 'Catch the pawn, often with a fork',
    'Look for a check or a fork that wins the time to get in front of the pawn or to take it.', 'knight versus passed pawn fork draw'),
  f('minor', 'rook-v-minor', 'Rook against bishop or knight', 'Hold with one piece against the rook, or win it',
    'Against the rook, a king with a bishop is safest in a corner the bishop does not guard. A knight should stay close to its king.', 'exchange up rook versus bishop knight'),
  f('minor', 'rook-bishop-v-rook', 'Rook and bishop against rook', 'Hold the hardest of the common draws',
    'Keep the king off the edge as long as you can. Pin the bishop to its king with your rook, or defend on the second rank.', 'cochrane defence second rank rook bishop draw'),

  f('queen', 'queen-v-pawn', 'Queen against a pawn', 'The pawn is about to queen',
    'Come closer with checks until their king has to stand in front of the pawn. Then your own king gets a move. Against a rook or bishop pawn there is stalemate, so your king must be near.', 'queen versus pawn seventh stalemate'),
  f('queen', 'queen-pawn-v-queen', 'Queen and pawn against queen', 'Hide from the checks, or keep them coming',
    'Walk your king to where you can answer a check with a check of your own.', 'queen ending perpetual cross check'),
  f('queen', 'queen-v-rook', 'Queen against rook', 'Win the rook, or mate',
    'Drive the king to the edge, then force the rook away from it. A fork wins it there.', 'queen versus rook win'),
  f('queen', 'queen-v-rook-pawn', 'Fortress: rook and pawn against queen', 'Hold against a queen',
    'The pawn guards the rook and the king stays behind them. The rook goes from one guarded square to another.', 'fortress rook pawn versus queen draw'),
  f('queen', 'queen-v-two-pawns', 'Queen against two pawns', 'Two pawns are running',
    'Use checks to get the queen in front of the pawn that is furthest, and bring your king.', 'queen versus two pawns'),

  f('mates', 'mate-queen', 'Mate with the queen', 'King and queen against the king',
    'Take squares away from their king until it stands on the edge, then bring your own king. Always leave it a move: stalemate is a draw.', 'checkmate basic queen'),
  f('mates', 'mate-rook', 'Mate with the rook', 'King and rook against the king',
    'Cut their king off with the rook, line by line. Check when the two kings stand opposite each other.', 'checkmate basic rook'),
  f('mates', 'mate-two-bishops', 'Mate with two bishops', 'Drive the king to the edge, then to a corner',
    'Two bishops side by side make a wall. Push their king to the edge with the help of your own king, then into a corner.', 'checkmate two bishops'),
  f('mates', 'mate-bishop-knight', 'Mate with bishop and knight', 'The long one: drive the king to the right corner',
    'You can only force the mate in a corner of the colour of your bishop. Drive the king to the edge first, then along it to that corner.', 'checkmate bishop knight w manoeuvre'),
];
const BY_ID = new Map(FAMILIES.map((x) => [x.id, x]));
export const familyById = (id: string | null | undefined): EndgameFamily | undefined => (id ? BY_ID.get(id) : undefined);
export const familiesOf = (group: EndgameGroup): EndgameFamily[] => FAMILIES.filter((x) => x.group === group);
export const isGroup = (id: string): id is EndgameGroup => ENDGAME_GROUPS.some((g) => g.id === id);

export const PAIRS: ReadonlyArray<{ id: 'lucena' | 'philidor'; label: string; hint: string; words: string; of: readonly string[] }> = [
  { id: 'lucena', label: 'Lucena', hint: 'Get there and win it, from near and far', words: 'rook endgame bridge win', of: ['lucena-reach', 'lucena-win'] },
  { id: 'philidor', label: 'Philidor', hint: 'Get there and hold it, from near and far', words: 'rook endgame third rank draw', of: ['philidor-reach', 'philidor-hold'] },
];

export const pagesOf = (group: EndgameGroup): Array<{ id: string; label: string; hint: string; words?: string; section: string;  kind: boolean }> =>
  familiesOf(group).flatMap((x) => [
    ...PAIRS.filter((p) => p.of[0] === x.id).map((p) => ({ ...p, section: `endgame.${p.id}`, kind: false })),
    { ...x, section: familySection(x.id), kind: true },
  ]);

export type DeckId = 'wins' | 'draws' | 'convert' | 'master';
export const DECKS: ReadonlyArray<{ id: DeckId; label: string; hint: string; words: string }> = [
  { id: 'wins', label: 'Wins you let slip', hint: 'Winning endings from your own games', words: 'my endgames own thrown' },
  { id: 'draws', label: 'Draws you let slip', hint: 'Endings you could have held', words: 'my endgames own thrown' },
  { id: 'convert', label: 'Convert an advantage', hint: 'You were winning. Win it against Stockfish', words: 'winning conversion advantage technique' },
  { id: 'master', label: 'Master endings', hint: 'A player over 2400 gave the result away. Do better', words: 'grandmaster endgame' },
];
export const isDeck = (id: string): id is DeckId => DECKS.some((d) => d.id === id);

export const familySection = (id: string): string => `endgame.${id.replace(/^(lucena|philidor)-/, '$1.')}`;

export type EndgamePage =
  | { kind: 'families'; id: string; label: string; hint: string; section: string; families: readonly EndgameFamily[];  named: boolean }
  | { kind: 'deck'; id: DeckId; label: string; hint: string; section: string };
export function endgamePage(id: string): EndgamePage | null {
  if (id === 'mixed') return { kind: 'families', id, label: 'Mixed endings', hint: 'All kinds, shuffled', section: 'endgame', families: FAMILIES, named: false };
  const deck = DECKS.find((d) => d.id === id), pair = PAIRS.find((p) => p.id === id), group = ENDGAME_GROUPS.find((g) => g.id === id), one = familyById(id);
  if (deck) return { kind: 'deck', id: deck.id, label: deck.label, hint: deck.hint, section: `endgame.${deck.id}` };
  if (pair) return { kind: 'families', id, label: pair.label, hint: pair.hint, section: `endgame.${id}`, families: pair.of.map((x) => familyById(x)!), named: true };
  if (group) return { kind: 'families', id, label: group.label, hint: group.hint, section: `endgame.${id}`, families: familiesOf(group.id), named: false };
  return one ? { kind: 'families', id, label: one.label, hint: one.hint, section: familySection(id), families: [one], named: true } : null;
}

export interface EndgameTask {

  ref: string;
  page: string;

  family: string | null;
  label: string;
  goal: EndgameGoal;
  fen: string;

  side: 'white' | 'black';

  rating: number;

  rule: string | null;
  by: 'tables' | 'engine';

  back?: boolean; seen?: boolean;

  won?: boolean;

  strong?: 'white' | 'black';

  best?: number;

  from?: { game?: string; ply?: number; url?: string | null; opponent?: string | null; year?: string | null; played?: string | null; players?: string; event?: string | null; up?: number | null };
}

export interface EndgameState { start: string; moves: string[]; goal: EndgameGoal;  mate?: boolean;  spar?: boolean }
export type EndHow = 'mate' | 'bare' | 'resign' | 'setup' | 'held' | 'draw' | 'found' | 'other';

export interface PlayAnswer {
  ok: boolean;
  by: 'tables' | 'engine';

  slip?: { title: string; body?: string; reply?: string };

  reply?: string;

  note?: string;
  end?: { how: EndHow; title: string; body?: string;  goOn?: boolean };
}

export interface FamilyNumbers { n: number; due: number;  last: Array<0 | 1> }
