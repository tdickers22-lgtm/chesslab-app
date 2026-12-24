import { Router } from 'express';
import type { Feature } from './loader';
import { gameByLink, searchIndex } from '../search';

const router = Router();
router.get('/index', (_req, res) => { res.json({ entries: searchIndex() }); });
router.get('/game', (req, res) => { res.json({ id: gameByLink(String(req.query.link ?? '')) }); });

export default { name: 'search', mount(app) { app.use('/api/search', router); } } satisfies Feature;
