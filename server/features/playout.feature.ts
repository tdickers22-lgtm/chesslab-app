import router from '../routes/playout';
export default{name:'playout',mount(app:import('express').Express){app.use('/api/playout',router)}};
