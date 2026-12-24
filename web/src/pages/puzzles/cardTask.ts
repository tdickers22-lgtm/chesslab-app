import type { Task } from '../../trainer/trainer';
import { played } from '../../trainer/say';

export interface Card {
  id: number; kind: string; ref: string; fen: string; data: any; reps: number; lapses: number;

  label?: string | null;

  sister?: boolean;
}
export interface CardTask { task: Task; prompt: string; about: string; themes: string[]; rating?: number; game?: string }

const MAX_MOVES = 3;

function line(fen: string, raw: unknown): string[] {
  const out: string[] = [];
  let at = fen;
  for (const u of Array.isArray(raw) ? raw.slice(0, 2 * MAX_MOVES - 1) : []) {
    const m = typeof u === 'string' ? played(at, u) : null;
    if (!m) break;
    out.push(u); at = m.fen;
  }
  if (out.length % 2 === 0) out.pop();
  return out;
}

export const atMove = (gameId: string, ply: unknown): string => `/games/board?game=${gameId}&ply=${Math.max(0, (Number(ply) || 1) - 1)}`;
const WHAT: Record<string, string> = { blunder: 'A blunder', miss: 'A chance you missed', mistake: 'A mistake' };
const moveNo = (ply: unknown) => (Number(ply) > 0 ? `, move ${Math.ceil(Number(ply) / 2)}` : '');

export function cardTask(c: Card, visit: string | number = ''): CardTask {
  const d = c.data ?? {}, themes: string[] = Array.isArray(d.themes) ? d.themes : [];
  const key = `${c.id}:${visit}`, sister = c.sister ? 'You solved the first one twice, so here is another with the same idea. ' : '';
  if (c.kind === 'puzzle' && Array.isArray(d.moves) && d.moves.length >= 2 && played(c.fen, d.moves[0])) {
    const puzzleId = typeof d.puzzleId === 'string' ? d.puzzleId : c.ref.slice(c.ref.indexOf(':') + 1);
    return {
      task: { key, puzzleId, fen: c.fen, setup: d.moves[0], line: d.moves.slice(1), lineIsAll: true }, themes,
      rating: typeof d.rating === 'number' ? d.rating : undefined, prompt: 'Find the best move.',
      about: c.sister ? `${sister}A Lichess puzzle.` : `A puzzle you failed${d.track === 'blind' ? ', in Blindfold' : d.track === 'rush' ? ', in Rush' : ''}.`,
    };
  }

  const raw = [d.drillLine, d.bestLine, d.solution].find((x) => Array.isArray(x) && x.length);
  const about = c.kind === 'mistake' ? `${sister}${WHAT[c.label ?? ''] ?? 'A mistake'} in one of your games${moveNo(d.ply)}.`
    : c.kind === 'endgame' ? `An ending you let slip${typeof d.label === 'string' && d.label ? `, ${d.label}` : ''}.`
    : c.kind === 'lesson' ? 'An exercise from one of your courses.' : '';
  const b = d.before && typeof d.before.fen === 'string' && played(d.before.fen, String(d.before.move)) ? d.before : null;
  return {

    task: { key, ...(b ? { fen: b.fen, setup: b.move } : { fen: c.fen }), line: line(c.fen, raw) }, themes, about,
    prompt: c.kind !== 'endgame' ? 'Find the best move.' : d.goal === 'win' ? 'Find a move that keeps the win.' : d.goal === 'draw' ? 'Find a move that holds the draw.' : 'Find the best move.',
    game: c.kind === 'mistake' && typeof d.gameId === 'string' ? atMove(d.gameId, d.ply) : undefined,
  };
}
