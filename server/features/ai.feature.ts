import express from 'express';
import type { Feature } from './loader';
import { aiAccount, aiAccountView, checkBase, listModels, saveAiAccount } from '../review/account';
import { aiProvider } from '../../shared/aiProviders';
import { clearWall } from '../review/walls';
import { getConfig, updateConfig } from '../config';
import { db } from '../db/index';

const router = express.Router();
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

router.get('/', (_req, res) => { res.json(aiAccountView()); });

router.post('/', async (req, res) => {
  const p = aiProvider(text(req.body?.provider, 40)), key = text(req.body?.key, 500);
  if (!p) { res.status(400).json({ error: 'Pick a service.' }); return; }
  if (!key && !p.keyless) { res.status(400).json({ error: `Paste your ${p.label} key.` }); return; }
  if (/\s/.test(key)) { res.status(400).json({ error: 'A key has no spaces. Copy it again.' }); return; }
  try {
    const base = p.base || checkBase(text(req.body?.base, 300));
    const models = await listModels({ provider: p.id, base, key });
    if (!models.length) { res.status(400).json({ error: p.id === 'local' ? 'Ollama has no model yet. Get one with: ollama pull qwen3' : `${p.label} offers no model for this key.` }); return; }
    saveAiAccount({ provider: p.id, base, key, model: models[0], models: models.slice(0, 200) });
    clearWall(db, 'key');
    updateConfig({ review: { backend: 'key' } });
    res.json(aiAccountView());
  } catch (err) { res.status(400).json({ error: (err as Error).message }); }
});

router.patch('/', (req, res) => {
  const a = aiAccount(), model = text(req.body?.model, 200);
  if (!a || !a.models.includes(model)) { res.status(400).json({ error: 'That model is not in the list.' }); return; }
  saveAiAccount({ ...a, model });
  clearWall(db, 'key');
  res.json(aiAccountView());
});

router.delete('/', (_req, res) => {
  saveAiAccount(null);
  clearWall(db, 'key');
  if (getConfig().review.backend === 'key') updateConfig({ review: { backend: 'auto' } });
  res.json(aiAccountView());
});

export default { name: 'ai', mount(app) { app.use('/api/ai', router); } } satisfies Feature;
