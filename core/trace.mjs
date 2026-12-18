import {randomUUID} from 'node:crypto'

const names=new Set(('clockError turnStart outerToolStart leaseAcquire packageChecked signatureChecked directoryReady helperStart helperReady workerStart workerHello observeReady requestStart firstDelta firstValidLine admitted ipcSend workerDispatch receiverEffect readbackOK readbackProbe readbackRecovered modelDone finalVerify release outerAnswerEnd cleanupDone leaseHit leaseMiss invalidate axRead axWrite ipcBytes queuePeak rss cleanupFailed').split(' '))

export function settings(env=process.env){
  const reuse=env.PI_SKYDIVE_REUSE??'turn',plan=env.PI_SKYDIVE_PLAN??'stream'
  const trace=env.PI_SKYDIVE_TRACE==='metrics'?'metrics':'off'
  const visualPlan=env.PI_SKYDIVE_VISUAL_PLAN
  const autonomous=env.PI_SKYDIVE_AUTONOMOUS??'off'
  const valid=['off','shadow','batch','stream'].includes(autonomous)&&['off','task','turn'].includes(reuse)&&['step','batch','stream','auto'].includes(plan)
  return Object.freeze(valid?{reuse,plan,trace,...(['ocr','image'].includes(visualPlan)&&plan==='auto'?{visualPlan}:{}),...(plan==='auto'?{autonomous}:{})}:{reuse:'off',plan:'step',trace})
}

// Bounded numeric events only. Never record arbitrary keys or exception text.
export function createTrace(enabled=false,sink){
  const start=performance.now(),events=[]
  function mark(name,value=1,at=performance.now()){
    if(!enabled||!names.has(name)||!Number.isFinite(value)||!Number.isFinite(at))return
    const event={name,ms:at-start,value}
    if(events.length<1024)events.push(event)
    sink?.(event,start)
  }
  return {mark,start,events}
}

export function operation(){
  const id=randomUUID(),start=performance.now()
  const stats={attempts:0,verified:0,unknown:0}
  let complete=false
  return {stats,finish(report,aborted){
    if(complete)return
    complete=true
    const row={...stats,...report,operationId:id,times:{...report?.times,total:performance.now()-start}}
    if(aborted){row.reason='cancelled';row.state=row.unknown?'unverified':'cancelled'}
    return row
  }}
}
