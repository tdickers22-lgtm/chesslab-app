import { db } from '../db/index';
import { CLIENT_NAME } from '../net/client';
import { markNetFail, markNetOk } from '../net/reachability';
import { readPrefs } from '../prefs';
import type { TbResult } from './types';

const HOST = 'tablebase.lichess.ovh', GAP = 250, PAUSE = 60_000;
db.exec('CREATE TABLE IF NOT EXISTS tb_cache (fen TEXT PRIMARY KEY, json TEXT, ts INTEGER)');

try { db.exec("ALTER TABLE tb_cache ADD COLUMN src TEXT DEFAULT 'lichess'"); }
catch (e) { if (!/duplicate column name/i.test((e as Error).message)) throw e; }
const get = db.prepare('SELECT json FROM tb_cache WHERE fen = ?').pluck(), put = db.prepare("INSERT OR REPLACE INTO tb_cache (fen, json, ts, src) VALUES (?, ?, ?, 'lichess')");

let chain: Promise<unknown> = Promise.resolve(), last = 0, quietUntil = 0;
async function ask(fen: string): Promise<TbResult | null> {
  if (Date.now() < quietUntil) return null;
  await new Promise((r) => setTimeout(r, Math.max(0, last + GAP - Date.now())));
  last = Date.now();
  try {
    const res = await fetch(`https://${HOST}/standard?fen=${encodeURIComponent(fen)}`, { headers: { 'User-Agent': CLIENT_NAME }, signal: AbortSignal.timeout(5_000) });
    markNetOk(HOST);
    if (res.status === 429) quietUntil = Date.now() + PAUSE;
    if (!res.ok) return null;
    const j = await res.json() as TbResult;
    if (!Array.isArray(j.moves)) return null;
    put.run(fen, JSON.stringify(j), Date.now());
    return j;
  } catch (e) { markNetFail(e, HOST); quietUntil = Date.now() + PAUSE; return null; }
}
export async function probeLichess(fen: string): Promise<TbResult | null> {
  if (!readPrefs().prefs['endgames.lichess']) return null;
  const had = get.get(fen) as string | undefined;
  if (had) return JSON.parse(had) as TbResult;
  const p = chain.then(() => ask(fen));
  chain = p.catch(() => null);
  return p;
}
