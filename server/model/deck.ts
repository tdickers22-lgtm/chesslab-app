import { db, getMeta, setMeta } from '../db/index';
import { addCard, CLEAR_GAP, SAME_GAP, type SrsCardRow } from './srs';
import { NON_SKILL_TAGS } from './bayes';
import { NoPuzzle, pickStandardPuzzle } from './selection';
import { readPrefs } from '../prefs';
import { expectedPoints, ratingOr } from '../../shared/parity/expected';
import { NO_SET } from '../../shared/puzzleSet';
import type { DeckStatus, ParkedCard, ParkReason } from '../../shared/types';

export const DECK_DAYS = 120, DECK_MAX = 400, PER_GAME = 2, UNDO_DAYS = 30;
const DAY = 86_400_000;
const SINCE = 'deck_since', TOLD = 'deck_told', UNDONE = 'deck_undone', DATE = 'deck_day';

db.function('mistake_gap', { deterministic: true }, (gap, cp, second, color, rating) => {
  if (gap !== null) return gap;
  if (cp === null || second === null) return null;
  const side = color === 'black' ? -1 : 1, his = ratingOr(rating as number | null);
  return Math.max(0, expectedPoints(side * Number(cp), his) - expectedPoints(side * Number(second), his));
});
const GAP = 'mistake_gap(l.gap, e.cp, e.eval2_rough, g.color, g.user_rating)';
const EVAL = 'LEFT JOIN evals e ON e.game_id = m.game_id AND e.ply = m.ply';

const perDay = () => readPrefs().prefs['puzzles.mistakesPerDay'];
const friends = () => getMeta('drill_friend_games') === '1';
const dayOf = (now: number) => new Date(now).toLocaleDateString('en-CA');

function labelled(cutoff: number): boolean {
  const r = db.prepare(`SELECT COUNT(*) n, COALESCE(SUM(EXISTS (SELECT 1 FROM move_labels l WHERE l.game_id = g.id)), 0) done
    FROM rated_games g WHERE g.analyzed = 1 AND g.time_class IN ('rapid','blitz') AND g.end_time >= ?`).get(cutoff) as { n: number; done: number };
  return r.n === 0 ? db.prepare('SELECT 1 FROM move_labels LIMIT 1').get() !== undefined : r.done >= 0.9 * r.n;
}

