import type { Feature } from './loader';
import { killAllEngines } from '../engine/uci';

export default {
  name: 'engines',
  stop() {
    const n = killAllEngines({ final: true });
    if (n) console.log(`[engines] killed ${n} stockfish process(es); no new ones in this process`);
  },
} satisfies Feature;
