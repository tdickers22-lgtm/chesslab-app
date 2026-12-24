import type { Feature } from './loader';
import { start, stop } from '../sync/light';

export default {
  name: 'lightsync',
  boot() {
    start();
  },
  stop() {
    stop();
  },
} satisfies Feature;
