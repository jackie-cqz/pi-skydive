import {Fault,requireThat as check} from './policy.mjs'
import {controlState} from './progress.mjs'
import {digest} from './frame-id.mjs'

export function runKernel({scope,ctx,active,signal,stats,observe,execute,guard,update}){
  // Per-goal evidence stays inside the live turn. Aggregate verified counts
  // also include fields already satisfied before the model was called.
  const outcomes=new Map()
  function satisfied(item){
    if(!outcomes.has(item))outcomes.set(item,'已满足，未写入')
  }
  const evidence=()=>scope.items.map(item=>[item.label,outcomes.get(item)??'未执行'])
  const stop=new AbortController()
  const timer=setTimeout(()=>stop.abort(new Fault('grant_expired')),Math.max(0,scope.expires-performance.now()))
  const live=AbortSignal.any([stop.signal,signal])
  const current=()=>{
    active()
    live.throwIfAborted()
    check(scope.model===ctx?.model,'model_changed')
    check(performance.now()<scope.expires,'grant_expired')
    check(!guard.halted,'no_progress')
  }
  const record=(state,effect,action)=>{
    check(!guard.record(state,{op:action?'act':'run',windowId:scope.initial.root.windowId},effect,action),'no_progress')
  }
  async function fresh(validate,s=live,{poll=false}={}){
    current()
    const snapshot=await observe(s)
    current()
    s.throwIfAborted()
    validate(snapshot)
    if(!poll)record('observed')
    return snapshot
  }
  async function dispatchOne(item,snapshot,action,validate,gate=current,transition,refresh){
    current();gate()
    check(stats.attempts<scope.writes,'write_limit')
    const attempts=stats.attempts
    let out
    try{
      out=await execute(snapshot,action,result=>{
        current();gate();validate(result)
      },gate,transition,refresh)
    }finally{
      if(stats.attempts>attempts)outcomes.set(item,'已尝试，未确认')
    }
    current();gate()
    check(out.state==='verified',out.extra.reason??'unverified_action')
    if(stats.attempts>attempts)outcomes.set(item,'写后已核验')
    else satisfied(item)
    record('verified',out.effect??controlState(out.next.frame),digest([action.action,action.ref,action.text]))
    update?.({content:[{type:'text',text:'已核验 '+stats.verified+' 项'}],details:{verified:stats.verified,attempts:stats.attempts}})
    return out.next
  }
  function close(){clearTimeout(timer);stop.abort()}
  return {live,current,fresh,dispatchOne,close,satisfied,evidence}
}

export function limitsFor(r,minimum=1){
  const limits=r.limits===undefined?{}:r.limits
  check(limits&&typeof limits==='object'&&!Array.isArray(limits)&&
    Object.keys(limits).every(k=>['writes','rounds'].includes(k)),'invalid_limits')
  const {writes=6,rounds=3}=limits
  check(Number.isInteger(writes)&&writes>=minimum&&writes<=6&&Number.isInteger(rounds)&&rounds>0&&rounds<=3,'invalid_limits')
  return {writes,rounds}
}

export function ticketRequest(r,ticket,config){
  check(config.plan==='auto'&&ticket.modes?.includes(r.mode)&&ticket.policy===config,'mode_disabled')
  check(r.windowId===ticket.identity[2]&&r.appHint===ticket.app&&
    Object.keys(r).every(k=>['version','op','appHint','frame','windowId','mode','limits'].includes(k)),'invalid_request')
  return {initial:ticket.frame,pageKey:ticket.pageKey,mode:r.mode,expires:ticket.expires,...limitsFor(r)}
}
