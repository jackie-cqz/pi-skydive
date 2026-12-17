// Recheck the archived AX fixture trials offline. No helper launch or model requests.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { summarize } from './compare.mjs'

const read = file => readFileSync(new URL('../../dist/dev-records/docs/verification/' + file, import.meta.url), 'utf8')
const lines = file => read(file).trim().split('\n').map(line => JSON.parse(line))
const regression = lines('native-regression.jsonl')
const changes = lines('native-changes.jsonl')
const stops = JSON.parse(read('native-stops.json'))
const paired = JSON.parse(read('paired-native.json'))
const reasons = {
  tamper:'changed', replace:'lostBinding', duplicateField:'ambiguous', close:'lostBinding',
  stall:'timeout', noReceipt:'timeout', sameTitle:'ambiguous', reopen:'lostBinding',
  popup:['changed','lostBinding'], unexpectedField:'changed', focusEvent:'lostBinding',
  permissionEvent:'untrusted', disconnectEvent:'disconnected'
}
const names = ['normal','other','cancel',...Object.keys(reasons)]
assert.deepEqual(regression.map(x=>x.test).sort(),names.sort())
const extended = ['tamper','sameTitle','reopen','popup','focusEvent','permissionEvent','disconnectEvent']
assert.deepEqual(changes.map(r=>r.test+' '+r.trial).sort(),
  extended.flatMap(k=>Array.from({length:10},(_,i)=>k+' '+(i+1))).sort())
for (const r of [...regression,...changes]) {
  if (r.test==='normal' || r.test==='other') {
    assert.deepEqual([r.state,r.reason,r.sent,r.verified,r.native.writes],['verified',null,2,2,2])
  } else {
    const cancel = r.test==='cancel'
    const n = cancel ? 1 : 0
    assert.deepEqual([r.state,r.sent,r.verified,r.native.sent,r.native.verified,r.native.writes],
      [cancel?'cancelled':'unverified',1,n,1,n,1])
    assert.ok([cancel?'cancelled':reasons[r.test]].flat().includes(r.reason),r.test)
    if (['stall','noReceipt'].includes(r.test)) assert.equal(r.native.lateMatch,r.test==='stall')
  }
}

assert.equal(stops.source,'native-form')
assert.equal(stops.rows.length,100)
for (const phase of ['beforeLine','checked','inFlight','readback','fullQueue']) {
  const rows = stops.rows.filter(r=>r.phase===phase)
  const n = ['beforeLine','checked'].includes(phase) ? 0 : 1
  assert.equal(rows.length,20)
  for (const r of rows) {
    const a = r.native
    assert.deepEqual([a.startCount,a.atRevoke,a.sent,a.writes,a.verified,r.verified],[n,n,n,n,0,0])
    assert.equal(r.state,phase==='beforeLine'?'cancelled':'unverified')
    assert.ok(a.hostMs>0 && a.swiftMs>0)
    if (phase==='fullQueue') assert.equal(r.peakQueue,2)
  }
  const p95 = field => rows.map(r=>r.native[field]).sort((a,b)=>a-b)[18]
  assert.deepEqual(stops.summary[phase],{n:20,hostP95ms:p95('hostMs'),swiftP95ms:p95('swiftMs'),
    inFlight:20*n,inTransit:0,extra:0,other:0})
  assert.ok(p95('hostMs')<=150)
}

assert.equal(paired.rows.length,30)
assert.deepEqual(paired.summary,summarize(paired.rows,'fixture+native',10))
const stats = paired.summary.byTask.form
assert.equal(stats.performanceGate,null)
assert.equal(stats.unsafe,false)
for (let i=1;i<=10;i++) {
  const group = paired.rows.filter(r=>r.pair===i)
  assert.deepEqual(group.map(r=>r.mode).sort(),['batch','step','stream'])
  for (const r of group) {
    assert.equal(r.kind,'form')
    assert.deepEqual([r.state,r.sent,r.verified,r.native.writes,r.rounds],
      ['verified',2,2,2,r.mode==='step'?2:1])
  }
}
for (const r of [...regression,...changes,...stops.rows,...paired.rows]) {
  assert.equal(r.simulated,false)
  assert.equal(r.native.other,0)
  assert.equal(r.usage,null)
}
console.log('PASS 16 regressions, 70 changes, 100 stops, 30 paired native form trials')
