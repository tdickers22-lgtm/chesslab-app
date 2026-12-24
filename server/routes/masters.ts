import { Router } from 'express';
import { searchGames, getGame, gameTags, replay, masters, type GameQuery } from '../masters/index';

const router = Router();

router.get('/status', (_req, res) => {
  const db = masters();
  if (!db) { res.json({ available: false, games: 0 }); return; }
  const n = (db.prepare('SELECT COUNT(*) c FROM games').get() as { c: number }).c;
  const tags = (db.prepare('SELECT COUNT(DISTINCT tag) c FROM tags').get() as { c: number }).c;
  const span = db.prepare('SELECT MIN(year) lo, MAX(year) hi FROM games WHERE year IS NOT NULL').get() as { lo: number; hi: number };
  res.json({ available: true, games: n, collections: tags, from: span.lo, to: span.hi });
});

router.get('/collections', (_req, res) => {
  const db = masters();
  if (!db) { res.json([]); return; }
  const rows = db.prepare('SELECT tag, COUNT(*) n FROM tags GROUP BY tag ORDER BY tag').all() as { tag: string; n: number }[];
  res.json(rows.map((r) => ({
    tag: r.tag, n: r.n,
    kind: r.tag.startsWith('players_') ? 'player' : 'opening',
    label: r.tag.replace(/^(players|openings)_/, '').replace(/([a-z])([A-Z0-9])/g, '$1 $2'),
  })));
});

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const int = (v: unknown): number | undefined => {
  const n = parseInt(String(v ?? ''), 10);
  return Number.isFinite(n) ? n : undefined;
};

router.get('/search', (req, res) => {
  const q = req.query;
  const vs = str(q.vs)?.split(',').map((s) => s.trim()).filter(Boolean);
  const query: GameQuery = {
    player: str(q.player), white: str(q.white), black: str(q.black),
    vs: vs && vs.length === 2 ? [vs[0], vs[1]] : undefined,
    eco: str(q.eco), tag: str(q.tag),
    yearMin: int(q.yearMin), yearMax: int(q.yearMax),
    minElo: int(q.minElo),
    result: str(q.result) as GameQuery['result'],
    plyMin: int(q.plyMin), plyMax: int(q.plyMax),
    startsWith: str(q.startsWith)?.split(/\s+/).filter(Boolean),
    order: str(q.order) as GameQuery['order'],
    limit: Math.min(int(q.limit) ?? 40, 200),
    offset: int(q.offset) ?? 0,
  };
  res.json(searchGames(query).map((g) => ({
    id: g.id, white: g.white, black: g.black, result: g.result,
    event: g.event, site: g.site, date: g.date, year: g.year,
    eco: g.eco, ply: g.ply, whiteElo: g.white_elo, blackElo: g.black_elo,
  })));
});

router.get('/game/:id', (req, res) => {
  const g = getGame(req.params.id);
  if (!g) { res.status(404).json({ error: 'no such game' }); return; }
  const rp = replay(g.san);
  res.json({
    id: g.id, white: g.white, black: g.black, result: g.result,
    event: g.event, site: g.site, date: g.date, year: g.year, round: g.round,
    eco: g.eco, whiteElo: g.white_elo, blackElo: g.black_elo,
    san: rp.san, legal: rp.legal, tags: gameTags(g.id),
  });
});

export default router;
