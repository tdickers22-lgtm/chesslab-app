import '../server/db/uri-env';
import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { Chess } from 'chess.js';
import { openImmutable } from '../server/db/immutable';
import { Engine, type SearchOpts } from '../server/engine/uci';
import { engineBinaryPath } from '../server/engine/binary';
import type { EngineEval } from '../shared/types';
import { F, type Choice } from '../server/model/ipr';
import { waitForBudget, checkpoint } from './lib/longjob';

export const IPR_VERSION = 1;
const hash=(s:string|Buffer)=>crypto.createHash('sha256').update(s).digest('hex');
export interface IprGame {id:string;end_time:number;color:string;user_rating:number;opp_rating:number;pgn:string;time_control:string;source?:string;selfWindow?:boolean;scale?:'chesscom'|'masters'}
export interface PositionTask {gameId:string;ply:number;fen:string;playedUci:string;role:'self'|'opponent'|'masters';rating:number;endTime:number;phase:string;clockBefore:number|null;legal:number;selfWindow:boolean;scale:string}
export interface EngineLike {evaluate(fen:string,opts:SearchOpts):Promise<EngineEval[]>;send(cmd:string):void;isReady():Promise<void>}
export function initializeIpr(db:Database.Database) {
 db.exec(`CREATE TABLE IF NOT EXISTS ipr_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
 CREATE TABLE IF NOT EXISTS ipr_games(id TEXT PRIMARY KEY,end_time INTEGER,color TEXT,user_rating REAL,opp_rating REAL,scale TEXT,self_window INTEGER,pgn_sha256 TEXT);
 CREATE TABLE IF NOT EXISTS ipr_positions(game_id TEXT,ply INTEGER,fen TEXT NOT NULL,played_uci TEXT,role TEXT,rating REAL,end_time INTEGER,phase TEXT,clock_before REAL,self_window INTEGER,scale TEXT,legal_count INTEGER,values_json TEXT NOT NULL,deltas_json TEXT NOT NULL,played_index INTEGER,omitted INTEGER,tail_delta REAL,depth INTEGER,threads INTEGER,multipv INTEGER,binary_sha256 TEXT,seconds REAL,PRIMARY KEY(game_id,ply));
 CREATE TABLE IF NOT EXISTS ipr_outcomes(game_id TEXT,ply INTEGER,status TEXT,reason TEXT,PRIMARY KEY(game_id,ply));
 CREATE TABLE IF NOT EXISTS ipr_reports(id INTEGER PRIMARY KEY CHECK(id=1),json TEXT NOT NULL);`);
}
export function putMeta(db:Database.Database,key:string,value:unknown){db.prepare('INSERT OR REPLACE INTO ipr_meta VALUES (?,?)').run(key,JSON.stringify(value));}
export function getMeta(db:Database.Database,key:string):any {const r=db.prepare('SELECT value FROM ipr_meta WHERE key=?').get(key) as {value:string}|undefined;return r?JSON.parse(r.value):null;}
export function assertOfflineInput(file:string) {
 const resolved=fs.realpathSync(file),live=path.join(os.homedir(),'chesslab/data/chesslab.db');
 for(const p of [live,process.env.CHESSLAB_LIVE_DB].filter(Boolean) as string[]) {
  if(fs.existsSync(p)){const a=fs.statSync(p),b=fs.statSync(resolved);if(fs.realpathSync(p)===resolved||(a.ino===b.ino&&a.dev===b.dev))throw Error('IPR CLI refuses the live database');}
 }
 return resolved;
}

