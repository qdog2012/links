export function layoutChanges(positions,entities,includeUnchanged=false) {
  const byId=new Map(entities.map(n=>[n.id,n]));
  return Object.entries(positions).flatMap(([id,p])=>{
    const n=byId.get(id);if(!n)return [];
    const x=Number((p.x/.87).toFixed(6)),y=Number((p.y/.66).toFixed(6));
    return !includeUnchanged&&n.x===x&&n.y===y?[]:[{id,x,y,from:{x:n.x??null,y:n.y??null}}];
  });
}

// Each canvas owns a serial queue that survives React graph remounts.
export function createLayoutSaver({persist,onSaved=()=>{},onState=()=>{},delay=350}) {
  const groups=new Map();
  function group(context){if(!groups.has(context.key))groups.set(context.key,{context,pending:new Map(),running:null,timer:null});return groups.get(context.key);}
  function schedule(context,positions) {
    if(!positions.length)return;
    const g=group(context);
    g.error=null;
    for(const p of positions)g.pending.set(p.id,{...p,from:g.pending.get(p.id)?.from||p.from});
    clearTimeout(g.timer);onState(context,{kind:g.running?'saving':'pending'});
    g.timer=setTimeout(()=>flush(context.key),delay);
  }
  function flush(key) {
    const g=groups.get(key);if(!g)return Promise.resolve();
    clearTimeout(g.timer);g.timer=null;if(g.running)return g.running;
    if(!g.pending.size)return Promise.resolve();
    g.running=(async()=>{
      while(g.pending.size) {
        const batch=[...g.pending.values()];g.pending.clear();onState(g.context,{kind:'saving'});
        try {
          const records=await persist(g.context,batch);
          if(groups.get(key)!==g)return;
          for(const n of records){const next=g.pending.get(n.id);if(next)g.pending.set(n.id,{...next,from:{x:n.x,y:n.y}});}
          onSaved(g.context,records);
        } catch(error) {
          if(groups.get(key)!==g)return;
          g.error=error;
          for(const p of batch){const next=g.pending.get(p.id);g.pending.set(p.id,{...p,...next,from:p.from});}
          clearTimeout(g.timer);g.timer=null;onState(g.context,{kind:'error',error});return;
        }
      }
      clearTimeout(g.timer);g.timer=null;onState(g.context,{kind:'saved'});
    })().finally(()=>{g.running=null;});
    return g.running;
  }
  function discard(key){const g=groups.get(key);if(g&&!g.running){clearTimeout(g.timer);g.pending.clear();g.error=null;onState(g.context,{kind:'idle'});}}
  function clear(){
    for(const group of groups.values())clearTimeout(group.timer);
    groups.clear();
  }
  return {schedule,flush,clear,async flushAll(){for(const key of groups.keys())await flush(key);},hasPending(key){const selected=key?[groups.get(key)].filter(Boolean):[...groups.values()];return selected.some(g=>g.pending.size||g.running);},discard,discardUnauthorized(){for(const [key,g] of groups)if([401,403].includes(g.error?.status))discard(key);}};
}
