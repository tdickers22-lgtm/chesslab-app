import { masterNext } from '../masters/client';
import { readEvalFile } from '../repertoire/evals';
import { openingGames } from '../repertoire/games';
import { lookRound } from '../repertoire/looks';
import { namesByPosition } from '../repertoire/names';
import { build, buildDue, built, enough, useMasters } from '../repertoire/store';
import type { Feature } from './loader';

const FIRST_MS = Number(process.env.CHESSLAB_OPENINGS_MS || 8_000), EVERY_MS = 60_000, NEXT_MS = 3_000;
let timer: ReturnType<typeof setTimeout> | null = null, stopped = false, warm = false,  news = false;

async function round(): Promise<number> {
  const due = buildDue();
  if (due) {
    const { built: b, cards } = await build(due);
    console.log(`[openings] lines built (${due}): ${b.white} moves as White, ${b.black} as Black; cards kept ${cards.white.kept + cards.black.kept}, new ${cards.white.made + cards.black.made}, parked ${cards.white.parked + cards.black.parked}`);
  } else if (news && built()) {
    await build('checked');
  } else if (!warm && enough()) {

    warm = true;
    await openingGames(); await namesByPosition();
  }
  news = false;
  return lookRound(() => stopped);
}
function again(ms: number): void {
  if (stopped) return;
  timer = setTimeout(() => {
    round().catch((e) => { console.error('[openings]', e); return 0; }).then((n) => again(n ? NEXT_MS : EVERY_MS));
  }, ms);
  timer.unref();
}

export default {
  name: 'openings',
  boot() {

    useMasters(async (_color, sans) => { const m = await masterNext(sans); return m && m.n >= 50 ? m.moves.map((x) => ({ san: x.san, share: x.n / m.n })) : null; });
    if (process.env.CHESSLAB_OPENINGS_BUILD === '0') return;
    const n = readEvalFile();
    news = n > 0;
    if (n) console.log(`[openings] ${n} positions read that Stockfish had looked at before`);
    again(FIRST_MS);
  },
  stop() { stopped = true; if (timer) clearTimeout(timer); },
} satisfies Feature;
