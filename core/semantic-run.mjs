import {setTimeout as sleep} from 'node:timers/promises'
import {runKernel} from './run-kernel.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {binding,localSteps,project} from './planner-view.mjs'
import {stable,transitionCheck,lateReveal} from './transitions.mjs'
import {generation} from './generation.mjs'
import {totals} from './controller.mjs'

export async function semanticRun(options){
  const {scope,ctx,signal,stats,trace,notify,rotate}=options
  const {items,transport}=scope
  const local=transport==='local'
  const {current,live,close,fresh,dispatchOne,satisfied,evidence}=runKernel(options)
  let peak=0,stopReason,baseline=scope.initial,latest,epoch=0,skipped=0,reason,waited=0,transition=false
  const start=performance.now(),previous=[],usages=[]
  const read=async()=>latest=await fresh(s=>stable(baseline,s.frame))
  const done=()=>items.filter(g=>binding(baseline,g).done)
  const complete=(frame=baseline)=>items.every(g=>binding(frame,g).done)
  function checkWait(goal,frame){
    if(binding(frame,goal).done)transitionCheck(baseline,frame,goal,items)
    else stable(baseline,frame)
  }
  async function readRound(){
    // The next requested label may have appeared since the offer or while
    // rotating workers. Accept that exact addition and no other change.
    const first=local&&items.find(g=>!binding(baseline,g).done)
    if(first?.op!=='expect')return read()
    latest=await fresh(s=>checkWait(first,s.frame))
    baseline=latest.frame
  }
  async function expect(goal){
    const end=performance.now()+Math.min(1500,4000-waited)
    const then=performance.now()
    while(performance.now()<end){
      const sample=await fresh(s=>checkWait(goal,s.frame),live,{poll:true})
      if(binding(sample.frame,goal).done){
        baseline=sample.frame
        satisfied(goal)
        waited+=performance.now()-then
        stats.verified++
        return
      }
      await sleep(80,undefined,{signal:live})
    }
    throw new Fault('wait_timeout')
  }
  async function dispatch(goal,active,preflight){
    transition=false
    current()
    if(goal.after.length){
      const verified=done()
      check(goal.after.every(id=>verified.some(g=>g.id===id)),'invalid_order')
    }
    if(goal.op==='expect')await expect(goal)
    else{
      const sample=preflight??await read()
      const {node,done:already}=binding(sample.frame,goal)
      check(node&&!already,'target_changed')
      const action=goal.op==='set'?{action:'setText',ref:node.ref,text:goal.value}:{action:'press',ref:node.ref}
      const before=baseline
      latest=await dispatchOne(goal,sample,action,next=>{
        transition=transitionCheck(before,next.frame,goal,items,{recovered:next.reconciled,finalRead:true})
        for(const g of items)if(binding(before,g).done)check(binding(next.frame,g).done,'goal_changed')
      },()=>{if(!stats.unknown)active();else current()},goal.op==='set'?undefined:goal)
      baseline=latest.frame
      // A verified toggle can precede the UI mounting its options. Allow
      // one extra read only when no other requested opener is pending.
      if(options.adaptive&&!transition&&goal.op==='ensure'&&goal.value&&
        items.some(g=>g.op==='choose'&&binding(baseline,g).missing)&&
        !items.some(g=>g.op==='ensure'&&g.value&&!binding(baseline,g).done)){
        active()
        await sleep(240,undefined,{signal:live})
        active()
        latest=await fresh(s=>{transition=lateReveal(baseline,s.frame,goal,items)})
        check(transition,'no_progress')
        baseline=latest.frame
      }
      if(transition)rotate()
    }
    previous.push([goal.op,'verified'])
    return transition
  }
  try{
    await readRound()
    const initial=done()
    initial.forEach(satisfied)
    skipped=initial.length
    stats.verified+=skipped
    while(!complete()){
      current()
      check(epoch<scope.rounds,'round_limit')
      epoch++
      if(local){
        // The round starts with a fresh, validated observation. Planning
        // is synchronous, so this is also the first write's preflight.
        const steps=localSteps(latest.frame,items)
        check(steps.length,'no_progress')
        for(const goal of steps){
          if(await dispatch(goal,current,goal===steps[0]?latest:undefined))break
        }
        stopReason='finish'
      }else{
        const projection=project(baseline,scope,epoch,stats,previous)
        notify?.()
        trace.mark('requestStart')
        stats.modelRequests=epoch
        const round=await generation({ctx,scope,projection,live,current,trace,dispatch,complete,usage:u=>usages.push(u)})
        if(round.reason){reason=round.reason;break}
        peak=Math.max(peak,round.peak)
        stopReason=round.end
      }
      // A refresh is only useful for a new planning round. Completed runs
      // still require the independent final observation below.
      if(!complete()){
        check(transition,'no_progress')
        await readRound()
        done().forEach(satisfied)
      }
    }
    if(!reason){
      // If a show-only group first appears at final verification, rotate
      // and verify the entire new layout once more. Never click an option.
      const only=items.length===1&&items[0]
      if(!transition&&stats.attempts===1&&only?.op==='ensure'&&only.value){
        latest=await fresh(s=>{transition=lateReveal(baseline,s.frame,only,items,{finalRead:true})})
        if(transition){
          baseline=latest.frame
          rotate()
          await read()
        }
      }else await read()
      check(complete(latest.frame),'incomplete_goal')
      items.forEach(satisfied)
      // A newly revealed radio group can already have the requested value.
      skipped+=items.length-stats.verified
      stats.verified=items.length
      trace.mark('finalVerify')
    }
  }catch(e){reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'}
  finally{close()}
  const state=stats.unknown?'unverified':reason==='cancelled'?'cancelled':reason?'paused':'verified'
  const modelRequests=local?0:epoch
  const usage=modelRequests&&usages.length===modelRequests?totals(usages):null
  if(usage){
    for(const k of ['input','output','cacheRead','cacheWrite'])if(usages.some(u=>u[k]==null))usage[k]=null
    if(!usage.cost.total)usage.cost.total=null
  }
  if(reason&&!signal.aborted)options.guard.record('paused',{op:'run'})
  return {state,evidence:evidence(),latest:state==='verified'?latest:undefined,extra:{mode:'autonomous',transport,reason,
    peakQueue:peak,stopReason:reason??stopReason??'already_satisfied',verified:stats.verified,attempts:stats.attempts,unknown:stats.unknown,skipped,remainingGoals:items.length-stats.verified,
    rounds:epoch,modelRequests,usage,usageKnown:modelRequests?!!usage:null,times:{total:performance.now()-start}}}
}
