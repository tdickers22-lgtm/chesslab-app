import { breather, Moves } from './games';
import { namedOpenings } from './openingList';
import { posKey, START_FEN } from './tree';

export { nameParts } from './openingList';

let kept: Promise<Map<string, string>> | null = null;

export function namesByPosition(): Promise<Map<string, string>> {
  return (kept ??= (async () => {
    const out = new Map<string, string>(), rest = breather(), moves = new Moves(), length = new Map<string, number>();
    for (const o of namedOpenings()) {
      let fen: string | null = START_FEN;
      for (const san of o.moves) { fen = moves.play(fen!, san)?.fen ?? null; if (!fen) break; }
      if (fen) { const k = posKey(fen); if (!(length.get(k)! <= o.moves.length)) { out.set(k, o.name); length.set(k, o.moves.length); } }
      const pause = rest();
      if (pause) await pause;
    }
    return out;
  })());
}
