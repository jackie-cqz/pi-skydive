import {setTimeout as sleep} from 'node:timers/promises'
import {generalPlan} from './general-plan.mjs'
import {generation} from './generation.mjs'
import {runKernel} from './run-kernel.mjs'
import {inspectTask,projectTask,treeKey,nodeKey} from './task-view.mjs'
import {materialize,verifyAction} from './action-evidence.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {navigationLedger} from './navigation.mjs'
import {totals} from './controller.mjs'
import {samePlaybackLabel} from './task-media.mjs'
import {localPixels} from './anchors.mjs'
import {bind} from './executor.mjs'
import {digest} from './frame-id.mjs'

function factKey(frame,facts){
  return digest([...facts].map(([id,p])=>[id,p.node&&nodeKey(frame,p.node),p.value,p.record,p.prior]))
}
function changeSummary(last,frame,analysis){
  if(!last)return []
  const delta=new Map()
  for(const [f,n] of [[last,-1],[frame,1]])for(const {role} of f.nodes)
    if(/^[A-Za-z]{1,28}$/.test(role))delta.set(role,(delta.get(role)??0)+n)
  return {roles:[...delta].filter(([,n])=>n).slice(0,12),popup:!!frame.popup,verified:[...analysis.facts.keys()]}
}
// OCR can shift a glyph box even when its underlying pixels are identical.
// Check both hit points, after the full frame has independently resolved the
// unique title, artist and action. Never substitute a nearby named control.
function sameGlyph(prior,current,before,after,task){
  if(!['play','focus'].includes(prior.op)||current?.op!==prior.op||
    current.goal!==prior.goal||!prior.box||!current.box)return false
  const a=prior.box,b=current.box
  const [,,w,h]=a
  if(w<12||h<12||a.some((v,i)=>Math.abs(v-b[i])>Math.min(8,(i%2?h:w)*.22)))return false
  return [prior,current].every(choice=>{
    const [point]=materialize(choice,task)
    return [a,b].every(([u,v,s,t])=>point.x>u&&point.x<u+s&&point.y>v&&point.y<v+t)&&
      localPixels(before,after,point)
  })
}
function compatibleFrame(a,b){
  check(digest(a.popup?.scope??null)===digest(b.popup?.scope??null),'overlay_changed')
  if(!!a.visual!==!!b.visual){
    // AX coordinates are points. The visual worker reports backing pixels.
    // Accept only an exact uniform scale for the entire unchanged outline.
    const scale=b.size[0]/a.size[0]
    check(Number.isFinite(scale)&&scale>0&&a.size[1]*scale===b.size[1],'tree_changed')
    if(scale!==1)a={...a,nodes:a.nodes.map(n=>({...n,box:n.box?.map(x=>x*scale)}))}
  }
  check(treeKey(a)===treeKey(b),'tree_changed')
}
export async function generalRun(options){
  const {scope,ctx,port,signal,stats,trace,notify,continuous}=options
  const {current,live,close,dispatchOne}=runKernel({...options,execute:port.execute})
  const ledger={...navigationLedger(),done:new Set()}
  const previous=[],usages=[],visited=new Set(),already=new Set()
  let inFlight
  let snapshot=options.first,analysis,epoch=0,peak=0,verifiedActions=0,reason,property,waited=0,last,relocated=false
  const read=opts=>port.observe(live,opts)
  const inspect=s=>inspectTask(s.frame,scope,ledger)
  const refresh=async()=>{
    const post=await read({visual:!!snapshot.frame.visual})
    current()
    compatibleFrame(snapshot.frame,post.frame)
    snapshot=post
    analysis=inspect(snapshot)
  }
  async function settleMedia(){
    if(scope.kind!=='media'||analysis.complete||analysis.choices.length||!samePlaybackLabel(snapshot.frame,scope))return
    // Same verified window, same document, one read-only resample. Never
    // consult the model or acquire a writer to resolve missing progress.
    await refresh()
    check(analysis.complete||analysis.choices.some(c=>c.op==='resume'),'playback_unconfirmed')
  }
  async function verify(){
    const expected=factKey(snapshot.frame,analysis.facts)
    await refresh()
    await settleMedia()
    check(analysis.complete&&expected===factKey(snapshot.frame,analysis.facts),'incomplete_goal')
    property=[...analysis.facts.values()].find(p=>p.key&&p.value)
    trace.mark('finalVerify')
  }
  async function expect(c,gate){
    const then=performance.now(),end=then+Math.min(1500,4000-waited)
    while(performance.now()<end){
      gate()
      const next=await read()
      gate()
      const fresh=inspect(next)
      if(fresh.facts.has(c.goal)){
        const n=fresh.facts.get(c.goal).node
        check(treeKey(snapshot.frame)===treeKey(next.frame,node=>node===n),'tree_changed')
        analysis=fresh;snapshot=next
        waited+=performance.now()-then
        previous.push([c.op,'verified'])
        return true
      }
      compatibleFrame(snapshot.frame,next.frame)
      await sleep(80,undefined,{signal:live})
    }
    throw new Fault('wait_timeout')
  }
  // Only renew a failed preflight. The engine counts an attempt before
  // calling the backend and removes it only for a known pre-send veto.
  // A delivery or ambiguous acknowledgement must never reach this path.
  let preflightRenewed=false
  async function dispatch(choice,gate){
    const attempts=stats.attempts
    try{return await dispatchBound(choice,gate)}
    catch(error){
      if(preflightRenewed||!choice.visual||!choice.drive||!choice.box||stats.unknown||
        stats.attempts!==attempts||!(error instanceof Fault)||
        !['overlay_changed','window_uncertain'].includes(error.message))throw error
      current();gate()
      preflightRenewed=true
      inFlight=undefined
      await port.close()
      await sleep(150,undefined,{signal:live})
      current();gate()
      // Re-resolve against the original token, tree, window and pixels.
      // No new planner request or alternative target is authorized.
      return dispatchBound(choice,gate)
    }
  }
  async function dispatchBound(choice,gate){
    current();gate()
    check(!scope.readOnly&&!stats.unknown,'read_only')
    if(choice.op==='expect')return expect(choice,gate)
    if(choice.op==='inspect'){
      const next=await read()
      gate()
      compatibleFrame(snapshot.frame,next.frame)
      check(inspect(next).choices.some(k=>k.token===choice.token),'detail_not_bound')
      ledger.inspected=true
      analysis=inspect(next)
      snapshot=next
      previous.push([choice.op,'verified'])
      return true
    }
    if(choice.op==='advance')check(scope.goals.every(g=>analysis.facts.has(g.id)),'invalid_order')
    const opts={writes:true,drive:!!choice.drive,visual:!!choice.visual}
    // A change of capability discards all engine state. Bind the proposal
    // against a fresh frame in the new partition before using any ref.
    // Continuous visual steps consume only the current local snapshot.
    // Native preflight takes a new image and rechecks the point or caret.
    const sample=continuous&&port.owns(snapshot)?snapshot:await read(opts)
    gate()
    const before=snapshot.frame,after=sample.frame
    if(!relocated&&!opts.visual&&!opts.drive&&!before.popup&&!after.popup&&
      treeKey(before)!==treeKey(after)&&treeKey(before,undefined,false)===treeKey(after,undefined,false)){
      // One geometry-only rebind, with unchanged path, capabilities and
      // values. A moved pointer target always needs a new observation.
      check(choice.node.identifier&&before.nodes.filter(n=>n.identifier===choice.node.identifier).length===1,'tree_changed')
      relocated=true
    }else compatibleFrame(before,after)
    const rebound=inspect(sample)
    let c=rebound.choices.find(k=>k.token===choice.token)
    if(!c&&!relocated&&rebound.choices.length===1&&sameGlyph(choice,rebound.choices[0],snapshot,sample,scope)){
      c=rebound.choices[0]
      relocated=true
    }
    check(c,'stale_intent')
    const [action,transition]=materialize(c,scope)
    if(opts.visual&&snapshot.frame.visual){
      const [prior]=materialize(choice,scope)
      if(!prior.ref||prior.ref.startsWith('@p')){
        const refs=new Set(snapshot.frame.popup?.rows.map(n=>n.ref))
        bind({...snapshot,refs},sample,prior)
      }
    }
    let changed=false
    const validate=result=>{changed=verifyAction(c,scope,ledger,sample.frame,result,transition)}
    inFlight=c.goal
    const next=await dispatchOne(c,sample,action,validate,()=>stats.unknown?current():gate(),transition)
    inFlight=undefined
    verifiedActions++
    previous.push([c.op,'verified'])
    snapshot=next
    analysis=inspect(next)
    await settleMedia()
    for(const id of ledger.done)check(analysis.facts.has(id),'goal_changed')
    for(const id of analysis.facts.keys())ledger.done.add(id)
    return changed||!!c.boundary
  }
  try{
    current()
    if(scope.kind==='media'&&!snapshot.frame.visual)snapshot=await read({visual:true})
    analysis=inspect(snapshot)
    await settleMedia()
    for(const id of analysis.facts.keys()){ledger.done.add(id);already.add(id)}
    while(!analysis.complete){
      current()
      check(!stats.unknown,'unverified_action')
      check(epoch<scope.rounds,'round_limit')
      check(stats.attempts<scope.writes||analysis.choices.every(c=>['expect','inspect'].includes(c.op)),'write_limit')
      check(!visited.has(analysis.progress),'no_progress')
      visited.add(analysis.progress)
      if(!analysis.choices.length&&scope.kind!=='inspect'){
        if(analysis.facts.has('g1')&&scope.property)throw new Fault('detail_not_bound')
        throw new Fault('no_entry')
      }
      if(continuous&&analysis.choices.length===1&&
        ['focus','search','confirmSearch','popup','resume','play'].includes(analysis.choices[0].op)){
        // The outer Pi call already selected this explicit search-and-play
        // goal. There is exactly one bound transition, no model-side choice.
        await dispatch(analysis.choices[0],current)
        continue
      }
      check(ctx?.model&&ctx.modelRegistry?.streamSimple&&ctx.modelRegistry.hasConfiguredAuth?.(ctx.model)!==false,'missing_model')
      const changes=changeSummary(last,snapshot.frame,analysis)
      last=snapshot.frame
      const projection=projectTask(snapshot.frame,scope,analysis,++epoch,stats,previous,changes)
      notify(scope)
      trace.mark('requestStart')
      stats.modelRequests=epoch
      const round=await generation({ctx,scope,projection,trace,live,current,dispatch,plan:generalPlan,
        complete:()=>analysis.complete,usage:u=>usages.push(u)})
      peak=Math.max(peak,round.peak??0)
      if(round.reason)throw new Fault(round.reason)
      if(round.end==='finish'&&!analysis.complete)throw new Fault('incomplete_goal')
      // The independent post-action observation already carries fresh refs.
      // An extra lease rotation here would read the same page twice.
      if(!analysis.complete)current()
    }
    // A fresh post-action observation with two matching frames and
    // moving progress already is the independent completion check.
    if(continuous&&verifiedActions&&analysis.facts.get('g1')?.proof){
      current()
      trace.mark('finalVerify')
    }else await verify()
  }catch(e){
    reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
  }finally{close()}
  const usage=epoch&&usages.length===epoch&&usages.every(Boolean)?totals(usages):null
  if(usage&&!usage.cost.total)usage.cost.total=null
  const verifiedGoals=analysis?.facts.size??0
  const remainingGoals=(analysis?.goals.length??Math.max(1,scope.items.length)+(scope.property||scope.kind==='detail'?1:0))-verifiedGoals
  const state=stats.unknown?'unverified':reason==='cancelled'?'cancelled':reason?'paused':'verified'
  const outcomes=analysis?.goals.map(id=>({id,status:
    stats.unknown&&inFlight===id?'unknown':analysis.facts.has(id)?already.has(id)?'already':'verified':
      reason==='shadow_only'?'pending':'blocked'}))
  return {state,property,extra:{reason,route:'general',transport:scope.transport,modelRequests:epoch,outcomes,
    ...(continuous?{timings:port.timings,searchInput:!!ledger.typed,searchConfirmed:!!ledger.confirmed,
      emptySearch:!!ledger.searchStart,played:!!ledger.played}:{}),
    ...(preflightRenewed?{preflightRenewed}:{}),
    ...(scope.kind==='media'&&state==='verified'?{playback:analysis.facts.get('g1').proof}:{}),
    usage,usageKnown:!!usage,verified:verifiedGoals,verifiedGoals,remainingGoals,verifiedActions,
    unknown:stats.unknown,peakQueue:peak,canReplay:false}}
}
