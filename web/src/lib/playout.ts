import { ENGINE_NAME } from '../../../shared/where';
import type { PlayoutTarget } from '../../../shared/types';

export interface PlayoutSpec { goal: 'win' | 'draw'; prompt?: string | null; target?: PlayoutTarget | null }
export type PlayoutServerStatus = 'continue' | 'won' | 'drawn' | 'failed';
export interface PlayoutState { finished: boolean; reached: boolean; message: string }

export const engineJudged = (spec: PlayoutSpec): boolean => spec.goal === 'win' && !!spec.target?.engine;

export function playoutPrompt(spec: PlayoutSpec): string {
  const own = spec.prompt?.trim();
  if (own) return own;
  if (engineJudged(spec)) return `Convert the win. ${ENGINE_NAME} defends.`;
  return spec.goal === 'win' ? 'Convert the win. The opponent plays a tablebase defence.' : 'Hold the draw. The opponent plays a tablebase defence.';
}

export function playoutDefender(spec: PlayoutSpec): string | null {
  const line = engineJudged(spec) ? `${ENGINE_NAME} defends.` : 'The opponent plays a tablebase defence.';
  return playoutPrompt(spec).includes(line) ? null : line;
}

export function playoutBody(fen: string, move: string, spec: PlayoutSpec): Record<string, unknown> {
  if (!engineJudged(spec)) return { fen, move };
  const { depth, minCp } = spec.target!.engine!;
  return { fen, move, judge: 'engine', depth, minCp };
}

export function playoutState(status: PlayoutServerStatus, moves: number, spec: PlayoutSpec, reason?: string): PlayoutState {
  const hold = spec.target?.holdPlies && spec.target.holdPlies > 0 ? spec.target.holdPlies : null;
  if (status === 'won') return { finished: true, reached: spec.goal === 'win', message: spec.goal === 'win' ? 'Converted. Well played.' : 'The game was won.' };
  if (status === 'drawn') return spec.goal === 'draw' ? { finished: true, reached: true, message: 'Draw held.' } : { finished: true, reached: false, message: 'The game ended in a draw. Take your move back and try another.' };
  if (status === 'failed') {
    const why = reason?.trim() || (engineJudged(spec) ? 'That gives your advantage away.' : 'The tablebase result changed.');
    return { finished: true, reached: false, message: `${why} Take your move back and try another.` };
  }
  const plies = moves * 2;
  if (hold && plies >= hold) {
    if (spec.goal === 'draw') return { finished: true, reached: true, message: `Draw held for ${moves} moves.` };
    if (engineJudged(spec)) return { finished: true, reached: true, message: `You kept the advantage for ${moves} moves against Stockfish. Well played.` };
  }
  const left = hold ? Math.ceil((hold - plies) / 2) : 0;
  if (!moves) return { finished: false, reached: false, message: left > 0 ? `Your move. ${left} good moves to go.` : 'Your move.' };
  return { finished: false, reached: false, message: `Your move. ${moves} ${moves === 1 ? 'move' : 'moves'} played${left > 0 ? `, ${left} to go` : ''}.` };
}
