import type { Feature } from './loader';
import router from '../routes/ipr';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { pathToFileURL } from 'node:url';
import Database from 'better-sqlite3';
import { DATA_DIR } from '../db/paths';
import { getConfig } from '../config';
import { slot } from '../engine/slot';
import { analysisPool } from '../engine/pool';
import { engineBinaryPath } from '../engine/binary';
import { gate, onAnalysed } from '../sync/light';
import { pauseReason } from '../../scripts/lib/longjob';
import { initializeIpr, tasksForGame, evaluateTask, storeTask, putMeta, type IprGame } from '../../scripts/ipr_collect';
import crypto from 'node:crypto';
let timer:ReturnType<typeof setTimeout>|null=null,unsubscribe:(()=>void)|null=null,running=false,stopped=true;
const queued=new Set<string>();
async function cycle(){
 const file=path.join(DATA_DIR,'ipr.db');
 if(stopped||running||process.env.CHESSLAB_LIGHTSYNC==='0'||process.env.CHESSLAB_IPR==='0'||getConfig().sync.mode==='off'||!fs.existsSync(file)||gate()||slot.stats().active||slot.stats().waitingInteractive)return;
 running=true;let db:Database.Database|undefined;
 try {
  if(await pauseReason())return;

  const {db:live}=await import('../db/index');
  db=new Database(file,{fileMustExist:true});initializeIpr(db);db.pragma('busy_timeout = 1000');
  const latest=live.prepare("SELECT id,end_time,color,user_rating,opp_rating,pgn,time_control,source FROM rated_games WHERE analyzed=1 AND time_class='rapid' ORDER BY end_time DESC,id LIMIT 20").all() as IprGame[];
  const priority=latest.filter(g=>queued.has(g.id));const games=[...priority,...latest.filter(g=>!queued.has(g.id))];
  const exists=db.prepare('SELECT 1 FROM ipr_outcomes WHERE game_id=? AND ply=?');let measured=0;
  const {acquireMachineLock}=await import(pathToFileURL(path.join(os.homedir(),'.claude/tools/browser/machine-lock.mjs')).href);
  const binPath=engineBinaryPath();
  const binarySha=crypto.createHash('sha256').update(fs.readFileSync(binPath)).digest('hex');
  for(const game of games){
   if(stopped||measured>=2)break;

   const tasks=tasksForGame({...game,selfWindow:true},new Set(),6).filter(t=>t.ply>24&&!exists.get(t.gameId,t.ply));
   for(const task of tasks){
    if(stopped||measured>=2||gate()||slot.stats().active||slot.stats().waitingInteractive||await pauseReason())break;
    const lock=await acquireMachineLock('chesslab-ipr-live',{waitMs:0});if(!lock.ok)break;
    try {
     const result=await slot.background(()=>analysisPool().with(async e=>{
      e.setOption('Threads',1);return evaluateTask(e,task);
     }));
     storeTask(db,task,result,binarySha);measured++;
    }finally{lock.release();}
   }
   queued.delete(game.id);
  }
  if(measured)putMeta(db,'incremental',{measured,asOf:new Date().toISOString(),calibrationNeeded:true,sampling:'up to 2 positions per cycle; excludes first 24 plies; no automatic subgroup or rating calibration'});
 }catch(e){console.warn('[ipr] incremental collection paused:',e instanceof Error?e.message:String(e));}
 finally{db?.close();running=false;}
}
function schedule(){if(stopped)return;timer=setTimeout(async()=>{await cycle();schedule();},10*60_000);timer.unref?.();}
export default {name:'ipr',mount(app){app.use('/api/ipr',router);},boot(){
 if(process.env.CHESSLAB_LIGHTSYNC==='0'||process.env.CHESSLAB_IPR==='0')return;
 stopped=false;unsubscribe=onAnalysed(({gameId})=>{queued.add(gameId);});schedule();
},stop(){stopped=true;if(timer)clearTimeout(timer);timer=null;unsubscribe?.();unsubscribe=null;queued.clear();}} satisfies Feature;
