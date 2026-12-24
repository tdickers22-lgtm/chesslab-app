import { Router } from 'express';
import { Chess } from 'chess.js';
import { sharedPool } from '../engine/pool';
import { scoreCp } from '../engine/uci';
import { db } from '../db/index';
import { countDue, remainingDose } from '../model/index';
import { puzzleIndex } from '../model/puzzleIndex';
import { myOpenings } from '../model/myOpenings';
import { setLevel } from '../model/selection';
import { readPrefs } from '../prefs';
import { parseSet, setQuery } from '../../shared/puzzleSet';

const router = Router();

router.get('/status', (_req, res) => res.json({ module: 'puzzles', ready: true }));

interface AnalysisLine {
  pv: string[];
  san: string[];
  line: string;
  depth: number;
  whiteCp: number;
  mate: number | null;
  evalText: string;
}

function pvToSan(fen: string, pv: string[]): { san: string[]; line: string } {
  const c = new Chess(fen);
  const san: string[] = [];
  const numbered: string[] = [];
  let moveNo = parseInt(fen.split(' ')[5] || '1', 10) || 1;
  let whiteToMove = fen.split(' ')[1] === 'w';
  for (let i = 0; i < pv.length; i++) {
    const uci = pv[i];
    let mv;
    try {
      mv = c.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined });
    } catch { break; }
    san.push(mv.san);
    if (whiteToMove) numbered.push(`${moveNo}.${mv.san}`);
    else { numbered.push(i === 0 ? `${moveNo}...${mv.san}` : mv.san); moveNo++; }
    whiteToMove = !whiteToMove;
  }
  return { san, line: numbered.join(' ') };
}

function evalText(whiteCp: number, mate: number | null, sideToMove: 'w' | 'b'): string {
  if (mate !== null) {
    const m = sideToMove === 'w' ? mate : -mate;
    return m > 0 ? `#${m}` : `#-${Math.abs(m)}`;
  }
  const p = whiteCp / 100;
  return `${p >= 0 ? '+' : ''}${p.toFixed(2)}`;
}

router.post('/analyze', async (req, res) => {
  const fen = String(req.body?.fen ?? '').trim();
  let chess: Chess;
  try { chess = new Chess(fen); } catch (e) {
    res.status(400).json({ error: `invalid fen: ${(e as Error).message}` });
    return;
  }

  if (chess.isGameOver()) {
    const gameOver = chess.isCheckmate() ? 'checkmate' : chess.isStalemate() ? 'stalemate' : 'draw';
    res.json({ fen, sideToMove: chess.turn(), gameOver, lines: [] });
    return;
  }

  try {
    const evals = await sharedPool().with(async (e) => {
      await e.ready;
      return e.evaluate(fen, { depth: 18, multipv: 3 });
    });
    const stm = chess.turn() as 'w' | 'b';
    const lines: AnalysisLine[] = evals
      .filter((ev) => ev.pv.length > 0 && ev.pv[0] !== '(none)')
      .map((ev) => {
        const { san, line } = pvToSan(fen, ev.pv);
        const whiteCp = scoreCp(ev, stm);
        return { pv: ev.pv, san, line, depth: ev.depth, whiteCp, mate: ev.mate, evalText: evalText(whiteCp, ev.mate, stm) };
      });
    res.json({ fen, sideToMove: stm, lines });
  } catch (e) {
    res.status(500).json({ error: (e as Error).message });
  }
});

router.get('/session-stats', (_req, res) => {
  const rows = db.prepare(
    `SELECT success, ts FROM attempts WHERE track = 'standard' ORDER BY ts DESC LIMIT 200`,
  ).all() as { success: 0 | 1; ts: number }[];
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  const today = rows.filter((r) => r.ts >= midnight.getTime());
  let streak = 0;
  for (const r of rows) { if (r.success) streak++; else break; }
  res.json({
    today: { solved: today.filter((r) => r.success).length, failed: today.filter((r) => !r.success).length },
    streak,
    last: rows.slice(0, 10).reverse().map((r) => !!r.success),
    total: rows.length,
    srsDue: countDue(),
    srsDose: remainingDose(),
  });
});

const setOf = (url: string) => { const s = parseSet(new URLSearchParams(url.split('?')[1] ?? '')); s.pool ??= readPrefs().prefs['puzzles.pool'] as 'new' | 'failed' | 'all'; return s; };

router.get('/count', (req, res) => {
  const s = setOf(req.originalUrl), ix = puzzleIndex(), range = setLevel(s, readPrefs().prefs['puzzles.offset']);
  res.json({ n: ix ? ix.count(s, range.min, range.max) : null, range });
});

router.get('/openings', (req, res) => {
  const words = String(req.query.q ?? '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  const names = puzzleIndex()?.openingNames() ?? [];
  const mine = myOpenings(names);
  const list = names.map((x) => ({ ...x, mine: mine.get(x.tag) ?? 0 })).filter((x) => { const t = x.tag.toLowerCase(); return words.every((w) => t.includes(w)); });
  list.sort((a, b) => b.mine - a.mine || b.n - a.n);
  res.json({ ready: names.length > 0, openings: list.slice(0, 40) });
});

type SetRow = { id: number; name: string; spec: string; used_ts: number | null };
const savedSets = () => db.prepare('SELECT id, name, spec, used_ts FROM puzzle_sets ORDER BY COALESCE(used_ts, created_ts) DESC').all() as SetRow[];
router.get('/sets', (_req, res) => res.json({ sets: savedSets() }));

router.post('/sets', (req, res) => {
  const name = String(req.body?.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
  const spec = setQuery(parseSet(new URLSearchParams(String(req.body?.spec ?? ''))));
  if (!name) { res.status(400).json({ error: 'Give the set a name.' }); return; }
  if (!spec) { res.status(400).json({ error: 'Choose something first: this is the normal mix.' }); return; }
  db.prepare('INSERT INTO puzzle_sets (name, spec, created_ts) VALUES (?, ?, ?) ON CONFLICT(name) DO UPDATE SET spec = excluded.spec').run(name, spec, Date.now());
  res.json({ set: savedSets().find((x) => x.name === name), sets: savedSets() });
});
router.post('/sets/:id/used', (req, res) => {
  db.prepare('UPDATE puzzle_sets SET used_ts = ? WHERE id = ?').run(Date.now(), Number(req.params.id));
  res.json({ ok: true });
});
router.delete('/sets/:id', (req, res) => {
  db.prepare('DELETE FROM puzzle_sets WHERE id = ?').run(Number(req.params.id));
  res.json({ sets: savedSets() });
});

export default router;
