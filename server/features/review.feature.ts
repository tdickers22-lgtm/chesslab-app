import type { Feature } from './loader';
import router from '../routes/review';
import { gate, onAnalysed } from '../sync/light';
import { configureVerifyQueue, prewarm } from '../review/prewarm';

let off: (() => void) | null = null;

export default {
  name: 'review',
  mount(app) { app.use('/api/review', router); },
  boot() {
    configureVerifyQueue({ gate });
    off = onAnalysed(({ gameId }) => { prewarm(gameId); });
  },
  stop() { off?.(); off = null; configureVerifyQueue({ gate: null }); },
} satisfies Feature;
