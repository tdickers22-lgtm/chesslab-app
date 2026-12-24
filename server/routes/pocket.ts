import { Router } from 'express';
import { issuePack, syncPocket, pocketStatus, serialized, confirmPack } from '../model/pocket';
import { warmDrillLines } from '../model/drilline';

const router = Router();

const WARM_AFTER_PACK = 30;

router.get('/pack', async (req, res) => {
  try {
    const { pack, pendingDrill } = await serialized(() => issuePack({ n: req.query.n, device: req.query.device, have: req.query.have }));
    res.json(pack);
    void warmDrillLines(pendingDrill.slice(0, WARM_AFTER_PACK));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.post('/sync', async (req, res) => {
  try {
    res.json(await serialized(() => syncPocket(req.body)));
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.get('/status', async (req, res) => {
  try {

    if (req.query.have) await serialized(() => confirmPack(req.query.device, req.query.have));
    res.json(pocketStatus());
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

export default router;
