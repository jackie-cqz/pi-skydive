import {randomUUID} from 'node:crypto'

const names=new Set(('clockError turnStart outerToolStart leaseAcquire packageChecked signatureChecked directoryReady helperStart helperReady workerStart workerHello observeReady visualObserve visualRecheck visualReadback visualSamples visualBurst visualOCR visualBlink requestStart firstDelta firstValidLine admitted ipcSend workerDispatch receiverEffect readbackOK readbackProbe readbackEarly readbackLag readbackRecovered modelDone finalVerify release outerAnswerEnd cleanupDone leaseHit leaseMiss invalidate axRead axWrite ipcBytes queuePeak rss cleanupFailed').split(' '))

export function settings(env=process.env){
  const reuse=env.PI_SKYDIVE_REUSE??'turn',plan=env.PI_SKYDIVE_PLAN??'stream'
  const general=env.PI_SKYDIVE_GENERAL??'off'
  const trace=env.PI_SKYDIVE_TRACE==='metrics'?'metrics':'off'
  const visualPlan=env.PI_SKYDIVE_VISUAL_PLAN
  const autonomous=env.PI_SKYDIVE_AUTONOMOUS??'off'
  const valid=['off','shadow','batch','stream'].includes(general)&&['off','local','shadow','batch','stream'].includes(autonomous)&&['off','task','turn'].includes(reuse)&&['step','batch','stream','auto'].includes(plan)
  const index=env.PI_SKYDIVE_INDEX==='off'?{index:false}:{}
  if(!valid)return Object.freeze({reuse:'off',plan:'step',trace,...index})
  const config={reuse,plan,trace,...index}
  if(env.PI_SKYDIVE_READBACK==='fixed')config.fixedReadback=true
  if(plan==='auto'){
    config.autonomous=autonomous
    if(general==='batch'&&reuse!=='off'&&env.PI_SKYDIVE_MEDIA==='continuous')config.continuousMedia=true
    if(general!=='off')config.general=general
    if(['ocr','image'].includes(visualPlan))config.visualPlan=visualPlan
    if(env.PI_SKYDIVE_DIRECT_REUSE==='1')config.directReuse=true
    if(env.PI_SKYDIVE_DIRECT_READBACK==='early')config.earlyReadback=true
    if(env.PI_SKYDIVE_SIDEBAR==='isolated')config.sidebar=true
  }
  return Object.freeze(config)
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
  return {mark,start,events,enabled}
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

// Developer probes can still opt into any legacy strategy. The installed
// interactive entry enables the validated batch policy without shell flags.
export function dailySettings(env=process.env){
  if(env.PI_SKYDIVE_PLAN!==undefined||env.PI_SKYDIVE_GENERAL==='off')return settings(env)
  return settings({...env,PI_SKYDIVE_MEDIA:env.PI_SKYDIVE_MEDIA??'continuous',PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_GENERAL:env.PI_SKYDIVE_GENERAL??'batch'})
}
