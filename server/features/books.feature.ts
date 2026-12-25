import { Router } from 'express';
import type { Feature } from './loader';
import { bookFacts, bookPlaces, isPage, moveBook, SLUG, type Change } from '../model/books';

const router = Router();
router.get('/', (_req, res) => { res.json({ places: bookPlaces() }); });
router.get('/facts', async (_req, res, next) => { try { res.json(await bookFacts()); } catch (e) { next(e); } });
router.post('/:slug', (req, res) => {
  const b = (req.body ?? {}) as Record<string, unknown>, c: Change = {};
  if (!SLUG.test(req.params.slug)) { res.status(400).json({ error: 'no such book' }); return; }
  for (const k of ['page', 'chapter'] as const) if (b[k] !== undefined) { if (!isPage(b[k])) { res.status(400).json({ error: `${k} is not a page` }); return; } c[k] = b[k]; }
  if (c.page === undefined && (c.chapter === undefined || typeof b.read !== 'boolean')) { res.status(400).json({ error: 'a page, or a chapter with read' }); return; }
  if (typeof b.read === 'boolean') c.read = b.read;
  if (b.seen === true) c.seen = true;
  if (typeof b.at === 'number' && Number.isFinite(b.at) && b.at >= 0) c.at = b.at;
  res.json(moveBook(req.params.slug, c));
});

export default { name: 'books', mount(app) { app.use('/api/books', router); } } satisfies Feature;
