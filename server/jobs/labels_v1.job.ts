import type Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import { MODEL } from '../../shared/parity/model';
import { severityOf } from '../../shared/parity/expected';
import { storedAccuracy } from '../analysis/report';
import { movesOf } from '../analysis/labelGame';
import type { Job } from './derived';

export const ACCURACY_TOLERANCE = 0.05;

const severityFor = (r: { label: string; loss: number }) => (r.label === 'book' ? null : severityOf(r.loss)) ?? 'none';

export const labelsJob: Job = {
  id: `labels_${MODEL.version}`,
  version: 1,

  stale(db, c) {
    if (c.table !== 'mistakes') return false;
    const r = db.prepare(`SELECT l.label, l.loss FROM mistakes m JOIN move_labels l ON l.game_id = m.game_id AND l.ply = m.ply
      WHERE m.id = ? AND l.model = ?`).get(c.id, MODEL.version) as { label: string; loss: number } | undefined;
    return !r || severityFor(r) !== c.after;
  },
  async *changes(db: Database.Database) {
    const rows = db.prepare(`SELECT m.id, m.severity, l.label, l.loss FROM mistakes m
      JOIN move_labels l ON l.game_id = m.game_id AND l.ply = m.ply WHERE l.model = ? ORDER BY m.id`)
      .all(MODEL.version) as Array<{ id: number; severity: string | null; label: string; loss: number }>;
    for (const r of rows) {
      const after = severityFor(r);
      if (after !== r.severity) yield { table: 'mistakes', id: r.id, column: 'severity', before: r.severity, after };
    }
    const games = db.prepare('SELECT id, color, accuracy, user_rating FROM games WHERE analyzed = 1 ORDER BY id')
      .all() as Array<{ id: string; color: 'white' | 'black'; accuracy: number | null; user_rating: number | null }>;
    const pgn = db.prepare('SELECT pgn FROM games WHERE id = ?').pluck();
    const evals = db.prepare('SELECT ply, cp, best_move AS bestMove FROM evals WHERE game_id = ? AND cp IS NOT NULL ORDER BY ply');
    for (const g of games) {
      const c = new Chess();
      try { c.loadPgn(pgn.get(g.id) as string); } catch { continue; }
      const { fens, ucis } = movesOf(c.history({ verbose: true }));
      const after = storedAccuracy(evals.all(g.id) as Array<{ ply: number; cp: number; bestMove: string }>, ucis, g.color, g.user_rating, fens[0]?.split(' ')[1] === 'b' ? 'black' : 'white');
      if (after === null || (g.accuracy !== null && Math.abs(after - g.accuracy) <= ACCURACY_TOLERANCE)) continue;
      yield { table: 'games', id: g.id, column: 'accuracy', before: g.accuracy, after };
    }
  },
};

export const missingRows = (db: Database.Database): number => db.prepare(`SELECT COUNT(*) FROM move_labels l JOIN games g ON g.id = l.game_id
  WHERE l.loss >= ? AND l.label <> 'book' AND (l.ply % 2 = 1) = (g.color = 'white')
    AND NOT EXISTS (SELECT 1 FROM mistakes m WHERE m.game_id = l.game_id AND m.ply = l.ply)`).pluck().get(MODEL.lines.inaccuracy) as number;

export default labelsJob;
