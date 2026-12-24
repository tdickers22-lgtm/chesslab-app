import {isEvidenceKey} from '../../server/model/evidenceKeys';
export interface TokenMetric{value:number|null;n:number;nGames?:number;thin?:boolean;asOf:string}
export type TokenEvidence=Record<string,TokenMetric>;
export function tokenProblems(s:string):string[]{const p:string[]=[];for(const m of s.matchAll(/\{\{ev:([^|}]+)\|([^}]+)\}\}/g)){if(!isEvidenceKey(m[1]))p.push(`unknown evidence key ${m[1]}`);if(!['int','pct1','per100','ratio2','n'].includes(m[2]))p.push(`unknown evidence format ${m[2]}`)}for(const m of s.matchAll(/\{\{#(lt|thin) ([^ }]+)[^}]*\}\}([\s\S]*?)\{\{\/\1\}\}/g)){if(!isEvidenceKey(m[2]))p.push(`unknown evidence key ${m[2]}`);if(m[1]==='lt'&&!m[3].includes('{{else}}'))p.push('comparison needs both branches')}return p}
export function renderEvidence(s:string,ev:TokenEvidence):string{
 const errors=tokenProblems(s);if(errors.length)throw Error(errors.join('; '));
 s=s.replace(/\{\{#lt ([^ }]+) (-?[\d.]+)\}\}([\s\S]*?)\{\{\/lt\}\}/g,(_,key,num,body)=>{const m=ev[key];if(!m||m.value===null)return 'Not enough analysed games yet.';const [a,b]=body.split('{{else}}');return m.value<Number(num)?a:b});
 s=s.replace(/\{\{#thin ([^ }]+)\}\}([\s\S]*?)\{\{\/thin\}\}/g,(_,key,body)=>{const[a,b='']=body.split('{{else}}');return !ev[key]||ev[key].thin?a:b});
 return s.replace(/\{\{ev:([^|}]+)\|([^}]+)\}\}/g,(_,key,fmt)=>{const m=ev[key];if(!m||m.value===null)return 'not available';const v=fmt==='n'?String(m.n):fmt==='int'?Math.round(m.value).toLocaleString('en'):fmt==='ratio2'?m.value.toFixed(2):m.value.toFixed(1)+(fmt==='pct1'?'%':'');return `${v} (as of ${m.asOf.slice(0,10)}, n = ${m.nGames??m.n}${m.thin?', small sample':''})`});
}
