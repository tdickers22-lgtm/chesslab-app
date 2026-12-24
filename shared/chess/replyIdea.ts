import { Chess } from 'chess.js';
import { classifyTactic, sideToMove } from './detectors';

const IDEAS = { fork: 'a fork', skewer: 'a skewer', doubleCheck: 'double check' } as const;
const THEMES = Object.keys(IDEAS) as Array<keyof typeof IDEAS>;

export function replyIdea(fen: string, line: readonly string[]): string | null {
  if (!line.length) return null;
  try {
    const hit = classifyTactic(fen, line, sideToMove(fen), { maxPlies: 1, themes: THEMES })[0] as keyof typeof IDEAS | undefined;
    return hit ? IDEAS[hit] ?? null : null;
  } catch { return null; }
}

export function replyIdeaSan(fen: string, sans: readonly string[]): string | null {
  const uci: string[] = [];
  try {
    const c = new Chess(fen);
    for (const s of sans) { const m = c.move(s); uci.push(m.from + m.to + (m.promotion ?? '')); }
  } catch {  }
  return replyIdea(fen, uci);
}
