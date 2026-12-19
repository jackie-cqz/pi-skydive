import {setTimeout as sleep} from 'node:timers/promises'

// A plan only sees read / execute. The lease, state id and native client
// are private to one window and one capability partition at a time.
import {processForWindow} from '../drivers/applications.mjs'
import {attachIdentity} from '../drivers/profiles.mjs'
import {executor} from './executor.mjs'
import {findShortcut} from './action.mjs'
import {indexFrame} from './anchors.mjs'
import {needsDrive,flowRoots} from './surface.mjs'
import {digest,identity} from './frame-id.mjs'
import {reconcile} from './recovery.mjs'
import {Fault,requireThat as check} from './policy.mjs'

export function taskPort({continuous=false,api,manager,task,query,config,signal,active,stats,trace,effects,insertions,windowId,expectedIdentity,read,dispatch}){
  let handle,partition,engine,root,process,live=signal,actionAllowed,delivered=0,reobserved=false,recoveredView=false
  let stage='entry',transitionOp,submittedQuery,primed,launched
  const timings={},started=performance.now()
  const expected=()=>digest(identity(root))
  const current=()=>{active();live.throwIfAborted()}
  const acquire=(writes,drive)=>manager.acquire({key:null,signal,flow:true,writes,drive,images:false,browser:true,trace,retain:false})
  // A new private worker may boot during activation, but receives no
  // window query or input until the signed activation result is checked.
  async function prime(activation){
    const [opened,ready]=await Promise.allSettled([activation,acquire(true,true)])
    if(ready.status==='rejected')throw ready.reason
    primed=ready.value
    if(opened.status==='rejected')throw opened.reason
    launched=opened.value.process
    return opened.value
  }
  const close=async()=>{
    const old=handle??primed
    primed=undefined
    handle=partition=engine=undefined
    await old?.close(false)
  }
  async function confirm(gate){
    current();gate()
    const latest=processForWindow(await api.runningApp(query,live),process.pid)
    check(latest.pid===process.pid&&latest.bundleId===process.bundleId&&
      latest.processStart===process.processStart,'target_changed')
    current();gate()
  }
  async function connect({visual=false,drive=false,writes=false,renew=false}={}){
    current()
    check(!writes&&!drive||config.general!=='shadow'&&!task.readOnly,'read_only')
    const key=digest([visual,drive,writes])
    if(!renew&&partition===key&&engine&&!(config.reuse==='off'&&delivered))return
    if(!primed)await close()
    current()
    const app=launched??await api.runningApp(query,live)
    launched=undefined
    const q={kind:'window',bundleId:app.bundleId,...(app.pid?{pid:app.pid}:{})}
    if(root)check(app.bundleId===root.bundleId,'target_changed')
    if(!root&&process)check(app.pid===process.pid&&app.bundleId===process.bundleId&&
      app.processStart===process.processStart,'target_changed')
    handle=primed??await acquire(writes,drive)
    primed=undefined
    current()
    const list=(await handle.invoke('find_roots',q,live)).result.details
    read()
    const roots=flowRoots(list,q)
    // A disappearing entry is not permission to pick another window.
    // One fresh read before the first write, still bound to the original PID,
    // process start, document and window. Never recover a delivery here.
    const launching=!root&&!windowId&&task.launch&&config.general!=='shadow'&&app.pid&&app.processStart
    if(!roots.length&&!list.hasMore&&(launching||root&&windowId)&&!reobserved&&!stats.attempts&&!stats.unknown){
      if(launching)process=app
      reobserved=true
      await close()
      await sleep(120,undefined,{signal:live})
      await confirm(current)
      return connect({visual,drive,writes,renew:true})
    }
    const windows=roots.filter(w=>w.available&&(!windowId||windowId===w.windowId))
    check(!list.hasMore&&windows.length<=1,'ambiguous_window')
    check(windows.length===1,roots.length===1?roots[0].reason??'window_unavailable':'window_unavailable')
    const w=windows[0]
    check(!task.windowTitle||task.windowTitle===w.title,'target_changed')
    process=processForWindow(app,w.pid)
    const profile=await api.verifiedProfile?.(process)
    attachIdentity(w,process,profile)
    check(w.processStart&&w.documentKey,'scope_required')
    if(expectedIdentity)check(digest(expectedIdentity)===digest(identity(w)),'target_changed')
    if(root)check(expected()===digest(identity(w)),'target_changed')
    root=w
    windowId=w.windowId
    const invoke=async(name,args)=>{
      current()
      if(name==='act_ui'){
        check(writes&&actionAllowed&&stats.unknown===1,'read_only')
        if(visual&&drive&&args.actions[0].action==='click'&&!args.actions[0].ref)
          args={...args,verifyPoint:true}
        delivered++
      }else read()
      if(visual&&task.kind==='media'&&name==='observe_ui'){
        args.footer=true
        if(continuous)args.mediaStage=stage
      }
      let out
      try{out=await handle.invoke(name,args,live)}
      catch(error){
        // Recover at most one interrupted observation under the original
        // identity. Never replay a dispatch or an unknown acknowledgement.
        // A continuous lease must recheck its live target before any input.
        if(!(error instanceof Fault)||name!=='observe_ui'||recoveredView)throw error
        const transient=['backend_error','observation_failed','capture_failed','visual_ocr_failed','visual_expired'].includes(error.message)
        const interrupted=args.footer&&['overlay_changed','window_uncertain'].includes(error.message)
        if(!interrupted&&!transient||writes&&!continuous&&(!actionAllowed||!stats.unknown))throw error
        recoveredView=true
        await close()
        await sleep(120,undefined,{signal:live})
        await confirm(current)
        stats.recoveredObservation=error.message
        return observe(live,{visual,renew:true})
      }
      current()
      if(continuous&&name==='act_ui'&&!out.blocked){
        const a=args.actions[0]
        if(a.action==='confirmSearch')submittedQuery=a.text
        stage=a.action==='visualType'?'echo':['confirmSearch','popup','play','resume'].includes(transitionOp)?'results':'entry'
      }
      if(continuous&&name==='observe_ui'){
        if(submittedQuery)out.frame.submittedQuery=submittedQuery
        if(timings[stage])timings.resampled=true
        timings[stage]=Math.round(performance.now()-started)
      }
      if(out.frame){
        attachIdentity(out.frame.root,process,profile)
        check(expected()===digest(identity(out.frame.root)),'target_changed')
        if(name==='observe_ui')await api.enrichControls?.(out.frame,live)
        if(config.index!==false)indexFrame(out.frame)
      }
      return out
    }
    const recover=async before=>{
      await close()
      current()
      return reconcile({before,manager,api,query,enrich:api.enrichControls,active:current,signal:live,trace,count:read})
    }
    engine=executor({invoke,root,visual,active:current,signal,insertions,effects,stats,trace,dispatch,recover,
      allow:(_,a)=>!!actionAllowed&&(drive===needsDrive(a.action)||continuous&&
        (['visualType','confirmSearch'].includes(a.action)||a.action==='keypress'&&
          transitionOp==='find'&&findShortcut(a.keys))),delay:continuous?65:api.delay})
    partition=key
    delivered=0
  }
  async function observe(s,options){
    live=s??signal
    await connect(continuous?{...options,visual:true,writes:true,drive:true}:options)
    current()
    return engine.observe()
  }
  async function execute(snapshot,action,validate,gate,transition){
    check(engine?.current===snapshot&&!stats.unknown&&!actionAllowed,'stale_state')
    await confirm(gate)
    transitionOp=transition?.op
    actionAllowed=true
    try{return await engine.executeOne(snapshot,action,validate,transition)}
    finally{actionAllowed=false;transitionOp=undefined}
  }
  return {observe,execute,close,confirm,prime,timings,owns:s=>engine?.current===s}
}
