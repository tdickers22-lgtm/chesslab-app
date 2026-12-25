import { Router } from 'express';
import type { Feature } from './loader';
import { db } from '../db/index';
import { doseStatus } from '../model/srs';
import { convertTargets, missedChanceCount } from '../model/session/context';
import { modeNumbers } from '../model/modes';
import { countOpeningsDue } from '../repertoire/deck';
import { ownDeck, ownEndings } from '../endgames/decks';
import type { TrainNumbers } from '../../shared/types';

export function trainNumbers(now = Date.now()): TrainNumbers {
  const one = (sql: string, ...p: unknown[]) => (db.prepare(sql).get(...p) as { n: number | null }).n;
  const mine = ownEndings();
  return {
    mistakesDue: doseStatus().remainingToday,
    rushBest: one("SELECT MAX(score) n FROM rush_runs WHERE mode = '3min' AND finalized = 1"),
    chances: missedChanceCount(now),
    openingsDue: countOpeningsDue(now),
    decks: { wins: ownDeck('wins', mine).length, draws: ownDeck('draws', mine).length, convert: convertTargets(now).length },
    modes: modeNumbers(),
    sets: db.prepare('SELECT id, name, spec FROM puzzle_sets ORDER BY COALESCE(used_ts, created_ts) DESC LIMIT 12').all() as TrainNumbers['sets'],
  };
}

const router = Router();
router.get('/', (_req, res) => { res.json(trainNumbers()); });

export default { name: 'train', mount(app) { app.use('/api/train', router); } } satisfies Feature;
