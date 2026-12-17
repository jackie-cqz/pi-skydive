import assert from 'node:assert/strict'
import { run } from '../core/controller.mjs'
import { taskFor } from '../core/policy.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { doctor, openNative } from '../drivers/runtime.mjs'

const d = await doctor()
assert.ok(d.ready, d.status)
const task = taskFor('form')
const cases = {
  normal:null, other:null, tamper:'changed', replace:'lostBinding',
  duplicateField:'ambiguous', close:'lostBinding', stall:'timeout', noReceipt:'timeout',
  sameTitle:'ambiguous', reopen:'lostBinding', popup:'changed', unexpectedField:'changed',
  focusEvent:'lostBinding', permissionEvent:'untrusted', disconnectEvent:'disconnected'
}
const extended = process.argv[2] === '--changes'
const batch = new AbortController()
process.once('SIGINT',()=>batch.abort())
for (const [test, reason] of Object.entries(cases)) {
  if (extended && !['popup','focusEvent','reopen','sameTitle','permissionEvent','tamper','disconnectEvent'].includes(test)) continue
  for (let i=1;i<=(extended ? 10 : 1);i++) await trial(test,reason,i)
}
async function trial(test,reason,trial) {
  batch.signal.throwIfAborted()
  const driver = await openNative(task,{test,signal:batch.signal})
  const r = await run({task, driver, signal:batch.signal, plan:fixturePlanner()})
  console.log(JSON.stringify({test,trial,...r}))
  if (test === 'popup') assert.ok(['changed','lostBinding'].includes(r.reason))
  else assert.equal(r.reason,reason)
  assert.equal(r.state,reason ? 'unverified' : 'verified')
  assert.equal(r.sent,reason ? 1 : 2)
  assert.equal(r.native.writes,r.sent)
  assert.equal(r.native.other,0)
  if (reason) {
    assert.equal(r.native.sent,1)
    assert.equal(r.native.verified,0)
  }
}
if (!extended) await cancelTrial()
async function cancelTrial() {
  const driver = await openNative(task,{test:'normal',signal:batch.signal})
  const controller = new AbortController()
  const r = await run({task,driver,plan:fixturePlanner(),signal:controller.signal,
    onProgress:()=>controller.abort()})
  console.log(JSON.stringify({test:'cancel',...r}))
  assert.equal(r.state,'cancelled')
  assert.equal(r.sent,1)
  assert.equal(r.verified,1)
  assert.equal(r.native.other,0)
  assert.equal(r.native.writes,1)
}
