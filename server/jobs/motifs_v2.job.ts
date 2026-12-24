import type Database from 'better-sqlite3';
import { Chess } from 'chess.js';
import { classifyMistake } from '../analysis/motifs';
import { endgameTheme } from '../analysis/phase';
import { yieldTick, type Job, type Change } from './derived';
import { enabledThemes } from '../../shared/chess/detectors';
export default {id:'motifs',version:2,async *changes(db:Database.Database){
 if(!enabledThemes().length)throw Error('Motif benchmark has not enabled any detector');
 const rows=db.prepare('SELECT id,game_id,ply,fen,move_played,best_line,refute_line,motifs FROM mistakes').all() as any[];
 const ev=db.prepare('SELECT best_move FROM evals WHERE game_id=? AND ply=?');
 const card=db.prepare("SELECT id,data FROM srs_cards WHERE kind='mistake' AND ref=?");
 for(let i=0;i<rows.length;i++){
 const r=rows[i];let best:string[]=[],refute:string[]=[];try{best=JSON.parse(r.best_line||'[]');refute=JSON.parse(r.refute_line||'[]')}catch{continue}

 if(!refute.length){try{const c=new Chess(r.fen);const u=r.move_played;c.move({from:u.slice(0,2),to:u.slice(2,4),promotion:u[4]});const next=(ev.get(r.game_id,r.ply+1) as any)?.best_move;if(next)refute=[next]}catch{}}
 const tags=classifyMistake({fen:r.fen,played:r.move_played,bestLine:best,refuteLine:refute});const eg=endgameTheme(r.fen);if(eg)tags.push(eg);
 const after=JSON.stringify([...new Set(tags)]);if(after!==r.motifs){yield {table:'mistakes',id:r.id,column:'motifs',before:r.motifs,after} satisfies Change;
 const c=card.get(`${r.game_id}:${r.ply}`) as any;if(c){try{const d=JSON.parse(c.data);d.themes=[...new Set(tags.map(t=>t.replace(/^allowed:/,'')))];yield {table:'srs_cards',id:c.id,column:'data',before:c.data,after:JSON.stringify(d)} satisfies Change}catch{}}}
 if(i%25===0)await yieldTick();
 }
}} satisfies Job;
