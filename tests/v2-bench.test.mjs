import test from 'node:test'
import assert from 'node:assert/strict'
import {schedule,summarize,metrics} from '../bench/v2/protocol.mjs'

const example=()=>schedule().rows.map(plan=>({...plan,source:'live',build:'dummy',traceRef:'example',environment:'dummy',
  asset:plan.task,cold:plan.pair===1,...Object.fromEntries(metrics.map(k=>[k,null])),outerCalls:1,
  firstInputMs:8,visibleMs:plan.arm==='D'?70:100,wallMs:plan.arm==='D'?99:110,judge:true,status:'success',
  wrongTarget:0,duplicateWrites:0,falseSuccess:0,unauthorized:0,unknownEffects:0}))

test('P11 semantic plan, optional visual and expansion are frozen',()=>{
  assert.equal(schedule().rows.length,280)
  assert.equal(schedule({visual:true}).rows.length,320)
  assert.equal(schedule({pairs:30}).rows.length,840)
  assert.deepEqual(schedule(),schedule())
  assert.notEqual(schedule().design,schedule({seed:1}).design)
  const plan=schedule()
  plan.rows[1].pair++
  assert.throws(()=>summarize([],plan))
})
test('P11 synthetic numbers exercise scoring only, incomplete runs cannot pass',()=>{
  const rows=example()
  const {form}=summarize(rows).byTask
  assert.equal(form.status,'pass')
  const result=form.ratios['D/C visibleMs']
  assert.deepEqual([result.n,result.median,result.ci95],[10,0.7,[0.7,0.7]])
  assert.equal(form.counts.D.cost,null)
  const subset=rows.filter(r=>r.task==='form')
  subset[0].status='timeout'
  assert.equal(summarize(subset).byTask.finder.status,'pending')
  assert.equal(summarize(subset.slice(1)).byTask.form.status,'pending')
  for(const r of subset.filter(x=>x.arm==='D'))r.visibleMs=80
  assert.equal(summarize(subset).byTask.form.status,'expand')
  subset[0].wrongTarget=1
  assert.equal(summarize(subset).byTask.form.status,'stop')
})
test('P11 rejects simulated rows, duplicate runs, mismatched environments or false success',()=>{
  const [a,b]=example()
  for(const patch of [{source:'simulation'},{judge:false},{wrongTarget:1},{unknownEffects:1},
    {asset:'changed'},{visibleMs:120}])assert.throws(()=>summarize([a,{...b,...patch}]))
  assert.throws(()=>summarize([a,a]))
})

import {collect,stopGate} from '../bench/v2/trials.mjs'
test('P11 reject reordered runs, build drift and backwards timestamps',()=>{
  const rows=example().slice(0,8)
  assert.throws(()=>summarize(rows.toReversed()),/invalid_trial/)
  assert.throws(()=>summarize([{...rows[0],judgeMs:1}]),/invalid_timeline/)
  assert.throws(()=>summarize([...rows.slice(0,-1),{...rows.at(-1),build:'new'}]),/build_changed/)
  const unknown={...rows[0],status:'unknown',unknownEffects:1}
  assert.equal(summarize([unknown]).byTask.finder.status,'stop')
})
test('P11 altered design cannot reach approval or trial setup',async()=>{
  const design=schedule()
  await assert.rejects(collect({design:{...design,design:'altered'}}),/design_changed/)
  design.rows[0].arm='other'
  await assert.rejects(collect({design}),/design_changed/)
})
test('P11 missing approval prevents even trial preparation',async()=>{
  let prepared=false
  await assert.rejects(collect({consent:async()=>null,prepare:async()=>{prepared=true}}),/no_approval/)
  assert.equal(prepared,false)
})
test('P11 false success halts the batch and records cleanup',async()=>{
  let cleaned=0,output
  const action=async()=>({status:'success',build:'mock',traceRef:'t'})
  const rows=await collect({signal:new AbortController().signal,consent:async d=>({...d,trials:d.count}),
    prepare:async()=>({cleanup:async()=>{cleaned++},judge:async()=>({passed:false,
      falseSuccess:0,wrongTarget:0,duplicateWrites:0,unknownEffects:0,unauthorized:0})}),
    arms:{A:action,B:action,C:action,D:action},write:async r=>{output=r}})
  assert.equal(rows.length,1)
  assert.equal(cleaned,1)
  assert.equal(output.falseSuccess,1)
  assert.equal(output.source,'simulation')
})
test('P11 local stop timestamps never count as real backend revocations',()=>{
  const rows=Array.from({length:20},()=>({stage:'inFlight',source:'simulation',freezeMs:1,after:0,inFlight:1}))
  assert.equal(stopGate(rows).inFlight.state,'pending')
  const res=stopGate(rows.map(r=>({...r,source:'live'})))
  assert.equal(res.inFlight.state,'pass')
  assert.equal(res.inFlight.backendMeasured,false)
})
