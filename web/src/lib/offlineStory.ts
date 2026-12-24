export type StoryRow = readonly [what: string, why: string];

export const WORKS: readonly StoryRow[] = [
  ['Puzzles, Rush, My mistakes, Chances missed, Board vision', 'the puzzles and your own positions are on this computer'],
  ['Spar, Analysis board, Calculation, Two moves', 'Stockfish runs on this computer'],
  ['Game review: key moments, moves and the Stockfish card', 'the analysis is stored and Stockfish runs here'],
  ['Learn, Openings, Master games, Progress', 'all of it is stored on this computer'],
  ['Endgames with up to 5 pieces', 'the endgame tables are on this computer'],
  ['Import by pasted PGN', 'read and analysed on this computer'],
  ['Backups and export', 'files on this computer'],
];

export const NEEDS: readonly StoryRow[] = [
  ['Coach answers (Claude)', 'offline the Stockfish card still shows, and a local model answers only if Ollama is on in Settings'],
  ['New chess.com games', 'sync pauses and retries on its own. Nothing is lost, they arrive late'],
  ['Lichess import', 'paste the PGN instead, that path is fully local'],
  ['Endgames with 6 or 7 pieces', 'looked up online. With 3 to 5 pieces the answer is on this computer'],
];

const COUNT = ['none', 'this one', 'these two', 'these three', 'these four', 'these five', 'these six'];

export function needsHeading(n: number = NEEDS.length): string {
  return `Needs internet: ${COUNT[n] ?? `these ${n}`}, and only ${n === 1 ? 'this' : 'these'}`;
}
