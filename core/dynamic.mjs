import {sameSubject} from './anchors.mjs'
import { Fault,requireThat } from './policy.mjs'
import { interruptible,totals } from './controller.mjs'
import { Decoder } from './stream.mjs'
import { authorizedView,resolveIntent,ledger,fingerprint } from './evidence.mjs'
import { locate } from './observe.mjs'

export async function runDynamic({task,driver,initial,effects,stats,plan,signal,mode='stream',rounds=3,
  now=()=>performance.now(),leaseStart=now(),onProgress=()=>{},simulated=false}) {
  requireThat(initial && !task.previewOnly && ['batch','stream'].includes(mode) &&
    Number.isInteger(rounds) && rounds>=1 && rounds<=12,'invalid_request')
  const journal=ledger(task), usage=[],times={},start=now(),stop=new AbortController()
  const live=AbortSignal.any([stop.signal,signal].filter(Boolean))
  const timer=setTimeout(()=>stop.abort(new Fault('deadline')),120000)
  const mark=key=>{times[key]??=now()-start}
  let frame=initial, epoch=0,peakQueue=0,reason,success=false,seq=0
  let unproductive=0,previous
  const summary=()=>({...journal.counts(),...driver.counts,epoch,peakQueue})
  const check=()=>{
    live.throwIfAborted()
    requireThat(now()-start<120000,'deadline')
  }
  async function step(entry,active) {
    const {rule,generation,expires}=entry
    const fresh=()=>{
      check();active.throwIfAborted()
      requireThat(epoch===generation && now()<expires,'stale_intent')
    }
    fresh()
    // A planner can take longer than a window's lifetime. Never dispatch from
    // the original planning frame or reuse an element ID from another capture.
    frame=await interruptible(driver.observe(active),active)
    fresh()
    if(effects) requireThat(sameSubject(initial,frame,{allowNew:true}),'subject_changed')
    const prepared=journal.prepare(rule,frame)
    if(prepared?.wait) {
      if(!locate(frame,rule.target,true)) {
        frame=await interruptible(driver.wait(frame,{text:rule.target.label,until:'present',timeoutMs:2200},active,rule.target),active)
      }
      fresh()
      journal.verify(rule,frame)
    } else if(prepared) {
      fresh()
      requireThat(now()-leaseStart<30000 && journal.counts().attempts<32,'lease_expired')
      const expect=rule.receipt?{text:rule.receipt.label,until:'present',timeoutMs:2200}:undefined
      const reservation=effects?.reserve(frame,prepared.action)
      journal.admit(rule)
      if(stats)Object.assign(stats,journal.counts())
      mark('firstDispatch')
      try{
        const before=frame
        frame=await interruptible(driver.act(frame,prepared.node,prepared.action,active,expect),active)
        active.throwIfAborted()
        if(effects)requireThat(sameSubject(before,frame,{allowNew:true}),'subject_changed')
        journal.verify(rule,frame)
        reservation?.settle(frame,rule.receipt?.label)
        if(stats)Object.assign(stats,journal.counts())
      }finally{reservation?.settle()}
      mark('firstChange')
    }
    onProgress(summary())
  }

  async function turn(view) {
    const generation=++epoch
    const round=new AbortController()
    const active=AbortSignal.any([live,round.signal])
    const pending=[],batch=[]
    let running,error,iterator,done=false
    const entry=rule=>({rule,generation,sequence:++seq,expires:now()+30000})
    function pump() {
      if(!pending.length || active.aborted || running) return
      running=step(pending.shift(),active).catch(e=>{error=e;round.abort(e)}).finally(()=>{running=undefined;pump()})
    }
    async function offer(item) {
      while(pending.length>=2) await interruptible(running,active)
      active.throwIfAborted()
      pending.push(item);pump()
      peakQueue=Math.max(peakQueue,pending.length)
    }
    try {
      let control='finish'
      if(plan) {
        const decoder=new Decoder({},0,mode,raw=>{
          const rule=resolveIntent(task.rules,raw)
          requireThat(rule.intent.op==='wait'||view[task.rules.indexOf(rule)].present,'refresh_required')
          return rule
        })
        const index=usage.push(null)-1
        iterator=plan({task,view,signal:active})[Symbol.asyncIterator]()
        for(;;) {
          const next=await interruptible(iterator.next(),active)
          requireThat(!next.done,'missing_terminal')
          const event=next.value
          if(event.type==='done'||event.type==='error') {
            usage[index]=(event.message??event.error)?.usage
            requireThat(event.type==='done' && event.reason==='stop','model_error')
            mark('firstStreamEnd');done=true;break
          }
          if(event.type==='text_delta') mark('firstChunk')
          for(const rule of decoder.feed(event)) {
            mark('firstIntent')
            if(mode==='stream') await offer(entry(rule))
            else batch.push(entry(rule))
          }
        }
        control=decoder.end()
      } else {
        for(const rule of task.rules) batch.push(entry(rule))
      }
      for(const item of batch) await offer(item)
      while(running) await interruptible(running,active)
      active.throwIfAborted()
      return control
    } catch(e) {
      pending.length=0;round.abort(e)
      if(running) await running
      throw error??e
    } finally {
      round.abort()
      if(!done && iterator?.return) Promise.resolve(iterator.return()).catch(()=>{})
    }
  }

  try {
    check()
    if(task.op==='observe') {
      requireThat(frame.complete && frame.nodes.length>1,'incomplete_observation')
      success=true
    } else {
      requireThat(task.rules.length,'incomplete_goal')
      if(task.writes && task.receipt) requireThat(!locate(frame,task.receipt,true),'preexisting_receipt')
      for(;;) {
        check()
        requireThat(epoch<rounds,'round_limit')
        const view=authorizedView(frame,task.rules,journal.completed)
        const current=fingerprint(view)
        unproductive=previous===current?unproductive+1:0
        requireThat(unproductive<2,'no_progress')
        previous=current
        const control=await turn(view)
        check()
        frame=await interruptible(driver.observe(live),live)
        journal.check(frame)
        if(control==='finish') {
          journal.finish(frame);check()
          mark('finalRead');success=true;break
        }
      }
    }
  } catch(e) {
    reason=signal?.aborted?'cancelled':e instanceof Fault?e.message:'runtime_error'
  } finally {
    clearTimeout(timer);stop.abort();driver.close()
  }
  const state=journal.uncertain?'unverified':reason==='cancelled'?'cancelled':success?
    (simulated?'simulation':task.op==='observe'?'observed':'verified'):'paused'
  return {version:2,op:task.op,state,reason:reason??null,simulated,...summary(),modelRequests:usage.length,
    usage:totals(usage),times:{...times,total:now()-start}}
}
