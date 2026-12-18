import test from 'node:test'
import assert from 'node:assert/strict'
import {serialWriter} from '../core/serial-writer.mjs'
import {mixed,decide} from '../bench/v3/mixed.mjs'

test('synchronous discard wakes blocked admission before active writer finishes',async()=>{
  const latch=Promise.withResolvers(),calls=[]
  const w=serialWriter({signal:new AbortController().signal,trace:{mark(){}},fail:assert.fail,
    step:async n=>{calls.push(n);await latch.promise}})
  await w.offer(1);await w.offer(2)
  const waiting=w.offer(3)
  w.discardPending()
  await assert.rejects(waiting,/cancelled/)
  latch.resolve()
  await w.close()
  assert.deepEqual(calls,[1])
})
test('stream advances on new controls, discarding an already queued action',async()=>{
  const {result,state,events}=await mixed({mode:'stream',delay:15,script:view=>{
    const steps=decide(view)
    return view.epoch===1?[steps[1],steps[0],steps[2]]:steps
  }}).run()
  assert.equal(result.state,'verified',JSON.stringify(result))
  assert.equal(result.peakQueue,1)
  assert.equal(result.rounds,2)
  assert.deepEqual(state.operations.map(r=>r[1]),['显示配送','分类','自提'])
  assert.equal(events.filter(e=>e.name==='admitted').length,4)
})
test('early stop and bad tails preserve verified effects without repeating them',async()=>{
  const first=await mixed({mode:'stream',gap:12}).run()
  assert.equal(first.result.state,'verified')
  assert.equal(first.result.stopReason,'goal_met_early')
  const bad=await mixed({mode:'stream',gap:15,script:v=>[decide(v)[0],'bad\n']}).run()
  assert.equal(bad.result.verified,1)
  assert.equal(bad.result.state,'paused')
  assert.equal(bad.state.operations.length,1)
})
test('old aliases are rejected after a change of generation',async()=>{
  const {result,state}=await mixed({mode:'stream',script:v=>{
    const steps=decide(v)
    if(v.epoch===2)steps[0].at='e1_1'
    return steps
  }}).run()
  assert.equal(result.reason,'invalid_binding')
  assert.equal(state.operations.length,2)
})
test('stop during the first receiver effect prevents queued presses',async()=>{
  let f
  f=mixed({mode:'stream',hook:phase=>{if(phase==='effect')void f.flow.stop()}})
  const {state,result}=await f.run()
  assert.equal(state.operations.length,1)
  assert.equal(result.unknown,1)
})
test('a condition may wait for an exact new label without dispatching any input',async()=>{
  const {result,state}=await mixed({mode:'stream',text:'在 SkydiveBench 中等待「就绪」出现，核对后停止',
    modify(f,s){if(s.reads>=4)f.nodes.push({ref:'@e999',role:'StaticText',label:'就绪',value:'',identifier:'ready',
      parent:f.nodes[0].ref,can:[],ocr:[]})}}).run()
  assert.equal(result.state,'verified',JSON.stringify(result))
  assert.equal(state.operations.length,0)
})
