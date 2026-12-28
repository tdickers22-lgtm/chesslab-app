import express from 'express';
import type { Feature } from './loader';
import { NAME_RE, playerName, playerNames, savePlayer } from '../player';
import { chesscomApiBase, resetPlayerCheck } from '../sync/index';
import { historyStatus, onHistoryMonth, runHistory, startHistory, starterLeft, stopHistory } from '../sync/history';
import { lightSync } from '../sync/light';
import { CLIENT_NAME } from '../net/client';
import { db } from '../db/index';
import { SITE } from '../../shared/where';

const router = express.Router();

const NO_ANSWER = SITE ? 'chess.com does not answer this browser right now. Check your internet connection. If chess.com itself opens, wait a minute and try again, or use another browser.' : 'chess.com does not answer right now. Check the internet connection and try again.';

const analysed = () => Number(db.prepare('SELECT COUNT(*) FROM games WHERE analyzed = 1 -- all kinds: how far the import is').pluck().get());
const view = () => ({ app: process.env.CHESSLAB_EDITION === 'app', name: playerName(), names: playerNames(), import: historyStatus(), analysed: analysed(), starter: starterLeft() });

async function look(name: string): Promise<{ name: string; ratings: { rapid: number | null; blitz: number | null; bullet: number | null } } | null> {
  const ask = async (path: string) => {
    const get = () => fetch(`${chesscomApiBase()}/pub/player/${encodeURIComponent(name.toLowerCase())}${path}`, {
      headers: { 'User-Agent': CLIENT_NAME, Accept: 'application/json' }, signal: AbortSignal.timeout(12_000),
    });
    const res = await get().catch(() => get());
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`chess.com answered ${res.status}`);
    return res.json() as Promise<any>;
  };
  const profile = await ask('');
  if (!profile) return null;
  let stats: any = null;
  try { stats = await ask('/stats'); } catch {  }
  const of = (k: string): number | null => stats?.[k]?.last?.rating ?? null;

  const spelled = String(profile.url ?? '').split('/').pop() || name;
  return { name: spelled.toLowerCase() === name.toLowerCase() ? spelled : name, ratings: { rapid: of('chess_rapid'), blitz: of('chess_blitz'), bullet: of('chess_bullet') } };
}

router.get('/', (_req, res) => { res.json(view()); });

router.get('/look', async (req, res) => {
  const name = String(req.query.name ?? '').trim();
  if (!NAME_RE.test(name)) { res.status(400).json({ error: 'A chess.com name has 3 to 25 letters, numbers, _ or -.' }); return; }
  try {
    const found = await look(name);
    if (!found) { res.status(404).json({ error: `chess.com has no player called ${name}. Check the spelling.` }); return; }
    res.json(found);
  } catch (err) {
    console.warn('[player] chess.com:', (err as Error).message);
    res.status(502).json({ error: NO_ANSWER });
  }
});

router.post('/', async (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!NAME_RE.test(name)) { res.status(400).json({ error: 'A chess.com name has 3 to 25 letters, numbers, _ or -.' }); return; }
  const first = !playerName();
  try {
    const found = await look(name);
    if (!found) { res.status(404).json({ error: `chess.com has no player called ${name}. Check the spelling.` }); return; }
    savePlayer(found.name);
    resetPlayerCheck();
    if (first) await startHistory();
    void lightSync.fetchNow('manual');
    res.json(view());
  } catch (err) {
    console.warn('[player]', err);
    res.status(502).json({ error: NO_ANSWER });
  }
});

export default {
  name: 'player',
  mount(app) { app.use('/api/player', router); },
  boot() {
    onHistoryMonth(() => lightSync.newGamesIn());
    void runHistory();
  },
  stop() { stopHistory(); },
} satisfies Feature;
