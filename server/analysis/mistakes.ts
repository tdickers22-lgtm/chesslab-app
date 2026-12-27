import { endgameTheme } from './phase';
import { classifyLine } from './motifs';

interface Line { pv: string[]; mate: number | null }

export function motifsOf(fen: string, best: Line | null, reply: (Line & { fen: string }) | null): string[] {
  const tags = new Set<string>();
  if (best) for (const m of classifyLine(fen, best.pv, 8, { mate: best.mate })) tags.add(m);
  if (reply) for (const m of classifyLine(reply.fen, reply.pv, 8, { mate: reply.mate })) tags.add(`allowed:${m}`);
  const eg = endgameTheme(fen);
  if (eg) tags.add(eg);
  return [...tags];
}
