import { Router } from 'express';
import { db } from '../db/index';
import { addCard } from '../model/index';
import { answerCard } from '../model/srs';
import { openingItem } from '../model/itemEstimates';
import { getRating, itemRating, movedOf, nearest, rateItem } from '../model/ratings';
import {
  type Color, posKey, loadRepertoire, traverse, pickReply, applyUci,
  seedFromGames, replaceSeed, importLine, findDeviation,
} from '../repertoire/tree';

const router = Router();

const COLORS: Color[] = ['white', 'black'];
function parseColor(v: unknown, fallback: Color = 'white'): Color {
  return v === 'black' ? 'black' : v === 'white' ? 'white' : fallback;
}
function cardRef(color: Color, key: string): string {
  return `${color}|${key}`;
}

interface OpeningCard { id: number; ref: string; fen: string; data: string; due: number; }

function dueOpeningCards(color?: Color): OpeningCard[] {
  const like = (color ?? '') + '|%';

  return db.prepare(
    `SELECT id, ref, fen, data, due FROM srs_cards
     WHERE kind='opening' AND COALESCE(retired,0)=0 AND due <= ? ${color ? 'AND ref LIKE ?' : ''}
     ORDER BY due ASC`,
  ).all(...(color ? [Date.now(), like] : [Date.now()])) as OpeningCard[];
}
function countOpeningDue(): number {
  return (db.prepare("SELECT COUNT(*) n FROM srs_cards WHERE kind='opening' AND COALESCE(retired,0)=0 AND due <= ?").get(Date.now()) as any).n;
}

function syncCards(color: Color): number {
  const rep = loadRepertoire(color);
  const { hisNodes } = traverse(rep);
  const getCard = db.prepare("SELECT id, data FROM srs_cards WHERE kind='opening' AND ref = ?");
  const updCard = db.prepare('UPDATE srs_cards SET fen = ?, data = ? WHERE id = ?');
  const delCard = db.prepare('DELETE FROM srs_cards WHERE id = ?');
  for (const n of hisNodes) {
    const ref = cardRef(color, n.key);
    const data = {
      color, uci: n.uci, san: n.san, line: n.line,
      reply: n.reply, opening: n.line.slice(0, 4).join(' '),
    };
    const existing = getCard.get(ref) as { id: number; data: string } | undefined;
    if (!existing) {
      addCard('opening', ref, n.fen, data);
      continue;
    }
    let prev: any = {};
    try { prev = JSON.parse(existing.data); } catch {  }
    if (prev.uci !== n.uci) {

      delCard.run(existing.id);
      addCard('opening', ref, n.fen, data);
    } else {

      updCard.run(n.fen, JSON.stringify(data), existing.id);
    }
  }
  return hisNodes.length;
}

function pruneCards(color: Color) {
  const rep = loadRepertoire(color);
  const live = new Set(traverse(rep).hisNodes.map((n) => cardRef(color, n.key)));
  const rows = db.prepare("SELECT id, ref FROM srs_cards WHERE kind = 'opening' AND ref LIKE ?")
    .all(color + '|%') as { id: number; ref: string }[];
  const del = db.prepare('DELETE FROM srs_cards WHERE id = ?');
  for (const r of rows) if (!live.has(r.ref)) del.run(r.id);
}

router.get('/status', (_req, res) => {
  const counts = db.prepare('SELECT color, COUNT(*) n FROM repertoire_moves GROUP BY color').all() as any[];
  res.json({ module: 'repertoire', ready: true, counts });
});

router.post('/seed', (req, res) => {
  const only = req.body?.color ? [parseColor(req.body.color)] : COLORS;
  const summary: Record<string, any> = {};
  for (const color of only) {
    const seed = seedFromGames(color);
    replaceSeed(color, seed.edges);
    pruneCards(color);
    const cards = syncCards(color);
    summary[color] = { edges: seed.edges.length, hisNodes: seed.hisNodes, oppNodes: seed.oppNodes, gamesUsed: seed.gamesUsed, cards };
  }
  res.json({ ok: true, seeded: summary });
});