export const heldOut=(id:string)=>parseInt(hash('ipr-split-v1:'+id).slice(0,8),16)%10>=7;
export function selectGames(db:Database.Database,opponents=400,self=200,limit=Infinity):IprGame[] {
 const recent=db.prepare("SELECT id,end_time,color,user_rating,opp_rating,pgn,time_control,source FROM games WHERE time_class='rapid' AND analyzed=1 AND source='chesscom' AND pgn IS NOT NULL ORDER BY end_time DESC,id LIMIT 2500").all() as IprGame[];
 const own=recent.slice(0,self),opps=[...recent].sort((a,b)=>hash('ipr-games:'+a.id).localeCompare(hash('ipr-games:'+b.id))).slice(0,opponents);
 const ownIds=new Set(own.map(g=>g.id));const all=[...new Map([...opps,...own].map(g=>[g.id,g])).values()].sort((a,b)=>hash('ipr-games:'+a.id).localeCompare(hash('ipr-games:'+b.id))).slice(0,limit);
 const selected=Number.isFinite(limit)?[...new Map([...own.slice(0,Math.ceil(limit/2)),...all].map(g=>[g.id,g])).values()].slice(0,limit):all;
 return selected.map(g=>({...g,selfWindow:ownIds.has(g.id),scale:'chesscom'}));
}
export function openingPrefixes(masters?:Database.Database):Set<string> {
 const book=new Set<string>();if(!masters)return book;
 for(const row of masters.prepare('SELECT san FROM moves ORDER BY game_id LIMIT 2000').all() as {san:string}[]) {

  const tokens=row.san.replace(/\d+\.(?:\.\.)?/g,' ').trim().split(/\s+/).filter(t=>!/^1-0|0-1|1\/2-1\/2|\*$/.test(t));
  for(let k=9;k<=Math.min(24,tokens.length);k++)book.add(tokens.slice(0,k).join(' '));
 }
 return book;
}
function clock(comment:string):number|null {const m=comment.match(/\[%clk\s+(\d+):(\d+):(\d+(?:\.\d+)?)\]/);return m?Number(m[1])*3600+Number(m[2])*60+Number(m[3]):null;}

