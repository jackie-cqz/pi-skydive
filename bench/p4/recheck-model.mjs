// Retain the failed baseline, and keep calculator simulation out of the native speed gate.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { summarize } from './compare.mjs'
import { render } from './report.mjs'

let calls = 0, knownTokens = 0, incomplete = 0
for (const name of ['form','calc-before','calc-after']) {
  const file = ext => readFileSync(new URL('../../dist/dev-records/docs/verification/deepseek-'+name+'.'+ext,import.meta.url),'utf8')
  const data = JSON.parse(file('json'))
  const {rows,summary} = data
  const native = name==='form'
  const source = native ? 'model+native' : 'model+simulation'
  assert.equal(data.model,'deepseek/deepseek-v4-flash')
  assert.equal(data.thinking,'off')
  assert.equal(rows.length,30)
  assert.equal(data.calls,rows.reduce((n,r)=>n+r.rounds,0))
  assert.deepEqual(summary,summarize(rows,source,10))
  assert.equal(render(data),file('md'))
  assert.equal(summary.byTask[native?'form':'calculator'].performanceGate,native?true:null)
  for (let i=1;i<=10;i++) {
    assert.deepEqual(rows.filter(r=>r.pair===i).map(r=>r.mode).sort(),['batch','step','stream'])
  }
  for (const r of rows) {
    assert.equal(r.simulated,!native)
    assert.equal(r.kind,native?'form':'calculator')
    if (native) assert.deepEqual([r.native.writes,r.native.other],[2,0])
    if (name==='calc-before' && r.mode==='step') {
      assert.equal(r.state,'paused')
      assert.equal(r.reason,'denied_action')
      assert.equal(r.sent,r.verified)
    } else {
      assert.equal(r.state,native?'verified':'preview')
      assert.equal(r.verified,native?2:4)
      assert.equal(r.sent,r.verified)
    }
    if (r.usage) knownTokens += r.usage.totalTokens
    else incomplete++
  }
  calls += data.calls
  console.log('PASS',name,rows.length,data.calls)
}
for (const [name, mode] of [['calculator-7plus2','batch'],['deepseek-calculator-native','stream']]) {
  const result = JSON.parse(readFileSync(new URL('../../dist/dev-records/docs/verification/'+name+'.json',import.meta.url),'utf8'))
  assert.deepEqual([result.mode,result.state,result.simulated,result.sent,result.verified,result.rounds],
    [mode,'verified',false,4,4,1])
  assert.equal(result.times.finalRead,result.times.total)
  if (mode==='stream') {
    assert.ok(result.times.dispatch < result.times.firstChange && result.times.firstChange < result.times.end)
    calls += result.rounds
    knownTokens += result.usage.totalTokens
  }
}
console.log({calls,knownTokens,incomplete})
