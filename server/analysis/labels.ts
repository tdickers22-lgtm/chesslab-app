import type { Statement } from 'better-sqlite3';
import { db } from '../db/index';
import { MODEL } from '../../shared/parity/model';
import type { LabelledMove, MoveLabel } from '../../shared/parity/labels';
import { labelGame, type EvalRow, type GameMoves, type GameRatings, type PlyClass, type ProbeFacts } from './labelGame';

export * from './labelGame';

let sql: Record<'clear' | 'put' | 'read' | 'probes' | 'clearProbes' | 'putProbe' | 'evals', Statement> | null = null;
const statements = () => (sql ??= {
  clear: db.prepare('DELETE FROM move_labels WHERE game_id = ?'),
  put: db.prepare('INSERT OR REPLACE INTO move_labels (game_id, ply, label, loss, gift, gap, reason, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'),
  read: db.prepare('SELECT ply, label, reason, model FROM move_labels WHERE game_id = ? ORDER BY ply'),
  probes: db.prepare('SELECT ply, facts FROM move_probes WHERE game_id = ?'),
  clearProbes: db.prepare('DELETE FROM move_probes WHERE game_id = ?'),
  putProbe: db.prepare('INSERT OR REPLACE INTO move_probes (game_id, ply, facts) VALUES (?, ?, ?)'),
  evals: db.prepare('SELECT ply, cp, eval2, best_move AS bestMove FROM evals WHERE game_id = ? AND cp IS NOT NULL ORDER BY ply'),
});

const round = (x: number | null) => (x === null ? null : Math.round(x * 10_000) / 10_000);

export function storeLabels(gameId: string, labels: readonly LabelledMove[]): void {
  const s = statements();
  s.clear.run(gameId);
  for (const l of labels) s.put.run(gameId, l.ply, l.label, l.loss, round(l.gift), round(l.gap), l.reason, MODEL.version);
}
export function storeProbes(gameId: string, probes: ReadonlyMap<number, ProbeFacts>): void {
  const s = statements();
  s.clearProbes.run(gameId);
  for (const [ply, facts] of probes) s.putProbe.run(gameId, ply, JSON.stringify(facts));
}
export function readProbes(gameId: string): Map<number, ProbeFacts> {
  return new Map((statements().probes.all(gameId) as Array<{ ply: number; facts: string }>).flatMap((r) => {
    try { return [[r.ply, JSON.parse(r.facts) as ProbeFacts] as const]; } catch { return []; }
  }));
}
export const readEvals = (gameId: string): EvalRow[] => statements().evals.all(gameId) as EvalRow[];

export function gameLabels(gameId: string, game: GameMoves, ratings: GameRatings): PlyClass[] {
  const made = labelGame(game, readEvals(gameId), ratings, readProbes(gameId));
  const kept = statements().read.all(gameId) as Array<{ ply: number; label: MoveLabel; reason: string | null; model: string }>;
  if (kept.length !== made.moves.length || kept.some((k) => k.model !== MODEL.version)) {
    db.transaction(() => storeLabels(gameId, made.labels))();
    return made.moves;
  }
  const by = new Map(kept.map((k) => [k.ply, k]));
  return made.moves.map((m) => {
    const { reason: _reason, ...rest } = m, k = by.get(m.ply)!;
    return { ...rest, cls: k.label, ...(k.reason && { reason: k.reason.replace('points of win chance', 'points of expected score') }) };
  });
}
