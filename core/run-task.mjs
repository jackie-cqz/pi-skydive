import {setTimeout as sleep} from 'node:timers/promises'
import {identity,digest} from './frame-id.mjs'
import {sameSubject,rebind,compatible,afterVisibilityLoss,afterWebEdit} from './anchors.mjs'
import {runKernel,limitsFor} from './run-kernel.mjs'
import {direct,directGrant} from './direct.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {totals} from './controller.mjs'
import {serialWriter} from './serial-writer.mjs'
import {planner,consume} from './intent-stream.mjs'
import {complete as noOverlay,documentScope,independentFields,directFields} from './acceleration.mjs'
import {authorize} from './goal-spec.mjs'

const exact=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).every(k=>keys.includes(k))
const same=(a,b)=>digest(a)===digest(b)
const literal=(s,max)=>typeof s==='string'&&s.trim()&&Buffer.byteLength(s)<=max&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)

export function grant(r,ticket,user,config,ctx){
  if(r.mode==='direct')return directGrant(r,ticket,user,config,ctx)
  check(config.plan==='stream'||config.plan==='batch','run_disabled')
  check(exact(r,['version','op','appHint','windowId','frame','goal','mode','targets','limits'])&&
    ['stream','batch'].includes(r.mode)&&literal(r.goal,1024)&&r.windowId===ticket.identity[2]&&
    Array.isArray(r.targets)&&r.targets.length>=2&&r.targets.length<=6,'invalid_request')
  check(config.plan==='stream'||r.mode==='batch','mode_disabled')
  const {writes,rounds}=limitsFor(r,r.targets.length)
  const initial=ticket.frame,profile=initial.root.profile
  const page=documentScope(initial)
  check(!ticket.visual&&page,'scope_required')
  check(ctx?.model&&ctx.modelRegistry?.streamSimple&&ctx.modelRegistry.hasConfiguredAuth?.(ctx.model)!==false,'missing_model')
  check(r.mode==='batch'||['deepseek','daily-check','skydive-replay'].includes(ctx.model.provider),'batch_required')
  const seen=new Set(),fields=independentFields(initial)
  const items=r.targets.map((t,i)=>{
    const copying=Object.hasOwn(t??{},'copyFrom')
    check(exact(t,copying?['ref','copyFrom']:['ref','value'])&&ticket.refs.has(t.ref)&&!seen.has(t.ref),'invalid_target')
    seen.add(t.ref)
    const node=fields.find(n=>n.ref===t.ref)
    check(node,'unsafe_field')
    if(copying){
      check(i===r.targets.length-1&&i>0&&profile?.copy?.to===node.identifier&&t.copyFrom===profile.copy.label&&
        !initial.nodes.some(n=>n.identifier===profile.copy.from)&&!node.value,'source_scope')
    }else check(literal(t.value,1024),'invalid_value')
    return {node,label:node.label,copy:copying?profile.copy:undefined,value:t.value,done:false}
  })
  authorize(user,r.appHint,initial.root,items,initial.nodes)
  return {initial,pageKey:page.key,items,writes,rounds,expires:ticket.expires,model:ctx.model,mode:r.mode}
}

function source(frame,item){
  const matches=frame.nodes.filter(n=>n.identifier===item.copy.from)
  check(matches.length<=1,'ambiguous_source')
  const n=matches[0]
  if(!n)return
  const prefix=item.copy.label+' '
  check(n.role==='StaticText'&&!n.can.length&&n.value.startsWith(prefix)&&
    /^CODE-[0-9]{6}$/.test(n.value.slice(prefix.length)),'invalid_source')
  return n.value.slice(prefix.length)
}

