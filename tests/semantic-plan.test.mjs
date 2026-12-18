import test from 'node:test'
import assert from 'node:assert/strict'
import {client} from '../bench/v3/native.mjs'
import {form,model} from '../bench/v3/fixture.mjs'
import {mixed,decide,mixedText} from '../bench/v3/mixed.mjs'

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

test('missing control roles and a missing new generation of options cannot grant a blind press',async()=>{
  const stripped=await mixed({modify(f){
    for(const n of f.nodes)if(n.role==='CheckBox')n.role='Unknown'
  }}).run()
  assert.equal(stripped.state.operations.length,0)
  assert.equal(stripped.payloads.length,0)
  const lost=await mixed({modify(f){
    f.nodes=f.nodes.filter(n=>!['RadioGroup','RadioButton'].includes(n.role))
  }}).run()
  assert.equal(lost.state.pick,false)
  assert.equal(lost.state.operations.length,2)
  assert.notEqual(lost.result.state,'verified')
})

test('partial refresh needs a real dependency and only the new generation can finish',async()=>{
  const ok=await mixed({script:v=>v.epoch===1?decide(v).slice(1):decide(v)}).run()
  assert.equal(ok.result.state,'verified')
  assert.deepEqual(ok.state.operations.map(([,label])=>label),['显示配送','分类','自提'])
  const bad=await mixed({script:v=>[decide(v)[0],{op:'refresh'}]}).run()
  assert.equal(bad.result.reason,'invalid_terminal')
  assert.deepEqual(bad.state.operations,[])
})

test('an ambiguous or disabled checkbox blocks an alternative raw step for this request',async()=>{
  const {flow,state}=mixed({disabled:true})
  const c=client(flow,form,{ctx:model().ctx,userText:mixedText})
  try{
    await c.call('observe')
    assert.equal(c.view.pause,'unsupported_state')
    const ref=c.view.controls.find(n=>n.role==='TextField'&&n.label==='分类').ref
    const r=await c.call('act',{action:{action:'setText',ref,text:'蓝组'}})
    assert.equal(r.reason,'unsupported_state')
    assert.equal(state.operations.length,0)
  }finally{await flow.stop()}
})

test('shadow blocks a followup raw write after a read-only plan',async()=>{
  const {flow,state}=mixed({mode:'shadow'})
  const c=client(flow,form,{ctx:model({chunks:(_,v)=>decide(v).map(line=>JSON.stringify(line)+'\n')}).ctx,userText:mixedText})
  try{
    await c.call('observe')
    assert.equal((await c.call('run',{mode:'autonomous'})).reason,'shadow_only')
    assert.equal(flow.readOnly,true)
    await c.call('observe',{vision:true})
    assert.ok(state.access.every(w=>!w))
    assert.deepEqual(state.operations,[])
  }finally{await flow.stop()}
})
