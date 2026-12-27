import type { Feature } from './loader';
import { nameBotGames } from '../coach/names';

let timer: ReturnType<typeof setTimeout> | null = null;
export default {
  name: 'play',
  boot() {
    timer = setTimeout(() => { nameBotGames().then((n) => { if (n) console.log(`[play] ${n} games against the computer have their opening now`); }).catch((e) => console.error('[play]', (e as Error).message)); }, 15_000);
    timer.unref?.();
  },
  stop() { if (timer) clearTimeout(timer); },
} satisfies Feature;