export function refreshDeck(now = Date.now()): { parked: number; made: number; back: number } | null {
  if (getMeta(UNDONE) === '1') return null;

  const last = db.prepare("SELECT end_time FROM rated_games WHERE time_class IN ('rapid','blitz') ORDER BY end_time DESC LIMIT 1 OFFSET 59").pluck().get() as number | undefined;
  const cutoff = Math.min(Math.floor((now - DECK_DAYS * DAY) / 1000), last ?? 0);
  if (!labelled(cutoff)) return null;
  return db.transaction(() => {
    const kinds = friends() ? "('rated','friend')" : "('rated')";

    const fit = db.prepare(`
      SELECT * FROM (
        SELECT m.game_id gameId, m.ply ply, m.fen fen, m.motifs motifs, m.best_line bestLine, g.end_time et,
               ROW_NUMBER() OVER (PARTITION BY m.game_id ORDER BY l.loss DESC, m.ply) nth
          FROM games g JOIN mistakes m ON m.game_id = g.id JOIN move_labels l ON l.game_id = m.game_id AND l.ply = m.ply ${EVAL}
         WHERE g.kind IN ${kinds} AND g.time_class IN ('rapid','blitz') AND g.end_time >= ?
           AND l.label IN ('mistake','miss','blunder') AND (${GAP} >= ${CLEAR_GAP} OR ${GAP} <= ${SAME_GAP})
      ) ORDER BY et DESC, gameId, nth -- all kinds: rated, and friends when he wants them`).all(cutoff) as Array<{ gameId: string; ply: number; fen: string; motifs: string | null; bestLine: string | null; et: number; nth: number }>;
    const held = (db.prepare("SELECT COUNT(*) n FROM drill_cards WHERE kind = 'mistake' AND retired = 0 AND (reps > 0 OR kept = 1)").get() as { n: number }).n;
    const seen = new Set((db.prepare("SELECT ref FROM srs_cards WHERE kind = 'mistake' AND (reps > 0 OR kept = 1 OR retired = 1)").all() as Array<{ ref: string }>).map((r) => r.ref));

    let room = Math.max(DECK_MAX - held, 2 * perDay());
    const all = new Set<string>(), want = new Map<string, (typeof fit)[number]>();
    for (const f of fit) {
      const ref = `${f.gameId}:${f.ply}`;
      all.add(ref);
      if (f.nth > PER_GAME || room <= 0 || seen.has(ref)) continue;
      want.set(ref, f); room--;
    }

    const park = db.prepare('INSERT INTO card_parks (card_id, ts, was, why) VALUES (?, ?, ?, ?) ON CONFLICT(card_id) DO UPDATE SET ts = excluded.ts, why = excluded.why');
    const flag = db.prepare('UPDATE srs_cards SET retired = ? WHERE id = ?');
    let parked = 0, made = 0, back = 0;
    const live = db.prepare(`
      SELECT s.id, s.kind, s.ref, g.end_time et, g.kind gameKind FROM srs_cards s
        LEFT JOIN games g ON g.id = CASE s.kind WHEN 'mistake' THEN substr(s.ref, 1, instr(s.ref, ':') - 1) ELSE s.ref END
       WHERE s.kind IN ('mistake','opening_line') AND s.retired = 0 AND s.reps = 0 AND s.kept = 0 -- all kinds: each says why`).all() as Array<{ id: number; kind: string; ref: string; et: number | null; gameKind: string | null }>;
    for (const c of live) {
      if (c.kind === 'mistake' && want.has(c.ref)) { want.delete(c.ref); continue; }
      const why: ParkReason = c.kind === 'opening_line' ? 'line' : c.gameKind !== 'rated' && !(c.gameKind === 'friend' && friends()) ? 'game' : (c.et ?? 0) < cutoff ? 'old' : all.has(c.ref) ? 'many' : 'unclear';
      park.run(c.id, now, 0, why); flag.run(2, c.id); parked++;
    }

    const find = db.prepare("SELECT s.id, s.retired, p.was FROM srs_cards s LEFT JOIN card_parks p ON p.card_id = s.id WHERE s.kind = 'mistake' AND s.ref = ?");
    const forget = db.prepare('DELETE FROM card_parks WHERE card_id = ?');
    for (const [ref, f] of want) {
      const c = find.get(ref) as { id: number; retired: number; was: number | null } | undefined;
      if (c) {
        if (c.retired === 2) { flag.run(0, c.id); if (c.was !== null && c.was >= 0) forget.run(c.id); back++; }
        continue;
      }
      let line: string[] = [], motifs: string[] = [];
      try { line = JSON.parse(f.bestLine || '[]'); motifs = JSON.parse(f.motifs || '[]'); } catch {  }
      addCard('mistake', ref, f.fen, { themes: motifs.map((t) => t.replace(/^allowed:/, '')), bestLine: line, gameId: f.gameId, ply: f.ply });
      const id = (find.get(ref) as { id: number } | undefined)?.id;
      if (id !== undefined) { park.run(id, now, -1, 'new'); made++; }
    }
    if (!getMeta(SINCE)) setMeta(SINCE, String(now));
    setMeta(DATE, dayOf(now));
    return { parked, made, back };
  })();
}

export function dailyDeck(now = Date.now()): void { if (getMeta(DATE) !== dayOf(now)) refreshDeck(now); }

export function deckStatus(now = Date.now()): DeckStatus {
  const since = Number(getMeta(SINCE) ?? 0) || null, undone = getMeta(UNDONE) === '1';
  const by = db.prepare(`SELECT p.why, COUNT(*) n FROM card_parks p JOIN srs_cards s ON s.id = p.card_id WHERE s.retired = 2 GROUP BY p.why`).all() as Array<{ why: ParkReason; n: number }>;
  const undoUntil = since && !undone ? since + UNDO_DAYS * DAY : null;
  return {
    live: (db.prepare("SELECT COUNT(*) n FROM drill_cards WHERE kind = 'mistake' AND retired = 0").get() as { n: number }).n,
    parked: by.reduce((a, r) => a + r.n, 0), why: Object.fromEntries(by.map((r) => [r.why, r.n])),
    undoUntil: undoUntil !== null && undoUntil > now ? undoUntil : null, undone, told: getMeta(TOLD) === '1',
    days: DECK_DAYS, max: DECK_MAX,
  };
}
export const toldDeck = (): void => setMeta(TOLD, '1');

export function undoDeck(now = Date.now()): boolean {
  if (deckStatus(now).undoUntil === null) return false;
  db.transaction(() => {
    db.exec(`DELETE FROM srs_cards WHERE reps = 0 AND kept = 0 AND id IN (SELECT card_id FROM card_parks WHERE was = -1);
      UPDATE srs_cards SET retired = (SELECT was FROM card_parks WHERE card_id = srs_cards.id)
       WHERE retired = 2 AND id IN (SELECT card_id FROM card_parks WHERE was >= 0);
      DELETE FROM card_parks;`);
    setMeta(UNDONE, '1');
  })();
  return true;
}

export function parkAgain(now = Date.now()): void {
  setMeta(UNDONE, '0'); setMeta(SINCE, String(now)); setMeta(TOLD, '1');
  refreshDeck(now);
}