router.post('/import', (req, res) => {
  const color = parseColor(req.body?.color);
  const pgn = String(req.body?.pgn ?? '').trim();
  if (!pgn) return res.status(400).json({ error: 'pgn is required' });
  try {
    const r = importLine(color, pgn);
    pruneCards(color);
    const cards = syncCards(color);
    res.json({ ok: true, ...r, cards });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'import failed' });
  }
});

router.get('/', (req, res) => {
  const color = parseColor(req.query.color);
  const rep = loadRepertoire(color);
  const { hisNodes, lines } = traverse(rep);
  lines.sort((a, b) => b.plies - a.plies);
  const total = (db.prepare('SELECT COUNT(*) n FROM repertoire_moves WHERE color = ?').get(color) as any).n;

  const cardRows = db.prepare("SELECT ref, due, reps, lapses, state FROM srs_cards WHERE kind='opening' AND ref LIKE ?")
    .all(color + '|%') as any[];
  const byRef = new Map(cardRows.map((r) => [r.ref, r]));
  const now = Date.now();
  let due = 0, learned = 0;
  for (const n of hisNodes) {
    const c = byRef.get(cardRef(color, n.key));
    if (!c) continue;
    if (c.due <= now) due++;
    if (c.state === 2) learned++;
  }
  res.json({
    color,
    lines: lines.map((l) => ({ moves: l.moves, plies: l.plies })),
    hisNodeCount: hisNodes.length,
    totalMoves: total,
    stats: { due, learned, total: hisNodes.length },
  });
});

router.get('/drill', (req, res) => {
  const wantColor = req.query.color ? parseColor(req.query.color) : undefined;
  const rows = dueOpeningCards(wantColor), level = getRating(wantColor ? `openings.${wantColor}` : 'openings').rating;
  const near = nearest(rows, level, (r) => itemRating(openingItem(r.ref, r.fen)).rating, 6).sort((a, b) => a.due - b.due);
  for (const row of [...near, ...rows]) {
    let data: any;
    try { data = JSON.parse(row.data); } catch { continue; }
    const color: Color = data.color;

    const rep = loadRepertoire(color);
    const applied = applyUci(row.fen, data.uci);
    const reply = applied ? pickReply(rep, applied.fen) : data.reply ?? null;
    return res.json({
      ref: row.ref,
      cardId: row.id,
      fen: row.fen,
      color,
      line: data.line ?? [],
      expected: { uci: data.uci, san: data.san },
      reply,
      remaining: rows.length,
    });
  }
  res.json({ empty: true, remaining: 0, totalDue: countOpeningDue() });
});

router.post('/drill/result', (req, res) => {
  const ref = String(req.body?.ref ?? '');
  const correct = !!req.body?.correct;
  const timeMs = Number(req.body?.timeMs) || 0;
  const clientId = typeof req.body?.clientId === 'string' && req.body.clientId ? req.body.clientId.slice(0, 80) : undefined;
  const card = db.prepare("SELECT id, fen, due, last_review FROM srs_cards WHERE kind='opening' AND ref = ?").get(ref) as { id: number; fen: string; due: number; last_review: number | null } | undefined;
  if (!card) return res.status(404).json({ error: 'unknown card' });
  const now = Date.now(), ts = Number(req.body?.ts) > 0 ? Math.max(now - 30 * 86_400_000, Math.min(now, Number(req.body.ts))) : now;
  const src = clientId ? `o:${clientId}` : `o:${card.id}.${ts}`, color = ref.startsWith('black|') ? 'black' : 'white';

  const again = clientId !== undefined && db.prepare('SELECT 1 FROM card_reviews WHERE client_id = ?').get(clientId) !== undefined;

  const { nextDue, moved } = db.transaction(() => {
    const r = answerCard(card.id, correct, { timeMs: timeMs > 0 ? Math.min(timeMs, 600_000) : undefined, at: Math.max(ts, card.last_review ?? 0), clientId });
    return { nextDue: r.due, moved: again ? movedOf(src) : card.due <= ts ? rateItem(openingItem(ref, card.fen), { src, ts, score: correct ? 1 : 0, page: [`openings.${color}`] }) : [] };
  })();
  res.json({ ok: true, nextDue, moved, remaining: dueOpeningCards().length });
});

