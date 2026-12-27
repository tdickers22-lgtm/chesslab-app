import { Router } from 'express';
import type { Feature } from './loader';
import { sectionById } from '../../shared/ratings';
import { ratingHistory, sectionRatings } from '../model/ratings';
import { gameRatingHistory, gameRatings } from '../model/gameRatings';

const router = Router();
router.get('/', (_req, res) => { res.json({ ratings: sectionRatings(), games: gameRatings() }); });
router.get('/history', (req, res) => {
  const section = String(req.query.section ?? '');
  if (section === 'rapid' || section === 'blitz') { res.json({ section, points: gameRatingHistory(section) }); return; }
  if (!sectionById(section)) { res.status(404).json({ error: `no rating called ${section}` }); return; }
  res.json({ section, points: ratingHistory(section) });
});

export default { name: 'ratings', mount(app) { app.use('/api/ratings', router); } } satisfies Feature;