export function tasksForGame(game:IprGame,book=new Set<string>(),perSide=6):PositionTask[] {
 const b=new Chess();b.loadPgn(game.pgn,{strict:false});const history=b.history({verbose:true});const comments=new Map(b.getComments().map(c=>[c.fen,c.comment]));
 const initial=/^(\d+)(?:\+\d+)?$/.exec(game.time_control||'');const times:Record<string,number|null>={w:initial?Number(initial[1]):null,b:initial?Number(initial[1]):null};
 const candidates:PositionTask[]=[];const prefix:string[]=[];
 for(let i=0;i<history.length;i++) {
  const m=history[i],ply=i+1,side=m.color;prefix.push(m.san);
  const beforeClock=times[side];const afterClock=clock(comments.get(m.after)||'');times[side]=afterClock;
  if(ply<9||book.has(prefix.join(' ')))continue;
  const position=new Chess(m.before),pieces=position.board().flat().filter(Boolean);
  const legal=position.moves().length;if(pieces.length<=5||legal<2)continue;
  const material=pieces.reduce((n,p)=>n+({p:0,n:3,b:3,r:5,q:9,k:0}[p!.type]),0);
  const player=game.color==='white'?'w':game.color==='black'?'b':game.color;
  if(player!=='w'&&player!=='b')throw Error('Unknown player colour '+game.color);
  const own=side===player,masters=game.scale==='masters';
  candidates.push({gameId:game.id,ply,fen:m.before,playedUci:m.from+m.to+(m.promotion||''),role:masters?'masters':own?'self':'opponent',rating:own?game.user_rating:game.opp_rating,endTime:game.end_time,phase:ply<=24?'opening':material<=20?'endgame':'middlegame',clockBefore:beforeClock,legal,selfWindow:!!game.selfWindow&&own,scale:game.scale||'chesscom'});
 }
 const out:PositionTask[]=[];
 for(const parity of [0,1])out.push(...candidates.filter(t=>t.ply%2===parity).sort((a,b)=>hash('ipr-position:'+game.id+':'+a.ply).localeCompare(hash('ipr-position:'+game.id+':'+b.ply))).slice(0,perSide));
 const own=out.filter(t=>t.role==='self'||t.ply%2===1&&t.role==='masters').sort((a,b)=>a.ply-b.ply),other=out.filter(t=>!own.includes(t)).sort((a,b)=>a.ply-b.ply);
 const balanced:PositionTask[]=[];for(let i=0;i<Math.max(own.length,other.length);i++){if(own[i])balanced.push(own[i]);if(other[i])balanced.push(other[i]);}return balanced;
}
export async function evaluateTask(engine:EngineLike,task:PositionTask) {
 const depth=12,multipv=Math.min(8,task.legal),started=Date.now();
 engine.send('setoption name Clear Hash');await engine.isReady();
 const top=await engine.evaluate(task.fen,{depth,multipv});
 if(top.length!==multipv||top.some(e=>e.depth<depth||e.cp===null||e.mate!==null))return {reason:'incomplete-depth-or-mate-score'};
 const legal=new Set(new Chess(task.fen).moves({verbose:true}).map(m=>m.lan));
 if(new Set(top.map(e=>e.bestMove)).size!==top.length||top.some(e=>!legal.has(e.bestMove)))return {reason:'invalid-candidate-support'};
 if(Math.abs(top[0].cp!/100)>3)return {reason:'best-value-outside-three-pawns'};
 let scored=[...top];
 if(!scored.some(e=>e.bestMove===task.playedUci)){
  engine.send('setoption name Clear Hash');await engine.isReady();
  const extra=await engine.evaluate(task.fen,{depth,multipv:1,searchmoves:[task.playedUci]});
  if(extra.length!==1||extra[0].depth<depth||extra[0].cp===null||extra[0].mate!==null||extra[0].bestMove!==task.playedUci)return {reason:'played-search-incomplete'};
  if(extra[0].cp!>top[0].cp!+25)return {reason:'root-ranking-unstable'};
  scored.push(extra[0]);
 }
 const best=Math.max(...scored.map(e=>e.cp!/100));if(Math.abs(best)>3)return {reason:'best-value-outside-three-pawns'};
 const values=scored.map(e=>({uci:e.bestMove,pawns:e.cp!/100,depth:e.depth}));
 const deltas=values.map(v=>Math.max(0,F(best)-F(v.pawns)));
 const omitted=task.legal-values.length;
 const tailDelta=Math.max(0,F(best)-F(Math.min(...top.map(e=>e.cp!/100))));
 return {values,deltas,played:values.findIndex(v=>v.uci===task.playedUci),omitted,tailDelta,seconds:(Date.now()-started)/1000,depth,multipv};
}
export function storeTask(db:Database.Database,task:PositionTask,result:Awaited<ReturnType<typeof evaluateTask>>,binarySha:string) {
 if('reason' in result){db.prepare('INSERT OR REPLACE INTO ipr_outcomes VALUES (?,?,?,?)').run(task.gameId,task.ply,'skipped',result.reason);return false;}
 const t=task,r=result;
 db.transaction(()=>{
  db.prepare(`INSERT OR REPLACE INTO ipr_positions VALUES (${Array(22).fill('?').join(',')})`).run(t.gameId,t.ply,t.fen,t.playedUci,t.role,t.rating,t.endTime,t.phase,t.clockBefore,t.selfWindow?1:0,t.scale,t.legal,JSON.stringify(r.values),JSON.stringify(r.deltas),r.played,r.omitted,r.tailDelta,12,1,r.multipv,binarySha,r.seconds);
  db.prepare('INSERT OR REPLACE INTO ipr_outcomes VALUES (?,?,?,?)').run(t.gameId,t.ply,'collected',null);
 })();return true;
}
export function databaseChoices(db:Database.Database) {
 return (db.prepare('SELECT * FROM ipr_positions ORDER BY end_time,game_id,ply').all() as any[]).map(p=>({...p,gameId:p.game_id,deltas:JSON.parse(p.deltas_json),played:p.played_index,omitted:p.omitted,tailDelta:p.tail_delta} as Choice & Record<string,any>));
}
function numeric(args:string[],name:string,fallback:number) {const i=args.indexOf(name);if(i<0)return fallback;const n=Number(args[i+1]);if(!Number.isInteger(n)||n<1)throw Error('Expected positive integer '+name);return n;}
export async function main(args=process.argv.slice(2)) {
 const get=(key:string,fallback:string)=>args.includes(key)?args[args.indexOf(key)+1]:fallback;
 const out=path.resolve(get('--out','.derived/ipr.db'));
 if(path.basename(out)!=='ipr.db')throw Error('IPR output must be named ipr.db');
 if(args.includes('--status')) {
  if(!fs.existsSync(out)){console.log(JSON.stringify({status:'not-started',available:false,reason:'no collection database'}));return;}
  const db=new Database(out,{readonly:true,fileMustExist:true});try{const p=getMeta(db,'progress')||{status:'unknown'};if(p.status==='running'){try{process.kill(p.pid,0);}catch{p.status='interrupted';}}console.log(JSON.stringify({...p,positions:(db.prepare('SELECT COUNT(*) n FROM ipr_positions').get() as any).n},null,2));}finally{db.close();}return;
 }
 const input=assertOfflineInput(get('--games-db','.fixtures/fresh/mining.db'));
 if(path.resolve(input)===out||fs.existsSync(out)&&fs.statSync(out).ino===fs.statSync(input).ino)throw Error('Output aliases input');
 const gamesDb=openImmutable(input);let masters:Database.Database|undefined;
 const mastersPath=get('--masters','.fixtures/masters.db');if(fs.existsSync(mastersPath))masters=openImmutable(assertOfflineInput(mastersPath));
 const opponents=numeric(args,'--games',400),own=numeric(args,'--own-games',200),limit=numeric(args,'--limit-games',Infinity),perSide=numeric(args,'--positions-per-side',6);
 const games=selectGames(gamesDb,opponents,own,limit),book=openingPrefixes(masters);gamesDb.close();

 const masterCount=numeric(args,'--master-games',40);
 if(masters && !args.includes('--no-masters')) {
  const rows=masters.prepare('SELECT g.*,m.san FROM games g JOIN moves m ON m.game_id=g.id WHERE g.white_elo>=2000 AND g.black_elo>=2000 AND g.engine=0 ORDER BY g.id LIMIT ?').all(masterCount) as any[];
  for(const g of rows)games.push({id:'masters:'+g.id,end_time:Date.parse(`${g.year||2000}-01-01`)/1000,color:'w',user_rating:g.white_elo,opp_rating:g.black_elo,pgn:g.san,time_control:'',scale:'masters'});
 }masters?.close();
 const tasks:PositionTask[]=[];const pgnFailures:any[]=[];const perGame:PositionTask[][]=[];
 for(const g of games)try{perGame.push(tasksForGame(g,book,perSide));}catch(e){pgnFailures.push({gameId:g.id,reason:String(e)});}

 for(let k=0;k<Math.max(0,...perGame.map(t=>t.length));k++)for(const group of perGame)if(group[k])tasks.push(group[k]);
 if(args.includes('--plan')){console.log(JSON.stringify({games:games.length,tasks:tasks.length,pgnFailures,depth:12,multipv:8,threads:1,estimatedSeconds:null,reason:'Use --estimate when compute is free to measure actual searches'},null,2));return;}
 fs.mkdirSync(path.dirname(out),{recursive:true});
 const lockModule=pathToFileURL(path.join(os.homedir(),'.claude/tools/browser/machine-lock.mjs')).href;
 const {acquireMachineLock}=await import(lockModule);
 const lock=await acquireMachineLock('chesslab-ipr',{waitMs:0});if(!lock.ok){console.log(JSON.stringify({status:'paused',reason:lock.reason}));return;}
 let engine:Engine|undefined,db:Database.Database|undefined,jobFd:number|undefined;
 const runLock=out+'.collect.lock';
 try {
  if(fs.existsSync(runLock)){const pid=Number(fs.readFileSync(runLock,'utf8'));if(!Number.isInteger(pid)||pid<=1)throw Error('Invalid collection lock '+runLock);try{process.kill(pid,0);throw Error('Collection is already running with pid '+pid);}catch(e){if((e as NodeJS.ErrnoException).code!=='ESRCH')throw e;fs.unlinkSync(runLock);}}
  jobFd=fs.openSync(runLock,'wx');fs.writeFileSync(jobFd,String(process.pid));
  db=new Database(out);initializeIpr(db);db.pragma('journal_mode = WAL');db.pragma('busy_timeout = 5000');
  const fingerprint=hash(JSON.stringify({input,size:fs.statSync(input).size,mtime:fs.statSync(input).mtimeMs,depth:12,multipv:8,perSide,version:IPR_VERSION}));
  const old=getMeta(db,'fingerprint');if(old&&old!==fingerprint)throw Error('Collection input/budget changed. Use a new --out database.');
  putMeta(db,'fingerprint',fingerprint);putMeta(db,'method',{version:IPR_VERSION,input,immutable:true,depth:12,multipv:8,threads:1,perSide,book:'first 8 plies plus masters fixture prefixes through ply 24',rankingBound:'conditional on finite-depth MultiPV ordering',pgnFailures});
  const insert=db.prepare('INSERT OR REPLACE INTO ipr_games VALUES (?,?,?,?,?,?,?,?)');for(const g of games)insert.run(g.id,g.end_time,g.color,g.user_rating,g.opp_rating,g.scale,g.selfWindow?1:0,hash(g.pgn));
  const done=db.prepare('SELECT 1 FROM ipr_outcomes WHERE game_id=? AND ply=?');const pending=tasks.filter(t=>!done.get(t.gameId,t.ply));
  const max=numeric(args,'--max-positions',args.includes('--estimate')?5:Infinity),started=Date.now();let attempted=0,collected=0;
  const binPath=engineBinaryPath();const binarySha=hash(fs.readFileSync(binPath));
  const progress=(status:string)=>{const p={status,version:1,pid:process.pid,totalTasks:tasks.length,completed:tasks.length-pending.length+attempted,remaining:pending.length-attempted,attempted,collected,asOf:new Date().toISOString(),input,fingerprint};putMeta(db!,'progress',p);checkpoint(out+'.progress.json',p);return p;};
  progress('running');
  for(const task of pending) {
   if(attempted>=max)break;
   await waitForBudget();if(!engine)engine=new Engine({Threads:1,Hash:64});
   const result=await evaluateTask(engine,task);if(storeTask(db,task,result,binarySha))collected++;attempted++;progress('running');
  }
  const p=progress(attempted===pending.length?'complete':'partial');
  const seconds=(Date.now()-started)/1000;
  console.log(JSON.stringify({...p,seconds,secondsPerAttempt:attempted?seconds/attempted:null,estimatedRemainingSeconds:attempted?seconds/attempted*p.remaining:null,pgnFailures},null,2));
 }catch(e){if(db){const p={...(getMeta(db,'progress')||{}),status:'interrupted',reason:String(e),asOf:new Date().toISOString()};putMeta(db,'progress',p);checkpoint(out+'.progress.json',p);}throw e;}finally{engine?.quit();db?.close();if(jobFd!==undefined){fs.closeSync(jobFd);fs.unlinkSync(runLock);}lock.release();}
}
if(process.argv[1]&&pathToFileURL(path.resolve(process.argv[1])).href===import.meta.url)main().catch(e=>{console.error(String(e));process.exitCode=1;});