const CHUNK = 8;

const KEEP_PLIES = 24;
function openingPgn(pgn: string): string {
  const i = pgn.search(/\r?\n\s*\r?\n/);
  const head = i >= 0 ? pgn.slice(0, i) + '\n\n' : '';
  let body = i >= 0 ? pgn.slice(i).replace(/^\s+/, '') : pgn;

  const m = new RegExp(`(?:^|\\s)${Math.floor(KEEP_PLIES / 2) + 1}\\.(?!\\.)`).exec(body);
  if (m) body = body.slice(0, m.index) + ' *';
  return head + body;
}

interface DevScan { key: string; groups: any[]; scanned: number }
let devCache: DevScan | null = null;
let devInflight: Promise<DevScan> | null = null;
let devInflightKey: string | null = null;

function devKey(haveBook: string[]): string {
  const g = db.prepare(
    `SELECT COUNT(*) n, COALESCE(MAX(end_time),0) t FROM rated_games
     WHERE time_class IN ('rapid','blitz') AND color IN (${haveBook.map(() => '?').join(',')})`,
  ).get(...haveBook) as { n: number; t: number };
  const r = db.prepare('SELECT COUNT(*) n, COALESCE(MAX(id),0) m FROM repertoire_moves').get() as { n: number; m: number };
  return `${haveBook.join('+')}|${g.n}|${g.t}|${r.n}|${r.m}`;
}

async function scanDeviations(
  reps: Record<string, ReturnType<typeof loadRepertoire>>, haveBook: string[], key: string,
): Promise<DevScan> {
  const games = db.prepare(
    `SELECT id, url, pgn, color, opening_name, end_time FROM rated_games
     WHERE time_class IN ('rapid','blitz') AND color IN (${haveBook.map(() => '?').join(',')})
     ORDER BY end_time DESC LIMIT 600`,
  ).all(...haveBook) as any[];

  const groups = new Map<string, any>();
  let scanned = 0;
  for (const g of games) {
    scanned++;
    const dev = findDeviation(reps[g.color as Color], { ...g, pgn: openingPgn(g.pgn) });
    if (dev) {
      const sig = `${g.color}|${posKey(dev.fen)}|${dev.played}`;
      const ex = groups.get(sig);
      if (ex) {
        ex.count++;
        if (g.end_time > ex.endTime) { ex.url = dev.url; ex.gameId = dev.gameId; ex.endTime = g.end_time; ex.openingName = dev.openingName; }
      } else {
        groups.set(sig, { ...dev, color: g.color, endTime: g.end_time, count: 1 });
      }
    }

    if (scanned % CHUNK === 0) await new Promise((r) => setImmediate(r));
  }
  return {
    key, scanned,
    groups: [...groups.values()].sort((a, b) => b.count - a.count || b.ply - a.ply),
  };
}

router.get('/deviations', async (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 30, 100);
  const reps: Record<string, ReturnType<typeof loadRepertoire>> = {
    white: loadRepertoire('white'),
    black: loadRepertoire('black'),
  };
  const haveBook = COLORS.filter((c) => reps[c].nodes.size > 0);
  if (haveBook.length === 0) return res.json({ deviations: [], scanned: 0 });

  const key = devKey(haveBook);
  const hit = devCache?.key === key;
  let scan: DevScan;
  if (hit) {
    scan = devCache!;
  } else {

    if (!devInflight || devInflightKey !== key) {
      devInflightKey = key;
      devInflight = scanDeviations(reps, haveBook, key)
        .then((s) => { devCache = s; return s; })
        .finally(() => { if (devInflightKey === key) { devInflight = null; devInflightKey = null; } });
    }
    try { scan = await devInflight; } catch (err) { return res.status(500).json({ error: (err as Error).message }); }
  }

  res.json({ deviations: scan.groups.slice(0, limit), scanned: scan.scanned, cached: hit });
});

export default router;
