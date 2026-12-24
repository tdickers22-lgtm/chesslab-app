import type { Feature } from './loader';
import { registerBusy } from '../sync/light';
import { liveAnalysis } from '../engine/live';

let unregisterBusy: (() => void) | null = null;

export default {
  name: 'liveengine',
  boot() {
    unregisterBusy = registerBusy(() => liveAnalysis().busy(), { holds: 'unasked' });
  },
  stop() {
    unregisterBusy?.();
    unregisterBusy = null;
    liveAnalysis().stop();
  },
} satisfies Feature;
