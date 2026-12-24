import type { Chess, Move, Square } from 'chess.js';

export const MIN_VOICE_ELO = 400;
export const MAX_VOICE_ELO = 3190;
export const MAX_VOICE_PLIES = 600;
export const MIN_STOCKFISH_ELO = 1320;

export function isVoiceElo(elo: unknown): elo is number {
  return typeof elo === 'number' && Number.isInteger(elo) && elo >= MIN_VOICE_ELO && elo <= MAX_VOICE_ELO;
}

export function beginnerVoiceMove(board: Chess, elo: number, random = Math.random): Move | undefined {
  if (elo >= MIN_STOCKFISH_ELO) return;
  const weakness = (MIN_STOCKFISH_ELO - elo) / (MIN_STOCKFISH_ELO - MIN_VOICE_ELO);
  if (random() >= weakness * 0.85) return;
  const moves = board.moves({ verbose: true });
  return moves[Math.floor(random() * moves.length)];
}

const phonetics: Record<string, string> = {
  ay: 'a', alpha: 'a', bee: 'b', bravo: 'b', see: 'c', sea: 'c', charlie: 'c',
  dee: 'd', delta: 'd', ee: 'e', echo: 'e', eff: 'f', foxtrot: 'f',
  gee: 'g', golf: 'g', aitch: 'h', hotel: 'h',
  one: '1', two: '2', too: '2', three: '3', four: '4', for: '4',
  five: '5', six: '6', seven: '7', eight: '8', ate: '8',
  king: 'k', queen: 'q', rook: 'r', bishop: 'b', knight: 'n', night: 'n',
  takes: 'x', take: 'x', captures: 'x', capture: 'x', ex: 'x',
};

function notation(text: string): string {
  const words = text.toLowerCase().replace(/[-.,!?+#=]/g, ' ').trim()
    .replace(/^(?:i (?:play|move)|play|move)\s+/, '')
    .replace(/\s+(?:checkmate|check)$/, '');
  if (/^(?:castles?|castle (?:short|king ?side)|castles (?:short|king ?side)|o o|0 0)$/.test(words)) return 'oo';
  if (/^(?:castles? (?:long|queen ?side)|o o o|0 0 0)$/.test(words)) return 'ooo';
  return words.split(/\s+/).filter(w => !['to', 'on', 'promote', 'promotes', 'promotion', 'pawn', 'from'].includes(w))
    .map(w => phonetics[w] ?? w).join('');
}

export function spokenSquare(text: string): Square | null {
  const square = text.trim().split(/\s+/).map(word => phonetics[word] ?? word).join('');
  return /^[a-h][1-8]$/.test(square) ? square as Square : null;
}

export function matchVoiceMove(board: Chess, transcript: string): Move[] {
  const token = notation(transcript);
  return board.moves({ verbose: true }).filter(move => {
    const san = move.san.replace(/[+#=\-]/g, '').toLowerCase();
    const piece = move.piece === 'p' ? (move.captured ? move.from[0] : '') : move.piece;
    const promotion = move.promotion ?? '';
    const unqualified = piece + (move.captured ? 'x' : '') + move.to + promotion;
    const coordinates = move.from + move.to + promotion;
    return [san, unqualified, coordinates, move.from + 'x' + move.to + promotion].includes(token);
  });
}