export function bringBack(ids: readonly number[], due = Date.now()): number {
  const up = db.prepare('UPDATE srs_cards SET retired = 0, kept = 1, due = MIN(due, ?) WHERE id = ?'), gone = db.prepare('DELETE FROM card_parks WHERE card_id = ?');
  return db.transaction(() => ids.reduce((n, id) => { gone.run(id); return n + up.run(due, id).changes; }, 0))();
}
export function parkedCards(offset = 0, limit = 30): ParkedCard[] {
  return db.prepare(`
    SELECT s.id, p.why, g.id gameId, l.ply, l.label, m.move_played played, m.fen, g.opp_name opponent, g.end_time * 1000 ts
      FROM card_parks p JOIN srs_cards s ON s.id = p.card_id AND s.retired = 2 AND s.kind = 'mistake'
      JOIN games g ON g.id = substr(s.ref, 1, instr(s.ref, ':') - 1)
      JOIN mistakes m ON m.game_id = g.id AND m.ply = CAST(substr(s.ref, instr(s.ref, ':') + 1) AS INTEGER)
      LEFT JOIN move_labels l ON l.game_id = m.game_id AND l.ply = m.ply
     ORDER BY g.end_time DESC, m.ply LIMIT ? OFFSET ? -- all kinds: what is parked`).all(limit, offset) as ParkedCard[];
}

const FINDS = (themes: string) => `EXISTS (SELECT 1 FROM mistakes m, json_each(m.motifs) t WHERE m.game_id = substr(s.ref, 1, instr(s.ref, ':') - 1)
  AND m.ply = CAST(substr(s.ref, instr(s.ref, ':') + 1) AS INTEGER) AND t.value IN (${themes}) -- all kinds: one mistake, by its key
)`;

export function sibling(card: SrsCardRow & { streak?: number }): { fen: string; kind: 'mistake' | 'puzzle'; data: Record<string, unknown> } | null {
  if ((card.streak ?? 0) < 2 || (card.kind !== 'mistake' && card.kind !== 'puzzle')) return null;
  let motifs: string[] = [];
  try {
    motifs = card.kind === 'puzzle' ? JSON.parse(card.data).themes ?? []
      : JSON.parse(db.prepare("SELECT motifs FROM mistakes WHERE game_id || ':' || ply = ? AND game_id = substr(?, 1, instr(?, ':') - 1) -- all kinds: one mistake, by its key").pluck().get(card.ref, card.ref, card.ref) as string ?? '[]');
  } catch { return null; }
  motifs = motifs.filter((t) => !t.startsWith('allowed:') && !NON_SKILL_TAGS.has(t));
  if (!motifs.length) return null;
  const mine = db.prepare(`
    SELECT s.fen, s.data FROM srs_cards s JOIN move_labels l ON l.game_id = substr(s.ref, 1, instr(s.ref, ':') - 1) AND l.ply = CAST(substr(s.ref, instr(s.ref, ':') + 1) AS INTEGER)
      JOIN rated_games g ON g.id = l.game_id LEFT JOIN evals e ON e.game_id = l.game_id AND e.ply = l.ply
     WHERE s.kind = 'mistake' AND s.retired = 2 AND s.reps = 0 AND ${FINDS('?')} AND l.label IN ('mistake','miss','blunder') AND ${GAP} >= ${CLEAR_GAP}
     ORDER BY s.id DESC LIMIT 60`);
  for (const t of motifs) {
    const rows = mine.all(t) as Array<{ fen: string; data: string }>;
    if (rows.length) { const r = rows[Math.floor(Math.random() * rows.length)]; return { fen: r.fen, kind: 'mistake', data: JSON.parse(r.data) }; }
  }
  for (const t of motifs) {
    try { const { puzzle } = pickStandardPuzzle({ ...NO_SET, themes: [t] }, 0); return { fen: puzzle.fen, kind: 'puzzle', data: { themes: puzzle.themes, moves: puzzle.moves, rating: puzzle.rating, puzzleId: puzzle.id } }; } catch (e) { if (!(e instanceof NoPuzzle)) throw e; }
  }
  return null;
}

export function themedCards(themes: readonly string[], limit = 30, now = Date.now()): SrsCardRow[] {
  return db.prepare(`SELECT s.* FROM drill_cards s JOIN rated_games g ON g.id = substr(s.ref, 1, instr(s.ref, ':') - 1)
    WHERE s.kind = 'mistake' AND s.retired <> 1 AND (s.reps = 0 OR s.due <= ?) AND ${FINDS(themes.map(() => '?').join(','))}
    ORDER BY (s.reps > 0) DESC, CASE WHEN s.reps > 0 THEN s.due ELSE 0 END, g.end_time DESC LIMIT ?`).all(now, ...themes, limit) as SrsCardRow[];
}
