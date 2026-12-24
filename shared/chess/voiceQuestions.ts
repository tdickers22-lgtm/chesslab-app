import type { Chess, Color, PieceSymbol } from 'chess.js';
import { matchVoiceMove, spokenSquare } from './voiceMoves';

const pieceNames: Record<PieceSymbol, string> = {
  p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king',
};
const pieces = 'pawn|knight|bishop|rook|queen|king';
const pieceOnSquare = new RegExp(
  '^(?:(i|you|white|black|stockfish|my opponent) (?:have|has) (?:a |an |the )?|' +
  'is (?:there (?:a |an )?|(?:(my|your|the white|the black|white|black|stockfish\'s|the) )?))' +
  '(' + pieces + ') (?:on |at )?(.+)$',
);
const pieceLocation = new RegExp("^(?:where (?:is|are)|where's) (my|your|the white|the black|white|black|stockfish's) (" + pieces + ")s?$");
const fileNames: Record<string, string> = { a: 'A', b: 'B', c: 'C', d: 'D', e: 'E', f: 'F', g: 'G', h: 'H' };
const other = (color: Color): Color => color === 'w' ? 'b' : 'w';
const nameOf = (color: Color) => color === 'w' ? 'White' : 'Black';
const saySquare = (square: string) => fileNames[square[0]] + ' ' + square[1];

function ownerOf(word: string | undefined, player: Color): Color | undefined {
  if (word === 'white' || word === 'the white') return 'w';
  if (word === 'black' || word === 'the black') return 'b';
  if (word === 'i' || word === 'my') return player;
  if (word && word !== 'the') return other(player);
}

export function answerVoiceQuestion(board: Chess, player: Color, transcript: string): string | null {
  const text = transcript.toLowerCase().replace(/[’‘]/g, "'").replace(/[,.!?]/g, ' ')
    .replace(/\s+/g, ' ').trim().replace(/^(?:(?:wait|so|okay|ok) )+/, '')
    .replace(/ (?:right|correct|is that right|is that correct)$/, '')
    .replace(/^do (i|you) /, '$1 ').replace(/^does (white|black|stockfish|my opponent) have /, '$1 has ');

  if (/^(?:whose|who's) (?:turn|move)(?: is it)?$|^who (?:is|moves) (?:to move|next)$/.test(text)) {
    return board.turn() === player ? 'It is your move.' : 'It is Stockfish’s move.';
  }
  const check = /^(?:am i|is (white|black|stockfish|my opponent)|are you) in check$/.exec(text);
  if (check) {
    const color = check[1] ? ownerOf(check[1], player) : text.startsWith('am i') ? player : other(player);
    const subject = color === player ? 'You are' : nameOf(color ?? other(player)) + ' is';
    return subject + (board.turn() === color && board.isCheck() ? ' in check.' : ' not in check.');
  }

  const piece = pieceOnSquare.exec(text);
  const squareQuestion = /^(?:what(?:'s| is)|which piece is) (?:on|at) (.+)$/.exec(text);
  if (piece || squareQuestion) {
    const square = spokenSquare(piece?.[4] ?? squareQuestion![1]);
    if (!square) return 'Which square? Try saying the file and rank.';
    const onSquare = board.get(square);
    const actual = onSquare ? nameOf(onSquare.color).toLowerCase() + ' ' + pieceNames[onSquare.type] : null;
    if (piece) {
      const color = ownerOf(piece[1] ?? piece[2], player);
      if (onSquare && pieceNames[onSquare.type] === piece[3] && (!color || onSquare.color === color)) {
        return color === player
          ? 'Yes, your ' + piece[3] + ' is on ' + saySquare(square) + '.'
          : 'Yes, there’s a ' + actual + ' on ' + saySquare(square) + '.';
      }
      return actual ? 'No, there’s a ' + actual + ' on ' + saySquare(square) + '.' : 'No, ' + saySquare(square) + ' is empty.';
    }
    return actual ? 'There’s a ' + actual + ' on ' + saySquare(square) + '.' : saySquare(square) + ' is empty.';
  }

  const location = pieceLocation.exec(text);
  if (location) {
    const color = ownerOf(location[1], player);
    const name = location[2];
    const squares = board.board().flat().filter(p => p && p.color === color && pieceNames[p.type] === name)
      .map(p => saySquare(p!.square));
    if (!squares.length) return nameOf(color ?? player) + ' has no ' + name + 's.';
    return nameOf(color ?? player) + (squares.length === 1 ? ' has a ' + name + ' on ' : ' has ' + name + 's on ') +
      new Intl.ListFormat('en', { type: 'conjunction' }).format(squares) + '.';
  }

  const legal = /^(?:can|could) i (?:legally )?(?:play )?(.+)$/.exec(text);
  if (legal) {
    if (board.turn() !== player) return 'It is Stockfish’s move.';
    const options = matchVoiceMove(board, legal[1]);
    if (options.length > 1) return 'More than one piece could make that move. Say the starting square too.';
    return options.length === 1 ? 'Yes, that move is legal.' : 'That move is not legal in this position.';
  }

  if (/^(?:what|where|when|which|who|how|why|is|are|am|does|do|can|could)\b/.test(text)) {
    return 'I can describe pieces and squares, say whose turn it is, and check whether a move is legal.';
  }
  return null;
}
