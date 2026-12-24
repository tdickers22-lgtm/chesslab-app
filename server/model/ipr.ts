export type ChoiceModel = 'A' | 'B';
export interface Choice {
  gameId: string;
  deltas: number[];
  played: number;

  omitted?: number;

  tailDelta?: number;
}
export interface Fit {
  model: ChoiceModel; s: number; c: number; logS: number; logC: number;
  n: number; games: number; nll: number; converged: boolean; reason?: string;
  covariance: number[][] | null; naiveCovariance: number[][] | null;
  seLogS: number | null; seLogC: number | null; gradient: number[]; iterations: number;
  maxTailMass: number; meanTailMass: number;
}
export const F = (z: number): number => Math.sign(z) * Math.log1p(Math.abs(z));
export const delta = (best: number, value: number): number => F(best) - F(value);
const clamp = (x:number,a:number,b:number)=>Math.max(a,Math.min(b,x));
function valid(deltas:number[],s:number,c:number) {
 if(!deltas.length||!deltas.every(d=>Number.isFinite(d)&&d>=0)||!Number.isFinite(s)||!Number.isFinite(c)||s<=0||c<=0)throw Error('Invalid choice parameters');
}

export function logProbabilities(model:ChoiceModel,deltas:number[],s:number,c:number):number[] {
 valid(deltas,s,c);
 const t=deltas.map(d=>Math.min(1e8,Math.pow(d/s,c)));
 if(model==='A') {
  const max=-Math.min(...t),sum=t.reduce((n,x)=>n+Math.exp(-x-max),0);
  return t.map(x=>-x-max-Math.log(sum));
 }
 const h=t.map(x=>Math.exp(Math.min(700,x)));
 let lo=0,hi=Math.log(deltas.length)+1;

 for(let i=0;i<64;i++){const q=(lo+hi)/2;const sum=h.reduce((n,x)=>n+Math.exp(-q*x),0);if(sum>1)lo=q;else hi=q;}
 const q=(lo+hi)/2;
 return h.map(x=>Math.max(-1e8,-q*x));
}
export function probabilities(model:ChoiceModel,deltas:number[],s:number,c:number):number[]{return logProbabilities(model,deltas,s,c).map(Math.exp);}

export function truncation(model:ChoiceModel,row:Choice,s:number,c:number) {
 const omitted=row.omitted||0;
 if(!Number.isInteger(omitted)||omitted<0)throw Error('Invalid omitted count');
 if(omitted && (!Number.isFinite(row.tailDelta)||row.tailDelta!<0))throw Error('Missing tail bound');
 const complete=omitted?[...row.deltas,...Array(omitted).fill(row.tailDelta)]:row.deltas;
 const lowerLogs=logProbabilities(model,complete,s,c).slice(0,row.deltas.length);
 const upperLogs=logProbabilities(model,row.deltas,s,c);
 const mass=omitted?probabilities(model,complete,s,c).slice(row.deltas.length).reduce((a,b)=>a+b,0):0;
 return {mass,lowerLogs,upperLogs,maxLogError:Math.max(...upperLogs.map((x,i)=>x-lowerLogs[i]))};
}
export function loss(model:ChoiceModel,rows:Choice[],logS:number,logC:number,tail:'upper'|'zero'='upper'):number {
 const s=Math.exp(logS),c=Math.exp(logC);let total=0;
 for(const row of rows) {
  if(!Number.isInteger(row.played)||row.played<0||row.played>=row.deltas.length)throw Error('Invalid played index');
  const ds=tail==='upper' && row.omitted?[...row.deltas,...Array(row.omitted).fill(row.tailDelta)]:row.deltas;
  total-=logProbabilities(model,ds,s,c)[row.played];
 }
 return total;
}
type Matrix=number[][];
const identity=(n:number):Matrix=>Array.from({length:n},(_,i)=>Array.from({length:n},(_,j)=>i===j?1:0));
const dot=(a:number[],b:number[])=>a.reduce((s,x,i)=>s+x*b[i],0);
const mv=(m:Matrix,v:number[])=>m.map(r=>dot(r,v));
const mm=(a:Matrix,b:Matrix)=>a.map(r=>b[0].map((_,j)=>r.reduce((s,x,k)=>s+x*b[k][j],0)));
function inverse(m:Matrix):Matrix|null {
 if(m.length===1)return m[0][0]>1e-9?[[1/m[0][0]]]:null;
 const [[a,b],[c,d]]=m,det=a*d-b*c;
 if(!(a>0&&d>0&&det>1e-10))return null;
 return [[d/det,-b/det],[-c/det,a/det]];
}
function grad(f:(x:number[])=>number,x:number[]):number[]{
 return x.map((_,i)=>{const h=1e-4,lo=[...x],hi=[...x];lo[i]-=h;hi[i]+=h;return(f(hi)-f(lo))/(2*h);});
}
function hessian(f:(x:number[])=>number,x:number[]):Matrix {
 const h=1e-3,fx=f(x);
 return x.map((_,i)=>x.map((_,j)=>{
  if(i===j){const a=[...x],b=[...x];a[i]+=h;b[i]-=h;return(f(a)-2*fx+f(b))/(h*h);}
  const a=[...x],b=[...x],c=[...x],d=[...x];a[i]+=h;a[j]+=h;b[i]+=h;b[j]-=h;c[i]-=h;c[j]+=h;d[i]-=h;d[j]-=h;
  return(f(a)-f(b)-f(c)+f(d))/(4*h*h);
 }));
}
export interface FitOptions { fixedC?:number; initial?:[number,number]; maxIterations?:number; tail?:'upper'|'zero' }

