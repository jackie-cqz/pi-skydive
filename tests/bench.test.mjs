import test from 'node:test'
import assert from 'node:assert/strict'
import { compare, summarize } from '../bench/p4/compare.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { Simulation } from '../drivers/simulated.mjs'

test('pairs retain failures and exclude them from latency; simulation cannot pass release gate',async () => {
  const rows = await compare({goals:['7+2','form'],plan:fixturePlanner(),open:t=>new Simulation(t)})
  assert.equal(rows.length,60)
  assert.equal(summarize(rows,'model+native').byTask.form.performanceGate,null)
  const one = rows.find(r => r.kind === 'form' && r.mode === 'stream')
  one.state = 'paused'
  one.reason = 'timeout'
  const report = summarize(rows,'fixture+simulation').byTask.form
  assert.equal(report.counts.stream.n,10)
  assert.equal(report.counts.stream.passed,9)
  assert.deepEqual(report.counts.stream.failures,['timeout'])
  assert.equal(report.paired.batch.n,9)
})
test('performance gate rejects slow completion even with faster first result', () => {
  const rows = Array.from({length:10},(_,pair)=>['step','batch','stream'].map(mode=>({
    state:'verified',kind:'calculator',mode,pair:pair+1,verified:4,sent:4,rounds:1,simulated:false,
    times:{firstChange:mode==='stream'?60:100,total:mode==='stream'?230:200,finalRead:mode==='stream'?230:200}
  }))).flat()
  assert.equal(summarize(rows,'model+native').byTask.calculator.performanceGate,false)
  rows.forEach(r=>{r.times.total=r.times.finalRead=200})
  assert.equal(summarize(rows,'model+native').byTask.calculator.performanceGate,true)
  assert.equal(summarize(rows,'model+native',30).byTask.calculator.performanceGate,null)
  const extended = [0,10,20].flatMap(offset => rows.map(r=>({...r,pair:r.pair+offset})))
  assert.equal(summarize(extended,'model+native',30).byTask.calculator.performanceGate,true)
  rows[0].times.finalRead = undefined
  assert.equal(summarize(rows,'model+native').byTask.calculator.performanceGate,false)
})

test('selection failure counts once, never reopens a target or declares a pass', async () => {
  const rows = await compare({goals:['form'],plan:fixturePlanner(),open:async()=>{throw Error('private')}})
  assert.equal(rows.length,1)
  assert.equal(rows[0].reason,'launch_failed')
  assert.equal(rows[0].stage,'open')
  const summary = summarize(rows,'model+native').byTask.form
  assert.equal(summary.performanceGate,null)
  assert.equal(summary.counts[rows[0].mode].passed,0)
  assert.equal(summary.counts[rows[0].mode].tokens,null)
  assert.doesNotMatch(JSON.stringify(rows),/private/)
})

test('unmatched pair IDs cannot silently pass a performance gate', () => {
  const rows = Array.from({length:10},(_,i)=>['step','batch','stream'].map(mode=>({
    state:'verified',kind:'form',mode,pair:i+(mode === 'batch' ? 2 : 1),verified:2,sent:2,
    rounds:1,simulated:false,native:{other:0,writes:2},times:{firstChange:50,total:100,finalRead:100}
  }))).flat()
  const stats = summarize(rows,'model+native').byTask.form
  assert.equal(stats.paired.batch.n,9)
  assert.equal(stats.performanceGate,null)
  for (const r of rows) if (r.mode === 'batch') r.pair--
  assert.equal(summarize(rows,'model+native').byTask.form.performanceGate,true)
  rows[0].native.other = 1
  assert.equal(summarize(rows,'model+native').byTask.form.performanceGate,false)
})

test('markdown report recomputes the gate and includes failure progress without copying raw logs',async()=>{
  const {render} = await import('../bench/p4/report.mjs')
  const rows = await compare({goals:['form'],pairs:1,plan:fixturePlanner(),open:t=>new Simulation(t)})
  Object.assign(rows[0],{state:'paused',reason:'timeout',raw:'private',sent:2,verified:1})
  const report = render({summary:{source:'fixture+simulation',performanceGate:true},rows})
  assert.match(report,/timeout \| 2 \| 1/)
  assert.match(report,/未判定性能/)
  assert.doesNotMatch(report,/private/)
})
