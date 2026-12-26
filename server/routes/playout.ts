import{ENGINE_NAME}from'../../shared/where';
import{Router}from'express';
import{Chess}from'chess.js';
import{probeLocal}from'../tablebase/local';
import{sharedPool}from'../engine/pool';
import type{EngineEval}from'../../shared/types';
import type{TbResult}from'../tablebase/types';
const router=Router();
const score=(s:string)=>s==='win'?1:s==='loss'?-1:s==='unknown'?null:0;

export const ENGINE_MIN_DEPTH=8,ENGINE_MAX_DEPTH=18;
export interface EngineStepDeps{evaluate:(fen:string,depth:number)=>Promise<EngineEval|undefined>;probe:(fen:string)=>Promise<TbResult|null>}
export interface EngineStepResult{status:'continue'|'won'|'failed';fen:string;reply?:string;cp?:number;depth:number;source:'engine'|'tablebase';reason?:string}
const men=(fen:string)=>fen.split(' ')[0].replace(/[^a-zA-Z]/g,'').length;

const cpOf=(e:EngineEval)=>e.mate!==null&&e.mate!==undefined?(e.mate>0?100000-Math.abs(e.mate):-100000+Math.abs(e.mate)):(e.cp??0);

export function dropReason(his:number,minCp:number,depth:number):string{
 const who=`${ENGINE_NAME} at depth ${depth}`,need=(minCp/100).toFixed(1),one=(Math.abs(his)/100).toFixed(1);
 if(his<=-90000)return`${who} now sees a forced mate against you.`;
 if(one==='0.0')return`${who} now calls it level, and you need ${need} pawns in your favour.`;
 if(his<0)return`${who} now has you ${one} pawns behind, and you need ${need} in your favour.`;
 return`${who} now gives you ${one===need?(his/100).toFixed(2):one} pawns, below the ${need} in your favour you need.`;
}
export async function engineStep(fen:string,move:string,depth:number,minCp:number,deps:EngineStepDeps):Promise<EngineStepResult>{
 const c=new Chess(fen);if(c.isGameOver())throw new RangeError('This position has ended.');
 c.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
 if(c.isCheckmate())return{status:'won',fen:c.fen(),depth,source:'engine'};
 if(c.isDraw())return{status:'failed',fen:c.fen(),depth,source:'engine',reason:'The game ended in a draw.'};
 if(men(c.fen())<=5){const tb=await deps.probe(c.fen());const child=tb?score(tb.category):null;if(child!==null)return -child>0?{status:'won',fen:c.fen(),depth,source:'tablebase'}:{status:'failed',fen:c.fen(),depth,source:'tablebase',reason:'The tablebase says this is no longer a win.'}}
 const ev=await deps.evaluate(c.fen(),depth);if(!ev?.bestMove)throw new Error('The engine could not check this move.');
 const his=-cpOf(ev);
 if(his<minCp)return{status:'failed',fen:c.fen(),cp:his,depth,source:'engine',reason:dropReason(his,minCp,depth)};
 const reply=ev.bestMove;c.move({from:reply.slice(0,2),to:reply.slice(2,4),promotion:reply[4]});
 if(c.isCheckmate())return{status:'failed',fen:c.fen(),reply,cp:his,depth,source:'engine',reason:'You were mated.'};
 if(c.isDraw())return{status:'failed',fen:c.fen(),reply,cp:his,depth,source:'engine',reason:'The game ended in a draw.'};
 if(men(c.fen())<=5){const tb=await deps.probe(c.fen());const now=tb?score(tb.category):null;if(now!==null)return now>0?{status:'won',fen:c.fen(),reply,cp:his,depth,source:'tablebase'}:{status:'failed',fen:c.fen(),reply,cp:his,depth,source:'tablebase',reason:'The tablebase says this is no longer a win.'}}
 return{status:'continue',fen:c.fen(),reply,cp:his,depth,source:'engine'};
}
const liveDeps:EngineStepDeps={evaluate:async(fen,depth)=>(await sharedPool().with((e)=>e.evaluate(fen,{depth,multipv:1})))[0],probe:probeLocal};

router.post('/move',async(req,res)=>{const{fen,move,judge,depth,minCp}=req.body??{};if(typeof fen!=='string'||typeof move!=='string'||fen.length>100||!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(move)){res.status(400).json({error:'Choose a legal move.'});return}
 if(judge==='engine'){
  if(!Number.isInteger(depth)||depth<ENGINE_MIN_DEPTH||depth>ENGINE_MAX_DEPTH||!Number.isFinite(minCp)){res.status(400).json({error:`An engine playout needs a depth from ${ENGINE_MIN_DEPTH} to ${ENGINE_MAX_DEPTH} and a minimum score.`});return}
  try{res.json(await engineStep(fen,move,depth,Number(minCp),liveDeps))}
  catch(e){if(e instanceof RangeError){res.status(400).json({error:e.message});return}const msg=String((e as Error)?.message??'');if(/engine/.test(msg)){res.status(503).json({error:'The engine could not check this move. Please try again.'});return}res.status(400).json({error:'That move or position is not legal.'})}
  return;
 }
 try{const c=new Chess(fen);if(c.isGameOver()){res.status(400).json({error:'This position has ended.'});return}const before=await probeLocal(fen);if(!before){res.status(503).json({error:'The local tablebase cannot check this position.'});return}
 const goal=score(before.category);if(goal===null||goal<0){res.status(400).json({error:'Start from a tablebase win or draw.'});return}
 c.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
 if(c.isCheckmate()){res.json({fen:c.fen(),status:'won',source:'tablebase'});return}if(c.isDraw()){res.json({fen:c.fen(),status:goal===0?'drawn':'failed',source:'tablebase'});return}
 const after=await probeLocal(c.fen());if(!after){res.status(503).json({error:'The local tablebase is unavailable.'});return}const child=score(after.category);if(child===null){res.status(503).json({error:'The position could not be checked.'});return}if(-child<goal){res.json({fen:c.fen(),status:'failed',source:'tablebase',reason:'The move changed the tablebase result.'});return}
 const legal=after.moves.filter(m=>score(m.category)!==null);legal.sort((a,b)=>(score(a.category)??0)-(score(b.category)??0));const reply=legal[0]?.uci;
 if(reply)c.move({from:reply.slice(0,2),to:reply.slice(2,4),promotion:reply[4]});
 res.json({fen:c.fen(),reply,status:c.isCheckmate()?'failed':c.isDraw()?(goal===0?'drawn':'failed'):'continue',source:'tablebase'});
 }catch(e){res.status(400).json({error:'That move or position is not legal.'})}
});export default router;
