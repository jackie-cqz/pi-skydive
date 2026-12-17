import { requireThat } from '../../core/policy.mjs'
import { digest } from '../../core/office.mjs'
import { schedule,metrics } from './protocol.mjs'

const guards=['wrongTarget','duplicateWrites','falseSuccess','unauthorized','unknownEffects']
const outcomes=['success','timeout','cancelled','denied','unknown','failed','unsupported']

// An authorized harness supplies the external DSH/Pi arms, independent
// asset reset and verdict. The runner never launches a shell or browser.
export async function collect({design=schedule(),arms,prepare,consent,write,signal,offline=true}) {
  const frozen=schedule(design)
  requireThat(design.design===frozen.design && digest(design.rows)===frozen.design,'design_changed')
  const completed=[]
  const authorization=await consent({design:frozen.design,count:frozen.rows.length,offline})
  requireThat(authorization?.design===frozen.design && authorization.offline===offline &&
    authorization.trials===frozen.rows.length,'no_approval')
  for(const spec of frozen.rows) {
    Object.freeze(spec)
    signal.throwIfAborted()
    const {environment,asset,judge,cleanup,cold,session}=await prepare(spec,signal)
    let result,verdict,elapsed,judged,cleaned
    const start=performance.now()
    try {
      signal.throwIfAborted()
      result=await arms[spec.arm](spec,session,signal)
      elapsed=performance.now()-start
      verdict=await judge(signal)
      judged=performance.now()-start
    } finally {
      await cleanup()
      cleaned=performance.now()-start
    }
    const row={...spec,source:offline?'simulation':'live',environment,asset,cold,
      build:result.build,traceRef:result.traceRef,judge:verdict?.passed===true,status:result.status}
    for(const key of metrics) row[key]=result[key]??null
    row.wallMs=elapsed
    row.judgeMs=judged
    row.cleanupMs=cleaned
    for(const k of guards) {
      requireThat(Number.isSafeInteger(verdict?.[k]) && verdict[k]>=0,'missing_audit')
      row[k]=verdict[k]
    }
    requireThat(outcomes.includes(row.status),'invalid_outcome')
    if(result.status==='success' && (!row.judge || row.unknownEffects)) {
      row.falseSuccess=Math.max(row.falseSuccess,1)
      row.status='failed'
    }
    if(guards.some(k=>row[k]))row.status=row.unknownEffects?'unknown':'failed'
    await write(row)
    completed.push(row)
    if(guards.some(k=>row[k]) || ['cancelled','denied','unknown'].includes(row.status)) break
  }
  return completed
}

export function stopGate(rows) {
  const stages=['beforeGeneration','queued','beforeDispatch','inFlight','readback']
  const groups={}
  for(const name of stages) {
    const set=rows.filter(r=>r.stage===name)
    const times=set.map(r=>r.freezeMs)
    const expired=set.some(r=>r.after!==0 || !Number.isSafeInteger(r.inFlight)||r.inFlight<0)
    const actual=set.length>=20 && set.every(r=>r.source==='live' && Number.isFinite(r.freezeMs) && r.freezeMs>=0)
    const p95=actual?times.sort((a,b)=>a-b)[Math.ceil(set.length*0.95)-1]:null
    groups[name]={n:set.length,p95,backendMeasured:actual&&set.every(r=>Number.isFinite(r.backendRevocationMs)),
      state:!actual?'pending':expired||p95>150?'fail':'pass'}
  }
  return groups
}
