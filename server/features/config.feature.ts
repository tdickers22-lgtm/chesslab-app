import type { Feature } from './loader';
import router from '../routes/config';
import { configState, unwatchConfig, watchConfig } from '../config';

export default {
  name: 'config',
  mount(app) {
    app.use('/api/config', router);
  },
  boot() {
    const s = configState();
    console.log(`[config] ${s.source === 'file' ? s.path : 'defaults (no config.json)'}: sync ${s.config.sync.mode}, engine slot ${s.config.engine.slot}`);
    watchConfig();
  },
  stop() {
    unwatchConfig();
  },
} satisfies Feature;