export async function runTask(options){
  const {scope,ctx,signal,stats,trace,guard,notify}=options
  const {initial,items,model,mode}=scope
  const start=performance.now(),usages=[]
  const {live,current:checkActive,fresh,dispatchOne,close,satisfied,evidence}=runKernel(options)
  let epoch=0,latest,peak=0,early=false,reason,skipped=0
  const copy=items.find(i=>i.copy)
  let baseline=initial
  function validate(result,changing){
    const f=result.frame
    check(noOverlay(f)&&same(identity(initial.root),identity(f.root))&&same(initial.size,f.size),'target_changed')
    const clean=copy?{...f,nodes:f.nodes.filter(n=>n.identifier!==copy.copy.from)}:f
    check(sameSubject(initial,clean),'subject_changed')
    check(documentScope(f)?.key===scope.pageKey,'document_changed')
    const wanted=new Map(items.map(i=>[i.node.ref,i.done||i===changing?i.value:i.node.value]))
    if(result.reconciled)baseline=afterVisibilityLoss(baseline,f)
    else if(changing)baseline=afterWebEdit(baseline,f,changing.node.ref)
    check(compatible(baseline,clean,wanted),'tree_changed')
    const {fields,search}=directFields(f,!!scope.sidebarRef)
    if(scope.sidebarRef)check(search&&rebind(initial,f,scope.sidebarRef)===search,'sidebar_changed')
    for(const item of items){
      const node=rebind(baseline,f,item.node.ref,true)
      check(node&&fields.includes(node)&&node.value===wanted.get(item.node.ref),'target_changed')
      item.fresh=node
    }
    if(copy?.value)check(source(f,copy)===copy.value,'source_changed')
    latest=result
  }
  const read=s=>fresh(validate,s)
  async function dispatch(item,s=live,current=checkActive){
    const reuse=mode==='direct'&&options.canReuse?.(latest)
    const snapshot=reuse?latest:await read(s)
    current()
    check(!item.done,'duplicate_target')
    const action=()=>({action:'setText',ref:item.fresh.ref,text:item.value})
    // If process lookup exhausted the freshness budget, redo the full
    // precondition check and resolve the new worker-local ref before sending.
    const refresh=async()=>({snapshot:await read(s),action:action()})
    await dispatchOne(item,snapshot,action(),result=>validate(result,item),current,undefined,reuse?refresh:undefined)
    item.done=true
  }
  const complete=()=>items.every(i=>i.done)
  const usage=()=>{
    const value=totals(usages)
    if(!value)return null
    if(!value.cost.total)value.cost.total=null
    for(const key of ['input','output','cacheRead','cacheWrite'])
      if(usages.some(u=>u[key]==null))value[key]=null
    return value
  }
  try{
    checkActive()
    await read()
    for(const item of items)if(item.value===item.node.value){
      satisfied(item)
      item.done=true;skipped++;stats.verified++
    }
    if(mode==='direct')await direct(items,dispatch,read)
    else if(complete())await read()
    while(!complete()){
      checkActive()
      check(epoch<scope.rounds,'round_limit')
      if(epoch&&copy&&!copy.value&&items.every(i=>i.copy||i.done)){
        for(let j=0;j<4&&!source(latest.frame,copy);j++){await sleep(160,undefined,{signal:live});await read()}
        copy.value=source(latest.frame,copy)
        check(copy.value,'source_missing')
      }
      const generation=++epoch
      const remaining=items.filter(i=>!i.done&&i.value!==undefined)
      const view={epoch,remaining:scope.writes-stats.attempts,refreshRequired:!!copy&&!copy.value,
        targets:remaining.map((i,k)=>({id:'f'+(k+1),label:i.label,valueRef:'v'+(k+1),state:'ready'}))}
      check(remaining.length,'refresh_required')
      const round=new AbortController(),plannerStop=new AbortController()
      const roundSignal=AbortSignal.any([live,round.signal])
      const planSignal=AbortSignal.any([roundSignal,plannerStop.signal])
      const timeout=setTimeout(()=>round.abort(new Fault('model_timeout')),25000)
      const current=()=>{checkActive();roundSignal.throwIfAborted();check(epoch===generation,'stale_intent')}
      const index=usages.push(null)-1
      stats.modelRequests=epoch
      let finished=false
      const writer=serialWriter({signal:roundSignal,trace,fail:e=>round.abort(e),async step(id){
        current()
        const item=remaining[view.targets.findIndex(t=>t.id===id)]
        await dispatch(item,roundSignal,current)
        if(mode==='stream'&&!finished&&complete()){
          await read(roundSignal)
          current()
          early=true
          plannerStop.abort(new Fault('goal_met_early'))
        }
      }})
      let control
      try{
        current()
        notify?.()
        trace.mark('requestStart')
        const stream=planner(ctx,model,view,planSignal)
        control=await consume({source:stream,signal:planSignal,trace,mode,view,offer:writer.offer,
          fail:e=>round.abort(e),usage:u=>{usages[index]=u;stats.usage=usage()},active:current})
        finished=true
        clearTimeout(timeout)
        await writer.drain()
        current()
      }catch(e){
        if(!early){round.abort(e);throw roundSignal.reason??e}
      }finally{
        clearTimeout(timeout)
        plannerStop.abort()
        await writer.close()
        peak=Math.max(peak,writer.peak)
        round.abort()
      }
      checkActive()
      if(control==='finish')check(complete(),'incomplete_goal')
      if(!early)await read()
    }
    checkActive()
    trace.mark('finalVerify')
  }catch(e){
    reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
    if(!signal.aborted)guard.record('paused',{op:'run'})
  }finally{close()}
  const state=stats.unknown?'unverified':reason==='cancelled'?'cancelled':reason?'paused':'verified'
  return {state,evidence:evidence(),latest:state==='verified'?latest:undefined,extra:{mode,skipped,reason,stopReason:reason??(early?'goal_met_early':'finish'),
    attempts:stats.attempts,verified:stats.verified,unknown:stats.unknown,rounds:epoch,modelRequests:epoch,
    usage:epoch?usage():null,usageKnown:epoch?!!usage():null,peakQueue:peak,times:{total:performance.now()-start}}}
}
