import {requireThat as check} from './policy.mjs'
import {taskLimits} from './task-scope.mjs'
import {taskPort} from './task-port.mjs'
import {taskRoute} from './task-router.mjs'
import {generalRun} from './general-run.mjs'
import {runTask} from './run-task.mjs'
import {semanticRun} from './semantic-run.mjs'

export async function executeTask(options){
  const {api,task,query,config,manager,signal,active,stats,trace,ctx,r}=options
  const timer=AbortSignal.timeout(Math.max(1,Math.ceil(trace.start+30000-performance.now())))
  const live=AbortSignal.any([signal,timer])
  const current=()=>{active();check(!timer.aborted,'grant_expired')}
  const continuous=!!(config.continuousMedia&&config.general==='batch'&&task.kind==='media'&&
    task.scope==='normal'&&!task.readOnly&&!r.windowId&&config.reuse!=='off')
  const port=taskPort({...options,continuous,signal:live,active:current,windowId:r.windowId})
  try{
    current()
    if(task.launch&&config.general!=='shadow'){
      taskLimits(r,1,task.kind==='media')
      check(!r.windowId,'invalid_request')
      await manager.close()
      current()
      const activation=api.openNamedApp({name:task.app,query,bundleId:options.bundleId},{signal:live,reopenTokens:options.reopenTokens})
      const result=await (continuous?port.prime(activation):activation)
      check(result.state==='app_active',result.reason??'window_unavailable')
      check(result.visibleWindow!==false,'window_unavailable')
      current()
    }
    const first=await port.observe(live,{visual:task.kind==='media'})
    const result=taskRoute(task,first.frame,ctx,config,r,trace.start)
    if(result.kind!=='match')return {state:'paused',extra:{route:result.kind,reason:result.reason}}
    const {scope,route}=result
    const base={...options,scope,continuous,port,first,signal:live,active:current}
    if(route==='general'){
      const out=await generalRun(base)
      if(!stats.attempts&&!stats.unknown&&!task.launch){
        const reason=out.extra.reason
        if(reason?.startsWith('ambiguous'))out.extra.route='ambiguous'
        else if(['missing_model','no_entry','unsupported','selection_unsupported','path_required'].includes(reason))
          out.extra.route='handoff'
      }
      return out
    }
    let renew=false
    const run=route==='direct'?runTask:semanticRun
    const out=await run({...base,rotate:()=>{renew=true},adaptive:!config.fixedReadback,
      observe:s=>{
        const opts={writes:!scope.readOnly&&(route!=='direct'||scope.items.some(i=>!i.done)),renew}
        renew=false
        return port.observe(s,opts)
      },execute:port.execute})
    out.extra.route=route
    out.extra.verifiedGoals=out.extra.verified
    out.extra.verifiedActions=stats.attempts-stats.unknown
    out.extra.canReplay=false
    return out
  }finally{await port.close()}
}
