import { Router } from 'express';
import type { MasterOrder, MasterQuery } from '../../shared/masters';
import { getGame, gameTags, replay } from '../masters/index';
import { masterCollections, masterNext, masterStatus, searchMasters } from '../masters/client';
import { indexBuilding } from '../features/masters.feature';

const router = Router();
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 400) : undefined);
const int = (v: unknown): number | undefined => { const n = parseInt(String(v ?? ''), 10); return Number.isFinite(n) ? n : undefined; };
const one = <T extends string>(v: unknown, of: readonly T[]): T | undefined => of.find((x) => x === v);
const down = (res: import('express').Response, e: unknown) => { console.error('[masters]', (e as Error).message); res.status(503).json({ error: 'The master games could not be searched. Try again.' }); };

router.get('/status', (_req, res) => { masterStatus().then((s) => res.json({ ...s, building: indexBuilding() || undefined })).catch((e) => down(res, e)); });
router.get('/collections', (_req, res) => { masterCollections().then((c) => res.json(c)).catch((e) => down(res, e)); });

export function queryOf(q: Record<string, unknown>): MasterQuery {
  return {
    q: str(q.q), tag: str(q.tag), side: one(q.side, ['white', 'black']), result: one(q.result, ['1-0', '0-1', '1/2-1/2']),
    minElo: int(q.minElo), maxMoves: int(q.maxMoves), order: one<MasterOrder>(q.order, ['elo', 'newest', 'oldest', 'longest', 'shortest']), limit: int(q.limit), offset: int(q.offset),
  };
}
router.get('/search', (req, res) => { searchMasters(queryOf(req.query)).then((r) => res.json(r)).catch((e) => down(res, e)); });

router.get('/next', (req, res) => { masterNext(str(req.query.moves)?.split(/[\s,]+/) ?? []).then((r) => res.json(r)).catch((e) => down(res, e)); });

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
