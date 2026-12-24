import { Router } from 'express';
import { configView, updateConfig } from '../config';

const router = Router();

router.get('/', (_req, res) => {
  res.json(configView());
});

router.put('/', (req, res) => {
  const result = updateConfig(req.body);
  if (!result.ok) {
    res.status(400).json({ error: 'The settings were not saved.', problems: result.problems });
    return;
  }
  res.json(configView());
});

export default router;
