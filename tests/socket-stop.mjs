import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { run } from '../core/controller.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { taskFor } from '../core/policy.mjs'
import { connect } from '../drivers/runtime.mjs'

const task = taskFor('7+2')
const source = 'node+unix-socket+swift-memory'
const samples = []
const summary = {}

async function trial(phase) {
  const stop = new AbortController()
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  const complete = Promise.withResolvers()
  let requested, observed, nativeNs, admitted, writes, finalAdmitted, verified
  const driver = await connect(task, undefined, config => {
    const fd = openSync(config,'r')
    let child
    try {
      child = spawn('native/.build/engine-test', ['stop',phase], {stdio:[fd,'pipe','inherit']})
    } finally { closeSync(fd) }
    const output = createInterface({input:child.stdout})
    output.on('line', line => {
      const [label, ...numbers] = line.split(' ')
      if (label === 'gate') gate.resolve()
      if (label === 'revoked') {
        observed = process.hrtime.bigint()
        ;[nativeNs, admitted] = numbers.map(Number)
      }
      if (label === 'final') [finalAdmitted,writes,verified] = numbers.map(Number)
    })
    child.once('close', code => complete.resolve(code))
    return child
  })
  const plan = async function* (options) {
    started.resolve()
    for await (const event of fixturePlanner()(options)) {
      if (phase === 'beforeLine' && event.type === 'text_delta') {
        if (!options.signal.aborted) await new Promise(resolve => options.signal.addEventListener('abort',resolve,{once:true}))
        return
      }
      yield event
      if (phase !== 'fullQueue' && event.type === 'text_delta') {
        if (!options.signal.aborted) await new Promise(resolve => options.signal.addEventListener('abort',resolve,{once:true}))
        return
      }
    }
  }
  const result = run({task,driver,signal:stop.signal,plan,timeout:4000})
  const where = await Promise.race([
    Promise.all([started.promise,gate.promise]).then(()=>'gate'),
    result.then(r=>'ended: ' + JSON.stringify(r))
  ])
  assert.equal(where,'gate')
  requested = process.hrtime.bigint()
  stop.abort()
  const r = await result
  assert.equal(await complete.promise,0)
  assert.ok(observed >= requested && nativeNs > 0)
  assert.equal(verified,0)
  const expected = ['beforeLine','checked'].includes(phase) ? 0 : 1
  assert.equal(admitted,expected,phase)
  assert.equal(finalAdmitted,admitted)
  assert.equal(writes,admitted)
  if (phase === 'fullQueue') assert.equal(r.peakQueue,2)
  assert.equal(r.state,phase === 'beforeLine' ? 'cancelled':'unverified')
  return {phase,hostRoundTripMs:Number(observed-requested)/1e6,
    swiftGateToRevokeMs:nativeNs/1e6,admitted,finalAdmitted,writes,verified,peakQueue:r.peakQueue}
}

for (const phase of ['beforeLine','checked','inFlight','readback','fullQueue']) {
  const group = []
  for (let i = 0; i < 20; i++) group.push(await trial(phase))
  samples.push(...group)
  const p95 = field => group.map(r=>r[field]).sort((a,b)=>a-b)[Math.ceil(group.length*0.95)-1]
  summary[phase] = {n:group.length,hostP95ms:p95('hostRoundTripMs'),swiftP95ms:p95('swiftGateToRevokeMs'),
    extra:group.reduce((sum,r)=>sum+r.finalAdmitted-r.admitted,0)}
  console.error('PASS',phase,summary[phase])
}
console.log(JSON.stringify({source,summary,samples},null,2))
if (Object.values(summary).some(row=>row.hostP95ms>150 || row.extra)) process.exitCode=1
