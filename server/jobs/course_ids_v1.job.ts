import fs from 'node:fs';
import path from 'node:path';
import type Database from 'better-sqlite3';
import type{Job,Change}from'./derived';
export function courseIdsJob(dir:string):Job{return{id:'course_ids',version:1,async *changes(db:Database.Database){
 const file=path.join(dir,'course_sources/course_map.json');if(!fs.existsSync(file))throw Error('Course migration map missing');const map=JSON.parse(fs.readFileSync(file,'utf8'));
 const rows=db.prepare("SELECT key,value FROM meta WHERE key IN ('course_progress','course_study_log')").all() as {key:string;value:string}[];
 for(const r of rows){let next:any=JSON.parse(r.value);if(r.key==='course_progress'){next={...next};for(const [key,to]of Object.entries(map.lessons) as [string,{courseId:string;lessonId:string}][]){const sep=key.indexOf(':');if(next[key.slice(0,sep)]?.includes(key.slice(sep+1)))next[to.courseId]=[...new Set([...(next[to.courseId]??[]),to.lessonId])]}}
 else next=next.map((x:any)=>{const dest=map.lessons[`${x.c}:${x.l}`];return dest?{...x,c:dest.courseId,l:dest.lessonId}:x});
 const after=JSON.stringify(next);if(after!==r.value)yield{table:'meta',id:r.key,column:'value',before:r.value,after} satisfies Change;
 }
 const cards=db.prepare("SELECT id,ref,data FROM srs_cards WHERE kind='lesson'").all() as {id:number;ref:string;data:string}[];
 const reserved=new Set(cards.map(c=>c.ref));
 for(const c of cards){const at=c.ref.indexOf(':');const old=c.ref.slice(0,at),course=map.courses[old];if(!course)continue;const ref=course+c.ref.slice(at);const conflict=ref!==c.ref&&reserved.has(ref);if(ref!==c.ref&&!conflict){reserved.add(ref);yield{table:'srs_cards',id:c.id,column:'ref',before:c.ref,after:ref}};try{const d=JSON.parse(c.data);d.courseId=course;if(conflict)d.courseMigration={preservedRef:c.ref,targetRef:ref,reason:'Kept separate to preserve review history.'};const after=JSON.stringify(d);if(after!==c.data)yield{table:'srs_cards',id:c.id,column:'data',before:c.data,after}}catch{}
 }
}}}
