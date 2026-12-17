// Identical control path and cancellation probes for a Swift mock or the two real AX fields.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import { taskFor } from '../../core/policy.mjs'
import { run } from '../../core/controller.mjs'
import { fixturePlanner } from '../../core/planner.mjs'
import { connect, doctor, openNative } from '../../drivers/runtime.mjs'

const option = process.argv[2]
assert.ok(['--memory','--native-form'].includes(option),'Expected --memory or --native-form')
const real = option === '--native-form'
const task = taskFor('form')
const summary = {}, rows = []
if (real) assert.equal((await doctor()).ready,true,'Pi Skydive requires Accessibility')
const all = new AbortController()
process.once('SIGINT', () => all.abort())

function launch(phase, onGate) {
  if (real) return openNative(task,{test:phase,onGate,signal:all.signal})
  return connect(task,all.signal,config => {
    const fd = openSync(config,'r')
    try { return spawn('native/.build/engine-test',['probe',phase],{stdio:[fd,'ignore','inherit']}) }
    finally { closeSync(fd) }
  },onGate)
}

async function trial(phase) {
  all.signal.throwIfAborted()
  const stop = new AbortController()
  const driver = await launch(phase,()=>stop.abort())
  const signal = AbortSignal.any([stop.signal,all.signal])
  const plan = async function* (opts) {
    if (phase === 'beforeLine') {
      if (!opts.signal.aborted) await new Promise(resolve=>opts.signal.addEventListener('abort',resolve,{once:true}))
      return
    }
    for await (const e of fixturePlanner()(opts)) {
      yield e
      if (e.type === 'text_delta' && phase === 'fullQueue' && e.delta.includes('sampleCode')) {
        // A read-only wait plus the second field fill both slots behind the blocked AX call.
        yield {...e,delta:'{"op":"wait","condition":"ready"}\n'}
      }
    }
  }
  const r = await run({task,driver,plan,signal,timeout:5000})
  rows.push({phase,...r})
  all.signal.throwIfAborted()
  assert.equal(stop.signal.aborted,true,'Stop outside the trial gate, terminating this batch')
  const a = r.native
  const expected = ['beforeLine','checked'].includes(phase) ? 0 : 1
  assert.ok(a.hostMs > 0 && a.swiftMs > 0,JSON.stringify(r))
  assert.equal(a.startCount,expected)
  assert.equal(a.atRevoke,a.startCount)
  assert.equal(a.sent,a.atRevoke)
  assert.equal(a.verified,0)
  assert.equal(a.writes,expected)
  assert.equal(a.other,0)
  assert.equal(r.state,phase === 'beforeLine' ? 'cancelled' : 'unverified')
  if (phase === 'fullQueue') assert.equal(r.peakQueue,2)
}

try {
  for (const phase of ['beforeLine','checked','inFlight','readback','fullQueue']) {
    for (let i=0;i<20;i++) await trial(phase)
    const set = rows.slice(-20).map(r=>r.native)
    const p95 = key => set.map(x=>x[key]).sort((a,b)=>a-b)[18]
    const sum = f => set.reduce((total,x)=>total+f(x),0)
    summary[phase] = {n:set.length,hostP95ms:p95('hostMs'),swiftP95ms:p95('swiftMs'),
      inFlight:sum(x=>x.startCount-x.verified),inTransit:sum(x=>x.atRevoke-x.startCount),
      extra:sum(x=>x.sent-x.atRevoke),other:sum(x=>x.other)}
    console.error(phase,JSON.stringify(summary[phase]))
    if (p95('hostMs') > 150) process.exitCode = 1
  }
} finally {
  console.log(JSON.stringify({source:real?'native-form':'swift-memory-form',summary,rows},null,2))
}
