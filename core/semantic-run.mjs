import {setTimeout as sleep} from 'node:timers/promises'
import {runKernel} from './run-kernel.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {binding,project} from './planner-view.mjs'
import {stable,transitionCheck} from './transitions.mjs'
import {plan} from './semantic-plan.mjs'
import {totals} from './controller.mjs'

export async function semanticRun(options){
  const {scope,ctx,signal,stats,trace,notify,rotate}=options
  const {items,transport}=scope
  const {current,live,close,fresh,dispatchOne}=runKernel(options)
  let baseline=scope.initial,latest,epoch=0,skipped=0,reason,waited=0,transition=false
  const start=performance.now(),previous=[],usages=[]
  const read=async()=>latest=await fresh(s=>stable(baseline,s.frame))
  const done=()=>items.filter(g=>binding(baseline,g).done)
  const complete=()=>done().length===items.length
  async function expect(goal){
    const end=performance.now()+Math.min(1500,4000-waited)
    const then=performance.now()
    while(performance.now()<end){
      await sleep(80,undefined,{signal:live})
      const sample=await fresh(s=>{
        if(binding(s.frame,goal).done)transitionCheck(baseline,s.frame,goal,items)
        else stable(baseline,s.frame)
      },live,{poll:true})
      if(binding(sample.frame,goal).done){
        baseline=sample.frame
        waited+=performance.now()-then
        stats.verified++
        return
      }
    }
    throw new Fault('wait_timeout')
  }
  async function dispatch(goal){
    current()
    check(goal.after.every(id=>done().some(g=>g.id===id)),'invalid_order')
    if(goal.op==='expect')await expect(goal)
    else{
      const sample=await read()
      const {node,done:already}=binding(sample.frame,goal)
      check(node&&!already,'target_changed')
      const action=goal.op==='set'?{action:'setText',ref:node.ref,text:goal.value}:{action:'press',ref:node.ref}
      const before=baseline
      latest=await dispatchOne(sample,action,next=>{
        transition=transitionCheck(before,next.frame,goal,items,next.reconciled)
        for(const g of items)if(binding(before,g).done)check(binding(next.frame,g).done,'goal_changed')
      },current,goal.op==='set'?undefined:goal)
      baseline=latest.frame
      if(transition)rotate()
    }
    previous.push([goal.op,'verified'])
  }
  try{
    await read()
    skipped=done().length
    stats.verified+=skipped
    while(!complete()){
      current()
      check(epoch<scope.rounds,'round_limit')
      const projection=project(baseline,scope,++epoch,stats,previous)
      const batch=[],controller=new AbortController()
      const timer=setTimeout(()=>controller.abort(new Fault('model_timeout')),25000)
      const round=AbortSignal.any([live,controller.signal])
      let terminal
      try{
        notify?.()
        trace.mark('requestStart')
        stats.modelRequests=epoch
        terminal=await plan({ctx,scope,projection,signal:round,trace,
          active:()=>{current();round.throwIfAborted()},offer:g=>batch.push(g),
          usage:u=>usages.push(u),fail:e=>controller.abort(e)})
      }finally{clearTimeout(timer);controller.abort()}
      if(transport==='shadow'){reason='shadow_only';break}
      check(terminal!=='pause','planner_paused')
      transition=false
      for(const g of batch){
        await dispatch(g)
        if(transition)break
      }
      if(!transition)check(complete(),'no_progress')
      await read()
    }
    if(!reason){
      await read()
      check(complete(),'incomplete_goal')
      trace.mark('finalVerify')
    }
  }catch(e){reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'}
  finally{close()}
  const state=stats.unknown?'unverified':reason==='cancelled'?'cancelled':reason?'paused':'verified'
  const usage=epoch&&usages.length===epoch?totals(usages):null
  return {state,latest:state==='verified'?latest:undefined,extra:{mode:'autonomous',transport,reason,
    verified:stats.verified,attempts:stats.attempts,unknown:stats.unknown,skipped,remainingGoals:items.length-stats.verified,
    rounds:epoch,modelRequests:epoch,usage,usageKnown:epoch?!!usage:null,times:{total:performance.now()-start}}}
}