export function fitChoice(model:ChoiceModel,rows:Choice[],opts:FitOptions={}):Fit {
 const dims=opts.fixedC===undefined?2:1;
 if(!rows.length)throw Error('No choices');
 const objective=(x:number[],sample=rows)=>loss(model,sample,x[0],dims===2?x[1]:Math.log(opts.fixedC!),opts.tail);
 const f=(x:number[])=>objective(x)/rows.length;
 let x=[Math.log(opts.initial?.[0]??0.35),...(dims===2?[Math.log(opts.initial?.[1]??1)]:[])];
 const bounds=[[-6,4],[-2.3,2.3]];let H=identity(dims),g=grad(f,x),iterations=0,converged=false;
 for(;iterations<(opts.maxIterations??100);iterations++) {
  if(Math.max(...g.map(Math.abs))<2e-5){converged=true;break;}
  let direction=mv(H,g).map(v=>-v);if(dot(direction,g)>=0){H=identity(dims);direction=g.map(v=>-v);}
  const before=f(x);let alpha=1,next=x;
  for(let ls=0;ls<30;ls++){
   const trial=x.map((v,i)=>clamp(v+alpha*direction[i],bounds[i][0],bounds[i][1]));
   if(f(trial)<=before+1e-4*dot(g,trial.map((v,i)=>v-x[i]))){next=trial;break;}alpha*=0.5;
  }
  const ng=grad(f,next),step=next.map((v,i)=>v-x[i]),y=ng.map((v,i)=>v-g[i]),ys=dot(y,step);
  if(Math.max(...step.map(Math.abs))<1e-9)break;
  if(ys>1e-10){const rho=1/ys,I=identity(dims);const left=I.map((r,i)=>r.map((v,j)=>v-rho*step[i]*y[j]));const right=I.map((r,i)=>r.map((v,j)=>v-rho*y[i]*step[j]));H=mm(mm(left,H),right).map((r,i)=>r.map((v,j)=>v+rho*step[i]*step[j]));}
  else H=identity(dims);
  x=next;g=ng;
 }
 const clusters=new Map<string,Choice[]>();for(const row of rows){const c=clusters.get(row.gameId)||[];c.push(row);clusters.set(row.gameId,c);}
 const bread=inverse(hessian(x=>objective(x),x));let covariance:Matrix|null=null;
 if(bread&&clusters.size>dims+1&&rows.length>dims){
  const meat=Array.from({length:dims},()=>Array(dims).fill(0));
  for(const rs of clusters.values()){const score=grad(x=>objective(x,rs),x);for(let i=0;i<dims;i++)for(let j=0;j<dims;j++)meat[i][j]+=score[i]*score[j];}
  const correction=clusters.size/(clusters.size-1)*(rows.length-1)/(rows.length-dims);
  covariance=mm(mm(bread,meat),bread).map(r=>r.map(v=>v*correction));
  if(covariance.some((r,i)=>!Number.isFinite(r[i])||r[i]<=0))covariance=null;
 }
 const boundary=x.some((v,i)=>v<=bounds[i][0]+1e-3||v>=bounds[i][1]-1e-3);
 if(boundary)converged=false;
 const s=Math.exp(x[0]),c=dims===2?Math.exp(x[1]):opts.fixedC!;
 const masses=rows.map(row=>truncation(model,row,s,c).mass);
 return {model,s,c,logS:x[0],logC:Math.log(c),n:rows.length,games:clusters.size,nll:objective(x),converged,reason:boundary?'boundary optimum':converged?undefined:'optimizer did not converge',covariance,naiveCovariance:bread,seLogS:covariance?Math.sqrt(covariance[0][0]):null,seLogC:dims===2&&covariance?Math.sqrt(covariance[1][1]):null,gradient:g,iterations,maxTailMass:Math.max(...masses),meanTailMass:masses.reduce((a,b)=>a+b,0)/masses.length};
}
export function seeded(seed:number){let state=seed>>>0;return()=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return state/4294967296;};}

