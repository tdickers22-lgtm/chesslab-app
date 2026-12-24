import { Chess } from 'chess.js';
import { db, setMeta } from '../db/index';
import { labelGame, movesOf, ratingsOf, readEvals, readProbes, storeLabels } from '../analysis/labels';
import { MODEL } from '../../shared/parity/model';
import { yieldTick } from './derived';

const BATCH = 500;

const SLICE_MS = 25;

export interface FillReport { games: number; labelled: number; moves: number }

export async function fillLabels(o: { stop?: () => boolean; batch?: number } = {}): Promise<FillReport> {
  const ids = (db.prepare(`SELECT id FROM games g WHERE analyzed = 1
    AND NOT EXISTS (SELECT 1 FROM move_labels l WHERE l.game_id = g.id AND l.model = ?) ORDER BY end_time DESC`).all(MODEL.version) as Array<{ id: string }>).map((g) => g.id);
  const report: FillReport = { games: ids.length, labelled: 0, moves: 0 };
  if (!ids.length) return report;
  const row = db.prepare('SELECT id, color, pgn, user_rating, opp_rating FROM games WHERE id = ?');

  const done = db.prepare('SELECT 1 FROM move_labels WHERE game_id = ? AND model = ? LIMIT 1');
  const batch = o.batch ?? BATCH;
  for (let i = 0; i < ids.length && !o.stop?.(); i += batch) {
    const made: Array<{ id: string; labels: ReturnType<typeof labelGame>['labels'] }> = [];
    let since = Date.now();
    for (const id of ids.slice(i, i + batch)) {
      if (Date.now() - since > SLICE_MS) { await yieldTick(); since = Date.now(); }
      const g = row.get(id) as { color: string; pgn: string; user_rating: number | null; opp_rating: number | null } | undefined;
      const c = new Chess();
      try { c.loadPgn(g!.pgn); } catch { continue; }
      const { labels } = labelGame(movesOf(c.history({ verbose: true })), readEvals(id), ratingsOf(g!), readProbes(id));
      if (labels.length) made.push({ id, labels });
    }
    db.transaction(() => {
      for (const m of made) {
        if (done.get(m.id, MODEL.version)) continue;
        storeLabels(m.id, m.labels);
        report.moves += m.labels.length;
        report.labelled++;
      }
      setMeta('move_labels', JSON.stringify({ model: MODEL.version, done: Math.min(ids.length, i + batch), of: ids.length, at: Date.now() }));
    })();
    await yieldTick();
  }
  return report;
}
