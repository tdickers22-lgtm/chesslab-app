const MODULES: Record<string, [string, number][]> = {
  'blunder-check': [['Check before moving',5],['Decide under pressure',5],["Find your opponent’s reply",5],['Calculate their resources',5]],
  'defending-worse-positions': [['Recognise tactical threats',5],['Find defensive resources',5],['Defend difficult positions',5],['Stay in the game',5]],
  'converting-won-positions': [['Reduce counterplay',5],['Convert material advantages',5],['Use your king and pawns',5],['Overcome resistance',5]],
  'calculation': [['Find forcing moves',5],['Calculate to a stable position',5],['Build your candidate tree',5],['Evaluate and double-check',5]],
  'attacking-the-king': [['Build an attack',5],['Attack different king positions',5],['Combine tactical ideas',5],['Keep the initiative',5]],
  'exchanges-and-prophylaxis': [['Evaluate your pieces',5],['Choose the right exchange',5],["Prevent your opponent’s plans",5],['Restrict and provoke',5]],
  'structures-and-plans': [['Understand pawn structures',5],['Play around weaknesses',5],['Choose plans in your openings',5],['Adapt your plan',5]],
  'pawn-endings-and-kings': [['King and pawn fundamentals',5],['Create and convert passed pawns',5]],
  'rook-endings-essentials': [['Essential rook positions',6],['Defend and simplify',6],['Activate your rook',5],['Convert practical advantages',5]],
  'rook-endings-more-pawns': [['Pawn majorities and passers',5],['Rook imbalances and transitions',5]],
  'minor-piece-and-queen-endings': [['Bishops and knights',5],['Fortresses and transitions',5],['Queen ending fundamentals',5],['Pawn races and promotion',5]],
  'tactics-from-your-games': [['Core tactical patterns',6],['Tactics in your positions',6],['Build pattern recognition',6],['Combine tactical patterns',6],['Mixed tactical decisions',5],['Review and consolidate',5]],
  'your-openings': [['Your White repertoire',6],['White sidelines and alternatives',6],['Your Black repertoire',6],['Black sidelines and structures',6],['Understand your repertoire',5],['Test and maintain your openings',5]],
};
export function lessonUrl(courseId:string,lessonId:string) {
  return `/courses/${encodeURIComponent(courseId)}/lessons/${encodeURIComponent(lessonId)}`;
}

export function courseModules<T extends {id:string;title:string}>(course:{id:string;lessons:T[];modules?:{id:string;title:string;lessons:string[]}[]},completed:string[]=[]) {
  const done=new Set(completed), modules:Array<{id:string;title:string;lessons:T[];done:number}>=[];
  if(Array.isArray(course.modules)&&course.modules.length) {
    const placed=new Set<string>();
    for(const m of course.modules) {
      const ids=new Set(Array.isArray(m?.lessons)?m.lessons:[]);
      const lessons=course.lessons.filter(l=>ids.has(l.id)&&!placed.has(l.id));
      for(const l of lessons)placed.add(l.id);
      if(lessons.length)modules.push({id:typeof m.id==='string'&&m.id?m.id:lessons[0].id,title:m.title||lessons[0].title,lessons,done:lessons.filter(l=>done.has(l.id)).length});
    }
    const rest=course.lessons.filter(l=>!placed.has(l.id));
    if(rest.length)modules.push({id:rest[0].id,title:modules.length?'More lessons':rest[0].title,lessons:rest,done:rest.filter(l=>done.has(l.id)).length});
    return modules;
  }
  let offset=0;
  const groups=MODULES[course.id] ?? [];
  for(const [title,count] of groups) {
    const lessons=course.lessons.slice(offset,offset+count);offset+=count;
    if(lessons.length)modules.push({id:lessons[0].id,title,lessons,done:lessons.filter(l=>done.has(l.id)).length});
  }
  while(offset<course.lessons.length) {
    const lessons=course.lessons.slice(offset,offset+8);offset+=8;
    modules.push({id:lessons[0].id,title:groups.length?'Further practice':lessons[0].title,lessons,done:lessons.filter(l=>done.has(l.id)).length});
  }
  return modules;
}
