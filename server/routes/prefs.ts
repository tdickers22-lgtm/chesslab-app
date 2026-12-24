import { Router } from 'express';
import { readPrefs, updatePrefs, type PrefsView } from '../prefs';
import { getMeta, setMeta } from '../db/index';
import { refreshDeck } from '../model/deck';

const router = Router();

export function tellDrills(view: PrefsView = readPrefs()): boolean {
  const want = view.prefs['puzzles.friendGames'] ? '1' : '0';
  if ((getMeta('drill_friend_games') ?? '0') === want) return false;
  setMeta('drill_friend_games', want);
  return true;
}

router.get('/', (_req, res) => { res.json(readPrefs()); });

router.put('/', (req, res) => {
  const r = updatePrefs(req.body);
  if (!r.ok) { res.status(400).json({ error: 'The setting was not saved.', problems: r.problems }); return; }
  const friends = tellDrills(r.view);
  res.json(r.view);

  if (friends) setImmediate(() => { try { refreshDeck(); } catch (e) { console.error('[deck]', (e as Error).message); } });
});

export default router;
