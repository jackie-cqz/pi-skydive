import {setTimeout as sleep} from 'node:timers/promises'
import {identity,digest} from './frame-id.mjs'
import {sameSubject,rebind,compatible,afterVisibilityLoss,afterWebEdit} from './anchors.mjs'
import {controlState} from './progress.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {totals} from './controller.mjs'
import {serialWriter} from './serial-writer.mjs'
import {planner,consume} from './intent-stream.mjs'
import {complete as noOverlay,documentScope,independentFields} from './acceleration.mjs'
import {knownBundle} from './application-names.mjs'

const exact=(object,keys)=>object&&typeof object==='object'&&!Array.isArray(object)&&Object.keys(object).every(k=>keys.includes(k))
const same=(a,b)=>digest(a)===digest(b)
const literal=(s,max)=>typeof s==='string'&&s.trim()&&Buffer.byteLength(s)<=max&&!/[\p{Cc}\p{Cf}\p{Cs}]/u.test(s)

// Accelerated writes require an explicit statement in the actual user message.
// Extra instructions, negatives or reordered label/value pairs fail closed.
// The caller can still use the normal single-step path.
function authorize(user,app,root,items){
  check(typeof user==='string'&&user.length<=4096,'scope_required')
  let text=user.trim().replace(/^(?:请|请帮我|帮我)?(?:在|给)\s*/u,'')
  const alias=[app,root.app,root.bundleId].filter(Boolean).find(n=>text.startsWith(n))
  const named=alias??text.match(/^([^，,「」]{1,80}?)(?=\s*(?:中|里|的「))/u)?.[1]
  check(named&&(alias||knownBundle(named)===root.bundleId),'scope_required')
  text=text.slice(named.length).trimStart()
  const window=text.match(/^的?「([^」]+)」(?:窗口|页面|网页)/u)
  if(window){
    check(root.title===window[1],'scope_required')
    text=text.slice(window[0].length)
  }
  text=text.replace(/^\s*(?:中|里|上)?[，,：: ]*/u,'')
  for(const [i,item] of items.entries()){
    if(i)text=text.replace(/^[，,、;； ]+(?:然后|再|并)?/u,'')
    if(item.copy){
      const phrase='把'+item.copy.label+'复制到'+item.label
      check(text.startsWith(phrase),'scope_required')
      text=text.slice(phrase.length)
    }else{
      text=text.replace(/^(?:(?:把|将|填写|填入)\s*)?/u,'')
      const name=[item.label,'「'+item.label+'」','“'+item.label+'”'].find(x=>text.startsWith(x))
      check(name,'scope_required')
      const rest=text.slice(name.length)
      const match=/^\s*(?:填写为|填写|填成|填为|填入|设为|改为|改成|=|：|:)\s*/u.exec(rest)
      check(match,'scope_required')
      text=rest.slice(match[0].length)
      const quoted=['「'+item.value+'」','“'+item.value+'”','"'+item.value+'"'].find(v=>text.startsWith(v))
      check(quoted||text.startsWith(item.value)&&!/[，,、；;。]|然后|之后|并且|再点/u.test(item.value),'scope_required')
      text=text.slice((quoted??item.value).length)
    }
  }
  check(/^[，, ]*(?:核对后停止|核对后停下|核对|完成后停止)?[。.]?$/u.test(text),'scope_required')
}

