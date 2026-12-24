import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { DATA_DIR } from '../db/paths';
const finite=(x:unknown):x is number=>typeof x==='number'&&Number.isFinite(x);
export function readIpr(file=path.join(DATA_DIR,'ipr.db')):Record<string,any> {
 if(!fs.existsSync(file))return {available:false,reason:'No candidate-choice collection has been calibrated yet'};
 let db:Database.Database|undefined;
 try {
  db=new Database(file,{readonly:true,fileMustExist:true});db.pragma('busy_timeout = 1000');
  const row=db.prepare('SELECT json FROM ipr_reports WHERE id=1').get() as {json:string}|undefined;
  if(!row)return {available:false,reason:'Candidate choices exist, but held-out calibration has not succeeded'};
  const p=JSON.parse(row.json),v=p.validation;
  if(p.available!==true)return {available:false,reason:p.reason||'Calibration is unavailable',computedOn:p.computedOn,samples:p.samples,caveats:p.caveats};
  if(p.version!==1||!v?.passed||v.split!=='game-hash-70-30-v1'||v.trainGames<120||v.heldoutGames<50||v.selfGames<50||v.bootstrapSuccessful<20)return {available:false,reason:'Calibration sample or validation evidence is insufficient'};
  if(!['A','B'].includes(p.model)||!finite(p.calibration?.b)||p.calibration.b>=0||!p.global?.converged||!p.heldout?.valid)return {available:false,reason:'Model fit or held-out scale validation is invalid'};
  if(![p.rating,p.lo,p.hi].every(finite)||p.lo>=p.rating||p.hi<=p.rating||p.hi-p.lo>800||p.n!==50)return {available:false,reason:'Calibrated uncertainty is invalid or too wide'};
  const collected=(db.prepare('SELECT COUNT(*) n,MAX(end_time) newest FROM ipr_positions').get() as {n:number;newest:number});
  if(collected.n<p.positionCount||!finite(p.positionCount)||p.positionCount<1000)return {available:false,reason:'Collection no longer supports the stored calibration'};
  const asOf=Date.parse(p.asOf),computed=Date.parse(p.computedOn);
  if(!finite(asOf)||!finite(computed)||computed>Date.now()+60_000||Date.now()-computed>30*86400_000)return {available:false,reason:'Calibration date is missing, invalid or older than 30 days'};
  return {...p,stale:collected.n>p.positionCount,pendingPositions:Math.max(0,collected.n-p.positionCount)};
 }catch{return {available:false,reason:'IPR data is missing, incomplete or unreadable'};}
 finally{db?.close();}
}
const router=Router();router.get('/',(_req,res)=>{res.json(readIpr());});export default router;
