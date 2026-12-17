import {digest,identity} from './surface.mjs'

// Ignore ref numbering, clocks, OCR noise and new frame tokens. An ack alone
// does not establish progress. Returning to a seen state buys no extra time.
export function controlState(frame){
  return digest([identity(frame.root),frame.nodes.filter(n=>n.focus||n.selected||n.can.length)
    .map(n=>[n.role,n.identifier,n.label,n.value,n.focus,n.selected,n.can])])
}

const count=(map,key)=>{
  const next=(map.get(key)??0)+1
  map.set(key,next)
  return next
}

export function progressGuard(){
  const seen=new Set(),reads=new Map(),actions=new Map()
  let failures=0,idle=0,halted=false
  return {
    get halted(){return halted},
    record(state,request,effect,dispatched){
      if(halted||state==='cancelled')return halted
      if(effect&&!seen.has(effect)){
        seen.add(effect)
        failures=idle=0
        reads.clear()
        actions.clear()
        return false
      }
      idle++
      if(['changed','paused','unverified'].includes(state))failures++
      if(dispatched){
        // Interleaving observations with different pointer operations is normal.
        // Preserve both the failure count and the overall idle budget.
        reads.clear()
        if(count(actions,dispatched)>=3)halted=true
      }else if(request.op!=='act'){
        const key=digest([request.op,request.appHint,request.windowId,request.windowTitle,request.kind,
          request.query,request.offset,request.textOffset,request.vision,request.until])
        if(count(reads,key)>=5)halted=true
      }
      if(failures>=3||idle>=12)halted=true
      return halted
    }
  }
}
