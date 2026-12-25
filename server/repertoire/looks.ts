import { getConfig } from '../config';
import { getMeta, setMeta, db } from '../db/index';
import { slot } from '../engine/slot';
import { gate } from '../sync/light';
import { counts, SOME } from './build';
import { DEEP, look, LOOKED, NODES, unseen, verdict, wanted } from './evals';
import { openingGames } from './games';
import { build, built, onHold, scoresOf } from './store';
import { applyUci, posKey } from './tree';

const OPEN_MS = 45_000, BATCH = 40;
let openAt = 0;

export const pageOpen = (): void => { openAt = Date.now(); };
const isOpen = () => Date.now() - openAt < OPEN_MS;

async function all(): Promise<string[]> {
  const keys = new Set(wanted(await openingGames(), counts, SOME));

  for (const r of db.prepare("SELECT fen, move FROM repertoire_moves WHERE active = 1 AND source IN ('choice', 'import') AND substr(fen, instr(fen, ' ') + 1, 1) = substr(color, 1, 1)").all() as Array<{ fen: string; move: string }>) {
    const to = applyUci(r.fen, r.move);
    keys.add(posKey(r.fen));
    if (to && !to.san.endsWith('#')) keys.add(posKey(to.fen));
  }
  return [...keys];
}
export async function lookedAt(): Promise<{ done: number; of: number }> { const k = await all(); return { done: k.length - unseen(k, LOOKED).length, of: k.length }; }

export async function near(): Promise<{ keys: string[]; nodes: number }> {
  const g = await openingGames(), scores = await scoresOf(g), long: string[] = [], deep: string[] = [];
  for (const book of [g.white, g.black]) for (const p of book.values()) if (p.mine && p.n >= 3) for (const m of p.moves) {
    const v = m.n / p.n >= SOME || (p.recent > 0 && m.recent / p.recent >= SOME) ? scores.loss(p.key, m.uci, m.next, m.san) : null;
    if (v && v.loss > 0.015 && v.loss < 0.1) long.push(p.key, m.next);
    if (verdict(v) === 'maybe') deep.push(p.key, m.next);
  }
  const first = unseen(long, NODES);
  return first.length ? { keys: first, nodes: NODES } : { keys: unseen(deep, DEEP), nodes: DEEP };
}

const doneFor = () => Number(getMeta('openings_looked') || 0);

export async function lookRound(stopped: () => boolean): Promise<number> {
  if (process.env.CHESSLAB_LIGHTSYNC === '0' || (getConfig().sync.mode === 'off' && !isOpen())) return 0;
  const b = built();
  if (!b || onHold() || doneFor() === b.ts) return 0;
  const short = unseen(await all(), LOOKED), { keys, nodes } = short.length ? { keys: short, nodes: LOOKED } : await near();
  let n = 0;
  for (const key of keys.slice(0, BATCH)) {
    if (stopped() || gate({ urgent: isOpen() }) || slot.stats().waitingInteractive) break;
    if (!(await look(key, nodes, isOpen()))) break;
    n++;
  }
  if (n) await build('checked');
  else if (!keys.length) setMeta('openings_looked', String(b.ts));
  return n;
}
