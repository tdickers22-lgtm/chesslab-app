import { Router } from 'express';
import type { Feature } from './loader';
import { db } from '../db/index';
import { doseStatus } from '../model/srs';
import { convertTargets, missedChanceCount } from '../model/session/context';
import { modeNumbers } from '../model/modes';
import { myEndgames } from '../routes/tablebase';
import type { TrainNumbers } from '../../shared/types';

export function trainNumbers(now = Date.now()): TrainNumbers {
  const one = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number | null }).n;
  const mine = myEndgames();
  return {
    mistakesDue: doseStatus().remainingToday,
    rushBest: one("SELECT MAX(score) n FROM rush_runs WHERE mode = '3min' AND finalized = 1"),
    chances: missedChanceCount(now),
    openingsDue: one("SELECT COUNT(*) n FROM srs_cards WHERE kind = 'opening' AND retired = 0 AND due <= ?", now) ?? 0,
    decks: { wins: mine.filter((m) => m.goal === 'win').length, draws: mine.filter((m) => m.goal === 'draw').length, convert: convertTargets(now).length },
    modes: modeNumbers(),
    sets: db.prepare('SELECT id, name, spec FROM puzzle_sets ORDER BY COALESCE(used_ts, created_ts) DESC LIMIT 12').all() as TrainNumbers['sets'],
  };
}

const router = Router();
router.get('/', (_req, res) => { res.json(trainNumbers()); });

export default { name: 'train', mount(app) { app.use('/api/train', router); } } satisfies Feature;
