import {serialWriter} from './serial-writer.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {plan as semanticPlan} from './semantic-plan.mjs'

// Model cancellation seals this generation only. The grant's signal is
// independent, so an in-flight delivery can still be settled exactly once.
export async function generation({ctx,scope,projection,live,current,trace,dispatch,usage,complete,plan=semanticPlan}){
  const controller=new AbortController()
  const signal=AbortSignal.any([live,controller.signal])
  const timer=setTimeout(()=>freeze(new Fault('model_timeout')),Math.min(25000,Math.max(1,(scope.expires??Infinity)-performance.now())))
  const epoch=projection.view.epoch
  const batch=[]
  let stopped,internal,running=true
  function freeze(error){
    if(stopped)return
    stopped=error
    writer.discardPending()
    controller.abort(error)
  }
  function active(){
    current()
    check(projection.view.epoch===epoch,'stale_intent')
    if(stopped)throw stopped
  }
  const writer=serialWriter({signal:live,trace,fail:freeze,async step(goal){
    active()
    const changed=await dispatch(goal,active)
    if(changed||complete()){
      internal=changed?'expected_transition':'goal_met_early'
      if(!running)internal=changed?'expected_transition':'finish'
      freeze(new Fault(internal))
    }
  }})
  try{
    let terminal
    try{
      terminal=await plan({ctx,scope,projection,signal,trace,active,usage,fail:freeze,
        pause:()=>freeze(new Fault('planner_paused')),
        offer:g=>scope.transport==='stream'?writer.offer(g):batch.push(g)})
      running=false
      clearTimeout(timer)
      if(scope.transport==='shadow')return {reason:'shadow_only'}
      check(terminal!=='pause','planner_paused')
      for(const goal of batch){
        if(internal)break
        await writer.offer(goal)
      }
      await writer.drain()
    }catch(e){
      freeze(e)
    }
    await writer.close()
    current()
    if(stopped&&(!internal||stopped.message!==internal))throw stopped
    return {peak:writer.peak,end:internal??terminal}
  }finally{
    clearTimeout(timer)
    writer.discardPending()
    controller.abort()
    await writer.close()
  }
}
