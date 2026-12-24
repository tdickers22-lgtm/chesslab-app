import { Router } from 'express';
import { db, getMeta, setMeta } from '../db/index';
import { SQUARE_DRILLS as DRILLS, visionLevels, type VisionDrill as Drill } from '../../shared/vision';
import { itemNow } from '../model/ratingCore';
import { visionItem, visionLevel } from '../model/itemEstimates';
import { getRating, movedOf, rateItem } from '../model/ratings';
import type { Moved } from '../../shared/ratings';

const router = Router();

interface DrillState {
  level: number;
  best: number;
  plays: number;
  extra: Record<string, number>;
}

const MAX_LEVEL = Object.fromEntries(DRILLS.map((d) => [d, visionLevels(d).length])) as Record<Drill, number>;

const levelNow = (d: Drill): number => visionLevel(d, getRating(`vision.${d}`).rating, (l) => { const x = visionItem(d, l); return itemNow(db, x.name, x.item).rating; });

const STATE_KEY = 'vision_state';

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
}

function freshDrill(): DrillState {
  return { level: 1, best: 0, plays: 0, extra: {} };
}

function loadState(): Record<Drill, DrillState> {
  let saved: Record<string, Partial<DrillState>> = {};
  try { saved = JSON.parse(getMeta(STATE_KEY) || '{}'); } catch { saved = {}; }
  const out = {} as Record<Drill, DrillState>;
  for (const d of DRILLS) {
    const s = saved[d] || {};
    out[d] = {
      level: levelNow(d),
      best: Number.isFinite(Number(s.best)) ? Number(s.best) : 0,
      plays: clampInt(s.plays, 0, 1e9, 0),
      extra: s.extra && typeof s.extra === 'object' ? { ...s.extra } : {},
    };
  }
  return out;
}

function saveState(state: Record<Drill, DrillState>, heard: string[]) {
  setMeta(STATE_KEY, JSON.stringify({ ...state, heard }));
}

const HEARD = 100;
function heardIds(): string[] {
  try { const h = JSON.parse(getMeta(STATE_KEY) || '{}').heard; return Array.isArray(h) ? h.map(String) : []; } catch { return []; }
}

function payload(state: Record<Drill, DrillState>) {
  return { drills: state, maxLevel: MAX_LEVEL };
}

router.get('/state', (_req, res) => {
  res.json(payload(loadState()));
});

router.post('/result', (req, res) => {
  const { drill, success, score, bestKey, clientId, level, ts } = (req.body ?? {}) as {
    drill?: string; success?: boolean; score?: number; bestKey?: string; clientId?: string; level?: number; ts?: number;
  };
  if (!DRILLS.includes(drill as Drill)) {
    res.status(400).json({ error: `drill must be one of: ${DRILLS.join(', ')}` });
    return;
  }
  const state = loadState(), heard = heardIds(), id = typeof clientId === 'string' ? clientId.slice(0, 80) : '';
  if (id && heard.includes(id)) { res.json({ ...payload(state), moved: movedOf(`v:${id}`) }); return; }
  const st = state[drill as Drill];
  st.plays += 1;
  const now = Date.now(), at = Number(ts) > 0 ? Math.max(now - 30 * 86_400_000, Math.min(now, Number(ts))) : now, played = clampInt(level, 1, MAX_LEVEL[drill as Drill], st.level);
  let moved: Moved[] = [];
  const sc = Number(score);
  if (Number.isFinite(sc) && sc >= 0) {
    if (typeof bestKey === 'string' && bestKey.length > 0 && bestKey.length <= 24) {
      st.extra[bestKey] = Math.max(st.extra[bestKey] ?? 0, sc);
    } else {
      st.best = Math.max(st.best, sc);
    }
  }

  db.transaction(() => {
    moved = rateItem(visionItem(drill as Drill, played), { src: `v:${id || `${now}-${Math.random()}`}`, ts: at, score: success ? 1 : 0, page: [`vision.${drill}`] });
    saveState(state, id ? [...heard, id].slice(-HEARD) : heard);
  })();
  res.json({ ...payload(loadState()), moved });
});

const WALKS = 8, WALK = 4_000;
const lastRow = db.prepare('SELECT MAX(rowid) FROM puzzles').pluck();
const walkStmt = db.prepare(`
  SELECT id, fen, moves, rating, themes, piece_count AS pieceCount
  FROM puzzles
  WHERE rowid BETWEEN ? AND ? AND +piece_count BETWEEN ? AND ? AND +popularity >= 80
  LIMIT 1`);
function walk(min: number, max: number): any {
  const last = Number(lastRow.get()) || 0;
  for (let i = 0; i < WALKS && last > 0; i++) {
    const at = 1 + Math.floor(Math.random() * last), row = walkStmt.get(at, at + WALK, min, max);
    if (row) return row;
  }
  return null;
}
const bucketCountsStmt = db.prepare(`
  SELECT piece_count AS pc, COUNT(*) AS c
  FROM puzzles
  WHERE popularity >= 80 AND piece_count IS NOT NULL
  GROUP BY piece_count`);
const sampleStmt = db.prepare(`
  SELECT id, fen, moves, rating, themes, piece_count AS pieceCount
  FROM puzzles
  WHERE piece_count = ? AND popularity >= 80
  LIMIT 1 OFFSET ?`);

let bucketCounts: Map<number, number> | null = null;
function loadBucketCounts(): Map<number, number> {
  if (!bucketCounts) {
    bucketCounts = new Map((bucketCountsStmt.all() as { pc: number; c: number }[]).map((r) => [r.pc, r.c]));
  }
  return bucketCounts;
}

router.get('/position', (req, res) => {
  const minPieces = clampInt(req.query.minPieces, 3, 32, 10);
  const maxPieces = clampInt(req.query.maxPieces, minPieces, 32, 32);
  let row = walk(minPieces, maxPieces);
  if (!row) {
    const counts = loadBucketCounts();
    let total = 0;
    for (let p = minPieces; p <= maxPieces; p++) total += counts.get(p) ?? 0;

    let k = Math.floor(Math.random() * total);
    for (let p = minPieces; total && p <= maxPieces; p++) {
      const c = counts.get(p) ?? 0;
      if (k < c) { row = sampleStmt.get(p, k); break; }
      k -= c;
    }
  }
  if (!row) { res.status(404).json({ error: `no puzzle with ${minPieces}-${maxPieces} pieces` }); return; }
  res.json({
    id: row.id,
    fen: row.fen,
    moves: String(row.moves).split(' ').filter(Boolean),
    themes: String(row.themes || '').split(' ').filter(Boolean),
    rating: row.rating,
    pieceCount: row.pieceCount,
  });
});

export default router;
