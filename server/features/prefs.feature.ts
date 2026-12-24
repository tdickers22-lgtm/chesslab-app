import type { Feature } from './loader';
import router, { tellDrills } from '../routes/prefs';

export default {
  name: 'prefs',
  mount(app) { tellDrills(); app.use('/api/prefs', router); },
} satisfies Feature;
