import {digest} from './frame-id.mjs'

// Keep only digests in the loop detector. Each observation still receives
// a fresh backend capture and a fresh turn-local action token.
export function observationHistory(){
  const visits=new Map()
  let repeats=0
  function clear(){visits.clear();repeats=0}
  function record(op,args,result,ticket){
    const {data,state}=result
    if(state!=='paused'&&(op==='act_ui'||op==='open_app'||op==='wait_for')){
      clear()
      return
    }
    if(!data)return
    let key
    if(data.roots){
      if(data.partial)return
      key=digest(['roots',data.roots.map(({ref,...w})=>w)])
    }else if(op==='observe_ui'&&state==='observed'){
      if(ticket?.pageKey)key='page:'+ticket.pageKey
    }else if(ticket?.pageKey&&data.stateId===ticket.token&&!data.partial){
      const {stateId,...request}=args,{stateId:_,...value}=data
      key=digest([op,ticket.pageKey,request,value])
    }
    if(!key)return
    const count=(visits.get(key)??0)+1
    visits.set(key,count)
    const repeat=count>1
    if(repeat)repeats++
    return {key,repeat,exhausted:count>=3||repeats>=4}
  }
  return {record,clear}
}
