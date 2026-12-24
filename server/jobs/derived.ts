import type Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
export interface Change{table:'mistakes'|'srs_cards'|'meta'|'games';id:number|string;column:string;before:unknown;after:unknown}

export interface Job{id:string;version:number;changes(db:Database.Database):AsyncGenerator<Change>;stale?(db:Database.Database,c:Change):boolean}
interface RecordFile{version:2;key:string;run:string;createdAt:string;changes:Change[]}
interface Entry{status?:'running'|'complete';at:string;undo:string;next?:number;count:number;changed?:number;run?:string}
export const yieldTick=()=>new Promise<void>(r=>setImmediate(r));
function registry(db:Database.Database):Record<string,Entry>{return JSON.parse((db.prepare("SELECT value FROM meta WHERE key='derived_jobs'").get()as{value:string}|undefined)?.value||'{}')}
function save(db:Database.Database,r:Record<string,Entry>){db.prepare("INSERT INTO meta(key,value) VALUES('derived_jobs',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(r))}
function ensureLedger(db:Database.Database){db.exec('CREATE TABLE IF NOT EXISTS derived_job_changes(job_key TEXT NOT NULL,run TEXT NOT NULL,idx INTEGER NOT NULL,PRIMARY KEY(job_key,run,idx))')}
function assertChange(c:Change){const ok:Record<string,string[]>={mistakes:['motifs','severity'],srs_cards:['data','ref','retired'],meta:['value'],games:['accuracy']};if(!ok[c.table]?.includes(c.column))throw Error('Invalid derived change')}
export async function applyJob(db:Database.Database,dir:string,job:Job,dry=false){
 const key=`${job.id}@${job.version}`;let all=registry(db),entry=all[key];
 if(entry&&entry.status!=='running'&&!dry)return{key,skipped:true,count:entry.count};
 let record:RecordFile;
 if(entry?.status==='running'&&!dry){record=JSON.parse(fs.readFileSync(entry.undo,'utf8'));if(record.key!==key||record.run!==entry.run)throw Error('Derived recovery log does not match pending job')}
 else{const changes:Change[]=[];let tick=Date.now();for await(const c of job.changes(db)){assertChange(c);changes.push(c);if(Date.now()-tick>25){await yieldTick();tick=Date.now()}}if(dry)return{key,count:changes.length,dry:true};const run=`${Date.now()}-${process.pid}`,backup=path.join(dir,'backups',`derived-${key.replace('@','-')}-${run}.json`);fs.mkdirSync(path.dirname(backup),{recursive:true});record={version:2,key,run,createdAt:new Date().toISOString(),changes};fs.writeFileSync(backup,JSON.stringify(record),{flag:'wx'});const fd=fs.openSync(backup,'r');try{fs.fsyncSync(fd)}finally{fs.closeSync(fd)}entry={status:'running',at:record.createdAt,undo:backup,next:0,count:changes.length,changed:0,run};all=registry(db);all[key]=entry;save(db,all)}
 ensureLedger(db);const insert=db.prepare('INSERT OR IGNORE INTO derived_job_changes VALUES(?,?,?)');
 for(let i=entry.next??0;i<record.changes.length;i+=100){const end=Math.min(i+100,record.changes.length);db.transaction(()=>{let changed=0;for(let j=i;j<end;j++){const c=record.changes[j];assertChange(c);if(job.stale?.(db,c))continue;const result=db.prepare(`UPDATE ${c.table} SET ${c.column}=? WHERE ${c.table==='meta'?'key':'id'}=? AND ${c.column} IS ?`).run(c.after,c.id,c.before);if(result.changes){insert.run(key,record.run,j);changed++}}entry.next=end;entry.changed=(entry.changed??0)+changed;const state=registry(db);state[key]=entry;save(db,state)})();await yieldTick()}
 entry.status='complete';const state=registry(db);state[key]=entry;save(db,state);return{key,count:entry.changed??0,planned:entry.count,undo:entry.undo};
}
export async function undoJob(db:Database.Database,file:string){
 const record=JSON.parse(fs.readFileSync(file,'utf8'))as RecordFile;ensureLedger(db);const indices=new Set((db.prepare('SELECT idx FROM derived_job_changes WHERE job_key=? AND run=?').all(record.key,record.run)as{idx:number}[]).map(r=>r.idx));let restored=0;
 db.transaction(()=>{for(let j=record.changes.length-1;j>=0;j--){if(!indices.has(j))continue;const c=record.changes[j];assertChange(c);restored+=db.prepare(`UPDATE ${c.table} SET ${c.column}=? WHERE ${c.table==='meta'?'key':'id'}=? AND ${c.column} IS ?`).run(c.before,c.id,c.after).changes}db.prepare('DELETE FROM derived_job_changes WHERE job_key=? AND run=?').run(record.key,record.run);const state=registry(db);if(state[record.key]?.undo===file){delete state[record.key];save(db,state)}})();return restored;
}