export function bootstrapGames(model:ChoiceModel,rows:Choice[],opts:FitOptions={},replicates=40,seed=1) {
 const grouped=new Map<string,Choice[]>();for(const row of rows){const rs=grouped.get(row.gameId)||[];rs.push(row);grouped.set(row.gameId,rs);}
 const groups=[...grouped.values()],random=seeded(seed),estimates:number[]=[];
 for(let b=0;b<replicates;b++){
  const sample:Choice[]=[];for(let k=0;k<groups.length;k++)for(const row of groups[Math.floor(random()*groups.length)])sample.push({...row,gameId:String(k)});
  const fit=fitChoice(model,sample,opts);if(fit.converged)estimates.push(fit.logS);
 }
 const mean=estimates.reduce((a,b)=>a+b,0)/estimates.length;
 return {replicates,successful:estimates.length,se:estimates.length>1?Math.sqrt(estimates.reduce((n,x)=>n+(x-mean)**2,0)/(estimates.length-1)):null,logS:estimates};
}
export interface CalibrationPoint {logS:number; rating:number; variance:number; games:number}
export interface Calibration {a:number;b:number;covariance:number[][];residualVariance:number;points:number;ratingMin:number;ratingMax:number;logSMin:number;logSMax:number}

export function fitCalibration(points:CalibrationPoint[]):Calibration|null {
 if(points.length<4||points.some(p=>!Number.isFinite(p.logS)||!Number.isFinite(p.rating)||!(p.variance>0)))return null;
 const weights=points.map(p=>1/Math.max(25**2,p.variance));
 const sw=weights.reduce((a,b)=>a+b,0),mx=dot(weights,points.map(p=>p.logS))/sw,my=dot(weights,points.map(p=>p.rating))/sw;
 const xx=points.reduce((n,p,i)=>n+weights[i]*(p.logS-mx)**2,0);if(xx<1e-8)return null;
 const b=points.reduce((n,p,i)=>n+weights[i]*(p.logS-mx)*(p.rating-my),0)/xx,a=my-b*mx;
 if(!(b<0)||!Number.isFinite(a)||!Number.isFinite(b))return null;
 const bread=inverse([[sw,dot(weights,points.map(p=>p.logS))],[dot(weights,points.map(p=>p.logS)),dot(weights,points.map(p=>p.logS**2))]]);if(!bread)return null;
 const meat=[[0,0],[0,0]];let rss=0;
 points.forEach((p,i)=>{const e=p.rating-a-b*p.logS;rss+=e*e;const z=weights[i]*e;meat[0][0]+=z*z;meat[0][1]+=z*z*p.logS;meat[1][0]+=z*z*p.logS;meat[1][1]+=z*z*p.logS*p.logS;});
 const covariance=mm(mm(bread,meat),bread).map(r=>r.map(v=>v*points.length/(points.length-2)));
 return {a,b,covariance,residualVariance:Math.max(25**2,rss/(points.length-2)),points:points.length,ratingMin:Math.min(...points.map(p=>p.rating)),ratingMax:Math.max(...points.map(p=>p.rating)),logSMin:Math.min(...points.map(p=>p.logS)),logSMax:Math.max(...points.map(p=>p.logS))};
}
export function ratingBand(logS:number,variance:number,cal:Calibration,extraVariance=0) {
 const rating=cal.a+cal.b*logS;
 const coefficientVariance=cal.covariance[0][0]+2*logS*cal.covariance[0][1]+logS*logS*cal.covariance[1][1];
 const v=cal.b**2*variance+coefficientVariance+cal.residualVariance+extraVariance;
 if(!Number.isFinite(rating)||!(v>0)||!Number.isFinite(v)||!(cal.b<0))return null;
 const se=Math.sqrt(v);return {rating,lo:rating-1.64485362695147*se,hi:rating+1.64485362695147*se,se};
}