export function grant(r,ticket,user,config,ctx){
  check(config.plan==='stream'||config.plan==='batch','run_disabled')
  check(exact(r,['version','op','appHint','windowId','frame','goal','mode','targets','limits'])&&
    ['stream','batch'].includes(r.mode)&&literal(r.goal,1024)&&r.windowId===ticket.identity[2]&&
    Array.isArray(r.targets)&&r.targets.length>=2&&r.targets.length<=6,'invalid_request')
  check(config.plan==='stream'||r.mode==='batch','mode_disabled')
  const limits=r.limits??{}
  const writes=limits.writes??6,rounds=limits.rounds??3
  check(exact(limits,['writes','rounds'])&&Number.isInteger(writes)&&writes>=r.targets.length&&writes<=6&&
    Number.isInteger(rounds)&&rounds>0&&rounds<=3,'invalid_limits')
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
  authorize(user,r.appHint,initial.root,items)
  return {initial,pageKey:page.key,items,writes,rounds,expires:performance.now()+30000,model:ctx.model,mode:r.mode}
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

export async function runTask({scope,ctx,active,signal,stats,trace,observe,execute,guard,update}){
  const {initial,items,model,mode,expires}=scope
  const start=performance.now(),usages=[],stop=new AbortController()
  const timer=setTimeout(()=>stop.abort(new Fault('grant_expired')),Math.max(0,expires-start))
  const live=AbortSignal.any([stop.signal,signal])
  let epoch=0,latest,peak=0,early=false,reason
  const copy=items.find(i=>i.copy)
  let baseline=initial
  const checkActive=()=>{
    active();live.throwIfAborted()
    check(model===ctx.model,'model_changed')
    check(performance.now()<expires,'grant_expired')
    check(!guard.halted,'no_progress')
  }
  const record=(state,effect,action)=>{
    check(!guard.record(state,{op:action?'act':'run',windowId:initial.root.windowId},effect,action),'no_progress')
  }
  function validate(result,changing){
    const f=result.frame
    check(noOverlay(f)&&same(identity(initial.root),identity(f.root))&&same(initial.size,f.size),'target_changed')
    const clean=copy?{...f,nodes:f.nodes.filter(n=>n.identifier!==copy.copy.from)}:f
    check(sameSubject(initial,clean),'subject_changed')
    check(documentScope(f)?.key===scope.pageKey,'document_changed')
    const wanted=new Map(items.map(i=>[i.node.ref,i.done||i===changing?i.value:i.node.value]))
    if(result.reconciled)baseline=afterVisibilityLoss(baseline,f)
    else if(changing)baseline=afterWebEdit(baseline,f,changing.node.ref)
    const normalized={...baseline,nodes:baseline.nodes.map(n=>wanted.has(n.ref)?{...n,value:wanted.get(n.ref)}:n)}
    check(compatible(normalized,clean),'tree_changed')
    const fields=independentFields(f)
    for(const item of items){
      const node=rebind(baseline,f,item.node.ref,true)
      check(node&&fields.includes(node)&&node.value===wanted.get(item.node.ref),'target_changed')
      item.fresh=node
    }
    if(copy?.value)check(source(f,copy)===copy.value,'source_changed')
    latest=result
  }
  async function read(s=live){
    checkActive()
    const result=await observe(s)
    checkActive()
    validate(result)
    record('observed')
    return result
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
    for(const item of items)if(item.value===item.node.value){item.done=true;stats.verified++}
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
        const snapshot=await read(roundSignal)
        current()
        check(!item.done&&stats.attempts<scope.writes,'write_limit')
        const out=await execute(snapshot,{action:'setText',ref:item.fresh.ref,text:item.value},result=>{
          current();validate(result,item)
        },current)
        current()
        check(out.state==='verified',out.extra.reason??'unverified_action')
        item.done=true
        record('verified',out.effect??controlState(out.next.frame),digest([item.node.identifier,item.value]))
        update?.({content:[{type:'text',text:'已核验 '+stats.verified+' 项'}],details:{verified:stats.verified,attempts:stats.attempts}})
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
  }finally{clearTimeout(timer);stop.abort()}
  const state=stats.unknown?'unverified':reason==='cancelled'?'cancelled':reason?'paused':'verified'
  return {state,latest:state==='verified'?latest:undefined,extra:{reason,stopReason:reason??(early?'goal_met_early':'finish'),
    attempts:stats.attempts,verified:stats.verified,unknown:stats.unknown,rounds:epoch,modelRequests:epoch,
    usage:usage(),usageKnown:!!usage(),peakQueue:peak,times:{total:performance.now()-start}}}
}
