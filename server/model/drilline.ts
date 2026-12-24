import { Chess } from 'chess.js';
import { db } from '../db/index';
import { sharedPool } from '../engine/pool';
import type { EngineEval } from '../../shared/types';

db.exec(`CREATE TABLE IF NOT EXISTS drill_lines (
  key TEXT PRIMARY KEY,     -- fen + '|' + the full stored line
  line TEXT NOT NULL,       -- JSON: the trimmed uci line that is fair to drill
  ts INTEGER NOT NULL
)`);

const UNIQUE_MARGIN_CP = Number(process.env.DRILL_UNIQUE_MARGIN_CP || 80);
const VERIFY_DEPTH = Number(process.env.DRILL_VERIFY_DEPTH || 16);

const MAX_USER_MOVES = Number(process.env.DRILL_MAX_USER_MOVES || 3);

function score(ev: EngineEval | undefined): number {
  if (!ev) return -Infinity;
  if (ev.mate !== null) return ev.mate > 0 ? 100000 - Math.abs(ev.mate) : -100000 + Math.abs(ev.mate);
  return ev.cp ?? 0;
}

async function isForced(fen: string, uci: string): Promise<boolean> {
  const chess = new Chess(fen);
  const legal = chess.moves({ verbose: true });
  if (legal.length <= 1) return true;

  const evals = await sharedPool().with((e) => e.evaluate(fen, { depth: VERIFY_DEPTH, multipv: 2 }));
  const best = evals[0];
  if (!best) return false;

  if (best.bestMove && best.bestMove.slice(0, 4) !== uci.slice(0, 4)) return false;
  if (evals.length < 2) return true;
  return score(best) - score(evals[1]) >= UNIQUE_MARGIN_CP;
}

const cacheKey = (fen: string, raw: string[]) => `${fen}|${raw.join(' ')}`;

export function cachedDrillLine(fen: string, raw: string[]): string[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const hit = db.prepare('SELECT line FROM drill_lines WHERE key = ?')
    .get(cacheKey(fen, raw)) as { line: string } | undefined;
  if (!hit) return null;
  try { return JSON.parse(hit.line) as string[]; } catch { return null; }
}

export function withDrillLines<T extends { fen: string; data: string }>(rows: T[]) {
  const cards = rows.map((c) => ({ ...c, data: JSON.parse(c.data || '{}') as any }));
  const pending: { fen: string; raw: string[] }[] = [];
  for (const c of cards) {
    const raw = Array.isArray(c.data?.bestLine) ? c.data.bestLine
      : Array.isArray(c.data?.solution) ? c.data.solution : null;
    if (!raw || raw.length < 2) continue;
    const cached = cachedDrillLine(c.fen, raw as string[]);
    if (cached) { if (cached.length) c.data.drillLine = cached; continue; }
    c.data.drillLine = (raw as string[]).slice(0, 1);
    pending.push({ fen: c.fen, raw: raw as string[] });
  }
  return { cards, pending };
}

let warming: Promise<void> = Promise.resolve();
export function warmDrillLines(items: { fen: string; raw: string[] }[]): Promise<void> {
  if (!items.length) return warming;
  warming = warming.then(async () => {
    for (const { fen, raw } of items) {
      try { await verifiedDrillLine(fen, raw); } catch {  }
    }
  }).catch(() => {});
  return warming;
}

export async function verifiedDrillLine(fen: string, raw: string[]): Promise<string[]> {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const key = cacheKey(fen, raw);
  const cached = cachedDrillLine(fen, raw);
  if (cached) return cached;

  const chess = new Chess(fen);
  const out: string[] = [];
  let userMoves = 0;

  for (let i = 0; i < raw.length && userMoves < MAX_USER_MOVES; i++) {
    const uci = raw[i];
    if (typeof uci !== 'string' || uci.length < 4) break;
    const isUserMove = i % 2 === 0;

    if (isUserMove && userMoves >= 1) {
      let forced = false;
      try { forced = await isForced(chess.fen(), uci); }
      catch { forced = false; }
      if (!forced) break;
    }

    try {
      chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? (uci[4] as any) : undefined });
    } catch { break; }
    out.push(uci);
    if (isUserMove) userMoves++;
  }

  if (out.length % 2 === 0) out.pop();
  db.prepare('INSERT OR REPLACE INTO drill_lines (key, line, ts) VALUES (?, ?, ?)')
    .run(key, JSON.stringify(out), Date.now());
  return out;
}
