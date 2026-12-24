import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {recordingFlagPath} from '../../server/engine/machine';
export interface JobProbes{load:()=>number;free:()=>number;recording:()=>boolean;engineBusy:()=>boolean;liveBusy:()=>Promise<boolean>}
export const defaultProbes:JobProbes={load:()=>os.loadavg()[0],free:()=>{const s=fs.statfsSync('.');return s.bavail*s.bsize},recording:()=>fs.existsSync(recordingFlagPath()),engineBusy:()=>{try{return execFileSync('ps',['-Ao','pid,ppid,%cpu,comm'],{encoding:'utf8'}).split('\n').some(l=>{const a=l.trim().split(/\s+/);return /stockfish/i.test(a.slice(3).join(' '))&&Number(a[1])!==process.pid&&Number(a[2])>=10})}catch{return true}},liveBusy:async()=>{try{const r=await fetch('http://127.0.0.1:4777/api/sync/status',{signal:AbortSignal.timeout(1500)});if(!r.ok)return false;const j=await r.json() as any;return j.running===true||j.analyzing===true}catch{return false}}};
export async function pauseReason(p=defaultProbes):Promise<string|null>{if(p.recording())return 'a recording';if(p.free()<10e9)return 'disk below 10 GB';if(p.load()>8)return 'machine load';if(p.engineBusy())return 'another engine is busy';if(await p.liveBusy())return 'live analysis';return null}
export async function waitForBudget(p=defaultProbes){let reason;while((reason=await pauseReason(p))!==null){console.log(`[paused] ${reason}`);await new Promise(r=>setTimeout(r,10000))}}
export function checkpoint(file:string,data:unknown){fs.mkdirSync(path.dirname(file),{recursive:true});fs.writeFileSync(file+'.tmp',JSON.stringify(data,null,2));fs.renameSync(file+'.tmp',file);fs.writeFileSync(file+'.heartbeat',new Date().toISOString())}
