import {setTimeout as sleep} from 'node:timers/promises'

// A plan only sees read / execute. The lease, state id and native client
// are private to one window and one capability partition at a time.
import {windowChoice,explicitWindow} from './window-choice.mjs'
import {processForWindow} from '../drivers/applications.mjs'
import {attachIdentity} from '../drivers/profiles.mjs'
import {executor} from './executor.mjs'
import {nativeChange} from './native-view.mjs'
import {findShortcut} from './action.mjs'
import {indexFrame} from './anchors.mjs'
import {needsDrive,flowRoots} from './surface.mjs'
import {digest,identity} from './frame-id.mjs'
import {reconcile} from './recovery.mjs'
import {Fault,requireThat as check} from './policy.mjs'

export function taskPort({continuous=false,native=false,images=false,api,manager,task,query,config,signal,active,stats,trace,effects,insertions,windowId,expectedIdentity,read,dispatch}){
  let resolution,handle,partition,engine,root,process,live=signal,actionAllowed,delivered=0,emptyReads=0,recoveredView=false
  let stage='entry',transitionOp,submittedQuery,primed,launched
  const timings={},started=performance.now()
  const expected=()=>digest(identity(root))
  const current=()=>{active();live.throwIfAborted()}
  const acquire=(writes,drive,app)=>manager.acquire({key:null,signal,flow:true,writes,drive,images,native,browser:true,trace,retain:false,
    ...(native?{process:app,kind:task.rootKind,root,reuse:config.reuse}:{})})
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
  const close=async(retain=false)=>{
    const old=handle??primed
    primed=undefined
    handle=partition=engine=undefined
    await old?.close(native&&retain)
  }
  async function confirm(gate){
    current();gate()
    const latest=processForWindow(await api.runningApp(query,live),process.pid)
    check(latest.pid===process.pid&&latest.bundleId===process.bundleId&&
      latest.processStart===process.processStart,'target_changed')
    if(resolution==='focus')check(latest.front,'focus_changed')
    current();gate()
  }
  async function connect({visual=false,drive=false,writes=false,renew=false,transport=false,icons=false,pointCheck=false}={}){
    current()
    check(!writes&&!drive||config.general!=='shadow'&&!task.readOnly,'read_only')
    const key=digest([visual,drive,writes,transport,icons,pointCheck])
    if(!renew&&resolution!=='focus'&&partition===key&&engine&&!(config.reuse==='off'&&(delivered||native))){
      if(native)await confirm(current)
      return
    }
    if(!primed)await close(native&&!renew)
    current()
    const app=launched??await api.runningApp(query,live)
    launched=undefined
    const q={kind:native?task.rootKind:'window',bundleId:app.bundleId,...(app.pid?{pid:app.pid}:{})}
    if(root)check(app.bundleId===root.bundleId,'target_changed')
    if(!root&&process){
      const instance=processForWindow(app,process.pid)
      check(instance.pid===process.pid&&instance.bundleId===process.bundleId&&
        instance.processStart===process.processStart,'target_changed')
    }
    handle=primed??await acquire(writes,drive,app)
    primed=undefined
    current()
    const list=(await handle.invoke('find_roots',q,live)).result.details
    read()
    const roots=flowRoots(list,q)
    // A disappearing entry is not permission to pick another window.
    // Re-enumerate before the first write, still bound to the original PID,
    // process start, document and window. Never recover a delivery here.
    const launching=!root&&!windowId&&task.launch&&config.general!=='shadow'&&app.pid&&app.processStart
    // A previously listed, explicitly bound window may disappear for one
    // enumeration. Never substitute another window or retry a partial list.
    const listed=native&&!root&&windowId&&expectedIdentity&&expectedIdentity[2]===windowId
    // Activation may lead AX publication by more than one poll. Only a
    // fresh launch without an existing window binding gets the longer wait.
    const initial=native&&!root&&!windowId&&app.pid&&app.processStart
    const emptyLimit=launching?2:1
    if(!roots.length&&!list.hasMore&&(initial||launching||root&&windowId||listed)&&emptyReads<emptyLimit&&!stats.attempts&&!stats.unknown){
      if(listed){
        const [bundleId,pid,,,,start]=expectedIdentity
        process=processForWindow(app,pid)
        check(start&&process.pid===pid&&process.bundleId===bundleId&&process.processStart===start,'target_changed')
      }
      if(launching||initial)process??=app
      timings.windowRetries=++emptyReads
      await close()
      await sleep(emptyReads===1?120:320,undefined,{signal:live})
      await confirm(current)
      return connect({visual,drive,writes,transport,icons,pointCheck,renew:true})
    }
    let windows=roots.filter(w=>w.available&&(!windowId||windowId===w.windowId))
    check(!list.hasMore,'ambiguous_window')
    if(native&&q.kind==='window'&&task.userText&&roots.length){
      const choice=windowChoice(roots,task.userText,w=>processForWindow(app,w.pid).front)
      if(resolution){
        // A previously chosen document may not be silently replaced by
        // a different focused window or another copy with the same title.
        check(choice?.via===resolution&&choice.root.windowId===windowId,
          resolution==='focus'?'focus_changed':'target_changed')
      }else if(windowId){
        if(choice)check(choice.root.windowId===windowId,'target_changed')
        else check(!explicitWindow(task.userText),'target_changed')
        resolution=choice?.via
      }else if(roots.length>1||explicitWindow(task.userText)){
        if(!choice){
          task.candidates?.(roots,app)
          throw new Fault('ambiguous_window')
        }
        windows=[choice.root]
        resolution=choice.via
      }
    }
    check(windows.length<=1,'ambiguous_window')
    check(windows.length===1,roots.length===1?roots[0].reason??'window_unavailable':'window_unavailable')
    const w=windows[0]
    check(!task.windowTitle||task.windowTitle===w.title,'target_changed')
    process=processForWindow(app,w.pid)
    const profile=await api.verifiedProfile?.(process)
    attachIdentity(w,process,profile)
    check(w.processStart&&(w.documentKey||native),'scope_required')
    if(expectedIdentity)check(digest(expectedIdentity)===digest(identity(w)),'target_changed')
    if(root)check(expected()===digest(identity(w)),'target_changed')
    root=w
    windowId=w.windowId
    let firstLook=true
    const invoke=async(name,args)=>{
      current()
      if(name==='act_ui'){
        check(writes&&actionAllowed&&stats.unknown===1,'read_only')
        if(visual&&drive&&args.actions[0].action==='click'&&!args.actions[0].ref)
          args={...args,verifyPoint:true}
        delivered++
      }else read()
      if(visual&&(native||task.kind==='media')&&name==='observe_ui'){
        args.footer=true
        if(continuous)args.mediaStage=stage
        if(native){
          // Omit blink sampling only for a new point preflight away
          // from any caret. The action readback gets a complete view.
          if(pointCheck&&writes&&drive&&firstLook)args.checkClick=true
          if(icons&&!writes)args.iconScan='locate'
          if(transport&&writes&&drive){
            args.mediaStage='results'
            if(firstLook)args.iconScan='verify'
          }
          firstLook=false
        }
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
        if(!interrupted&&!transient||writes&&!continuous&&!native&&(!actionAllowed||!stats.unknown))throw error
        recoveredView=true
        await close()
        await sleep(emptyReads===1?120:320,undefined,{signal:live})
        await confirm(current)
        stats.recoveredObservation=error.message
        return observe(live,{visual,renew:true,...(native?{writes,drive,transport,icons,pointCheck:pointCheck&&!delivered}:{})})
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
        if(name==='observe_ui')await api.enrichControls?.(out.frame,live,undefined,!!native)
        if(config.index!==false)indexFrame(out.frame)
      }
      return out
    }
    const recover=async before=>{
      await close()
      current()
      return reconcile({before,manager,api,query,enrich:api.enrichControls,active:current,signal:live,trace,count:read})
    }
    // A delivered stateful AX press can lose its successor when macOS
    // briefly removes a window from the list. Retire the writer and
    // rebind a read-only worker to the exact original instance/window.
    const recoverPress=async(before,action)=>{
      await close()
      await confirm(current)
      const next=await observe(live,{renew:true})
      const subject=before.nodes.find(n=>n.ref===action.ref)
      const matches=n=>n.role===subject.role&&n.label===subject.label&&n.identifier===subject.identifier
      const peers=next.frame.nodes.filter(matches)
      check(before.nodes.filter(matches).length===1&&peers.length===1&&!peers[0].disabled,'readback_changed')
      const change=nativeChange(before,next.frame,action)
      check(['expansion_changed','value_changed'].includes(change),'readback_changed')
      return next
    }
    engine=executor({invoke,root,visual,recoverPress:native&&!drive&&!visual?recoverPress:undefined,
      lightReadback:native&&!config.fixedReadback,active:current,signal,insertions,effects,stats,trace,dispatch,recover,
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
  async function outline(name,args,s){
    live=s
    check(native&&engine?.current&&handle&&!actionAllowed,'stale_state')
    await confirm(current)
    read()
    return handle.invoke(name,{...args,stateId:engine.current.frame.id},live)
  }
  return {observe,execute,close,confirm,prime,timings,outline,get resolution(){return resolution},owns:s=>engine?.current===s}
}
