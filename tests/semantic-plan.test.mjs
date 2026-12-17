import test from 'node:test'
import assert from 'node:assert/strict'
import {mixed,decide} from '../bench/v3/mixed.mjs'

test('same goal, different initial states, independent receiver and fresh aliases',async()=>{
  for(const [opts,calls,writes] of [[{},2,3],[{opened:true},1,2],[{opened:true,pick:true,value:'蓝组'},0,0]]){
    const {result,state,payloads,offered}=await mixed(opts).run()
    assert.equal(offered,'autonomous')
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.equal(payloads.length,calls)
    assert.equal(state.operations.length,writes)
    assert.equal(state.pick,true);assert.equal(state.values[0],'蓝组')
    assert.doesNotMatch(JSON.stringify(payloads),/蓝组|订单|@e|SkydiveBench/)
    if(calls===2){
      assert.doesNotMatch(payloads[0].messages[0].content,/RadioButton/)
      assert.doesNotMatch(payloads[1].messages[0].content,/e1_/)
    }
  }
})
test('shadow has no writable connection, batch forbids bad tails, pauses, future refs, arbitrary values',async()=>{
  for(const options of [{mode:'shadow'},{disabled:true},{mixed:true},{opened:true,duplicate:true},
    {script:v=>[...decide(v).slice(0,-1),{op:'pause',reason:'blocked'}]},
    {script:v=>[...decide(v),'bad\n']},{script:v=>[{...decide(v)[0],value:'evil'},...decide(v).slice(1)]},
    {script:v=>[{...decide(v)[0],at:'e2_1'},...decide(v).slice(1)]}]){
    const {state,result}=await mixed(options).run()
    assert.equal(result.state,'paused')
    assert.equal(state.operations.length,0)
    if(options.mode==='shadow')assert.ok(state.access.every(w=>!w))
  }
})
test('an unexpected transition, lost ack or ambiguous new group ends writes',async()=>{
  for(const options of [{change:s=>s.subject='订单 B'},{lost:true},{duplicate:true}]){
    const {result,state}=await mixed(options).run()
    assert.equal(state.operations.length,2)
    assert.equal(result.state,'unverified',JSON.stringify(result))
    assert.equal(result.unknown,1)
    assert.equal(state.pick,false)
  }
})
