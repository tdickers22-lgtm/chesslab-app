import type { Feature } from './loader';
import router from '../routes/today';

export default {
  name: 'today',
  mount(app) { app.use('/api/today', router); },
} satisfies Feature;
