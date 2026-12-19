import test from 'node:test'
import assert from 'node:assert/strict'
import {createFlow} from '../core/flow.mjs'
import {client} from '../bench/v3/native.mjs'
import {fixture,form,request,values,configFor} from '../bench/v3/fixture.mjs'

async function trial(n,{userText=request(n),init,options={},params={},tamper}={}){
  const {api,state}=fixture(n,options)
  api.verifiedProfile=async()=>undefined
  init?.(state)
  const flow=createFlow(api,{config:configFor('F')})
  const extra={userText,userEntry:'msg1'}
  const c=client(flow,form,extra)
  try{
    await c.call('observe')
    const mode=c.view.recommendedMode
    tamper?.(extra)
    const r=await c.call('run',{mode:'direct',...params})
    return {mode,r,state}
  }finally{await flow.stop();assert.equal(state.opens,state.closes)}
}

test('direct runs without an inner provider, including already satisfied fields',async()=>{
  for(const n of [2,4,6])for(const skip of [0,1,n]){
    const {mode,r,state}=await trial(n,{init:s=>s.values.splice(0,skip,...values.slice(0,skip))})
    assert.equal(mode,'direct')
    assert.equal(r.state,'verified',r.reason)
    assert.equal(r.skipped,skip)
    assert.equal(r.attempts,n-skip)
    assert.equal(r.verified,n)
    assert.equal(r.modelRequests,0)
    assert.equal(r.rounds,0)
    assert.equal(r.usage,null)
    assert.deepEqual(state.values,values.slice(0,n))
    assert.ok(state.reads>=3)
    assert.doesNotMatch(JSON.stringify(r),/VAL-|负责人/)
  }
})
test('direct is bound to the original message and exact shape, never to proposed values',async()=>{
  for(const bad of [{userText:'不要'+request(2)},{tamper:e=>e.userEntry='msg2'},
    {userText:request(2,true)},{params:{targets:[]}},{params:{limits:{rounds:4}}},
    {params:{limits:{writes:1}}},{params:{goal:request(2)}}]){
    const {r,state}=await trial(2,bad)
    assert.equal(r.state,'paused');assert.equal(state.writes.length,0)
  }
})
test('direct stops at the first lost invariant and never overwrites an external change',async()=>{
  for(const mutate of [s=>s.overlay=true,s=>s.duplicate=true,s=>s.subject='订单 B',s=>s.values[1]='external']){
    const {r,state}=await trial(2,{options:{hook:(k,s)=>{if(k==='effect')mutate(s)}}})
    assert.equal(r.state,'unverified')
    assert.equal(r.unknown,1)
    assert.equal(state.writes.length,1)
  }
})

test('recommended runs have one complete argument object and cannot be replaced by act',async()=>{
  for(const act of [false,true]){
    const {api,state}=fixture(2)
    const flow=createFlow(api,{config:configFor('F')})
    const c=client(flow,form,{userText:request(2),userEntry:'u1'})
    try{
      await c.call('observe')
      const {nextRun,frame}=c.view
      assert.deepEqual(nextRun,{version:3,appHint:form.appHint,windowId:form.windowId,frame,op:'run',mode:'direct'})
      const r=act?await c.call('act',{action:{action:'setText',ref:'@e2',text:values[0]}}):await c.call('run',nextRun)
      assert.equal(act?r.reason:r.state,act?'run_required':'verified')
      assert.equal(state.writes.length,act?0:2)
    }finally{await flow.stop()}
  }
})

function requestFor(id,api){
  const name='dive_task',other={name:'other'}
  if(api==='chat')return {tools:[other,{type:'function',function:{name,parameters:{}}}],messages:[
    {role:'assistant',tool_calls:[{id,type:'function',function:{name}}]},
    {role:'tool',tool_call_id:id,content:'observed'}]}
  if(api==='responses')return {tools:[other,{type:'function',name,parameters:{}}],input:[
    {type:'function_call',call_id:id,name},{type:'function_call_output',call_id:id,output:'observed'}]}
  return {tools:[other,{name,input_schema:{},cache_control:{type:'ephemeral'}}],messages:[
    {role:'assistant',content:[{type:'thinking'},{type:'tool_use',name,id}]},
    {role:'user',content:[{type:'tool_result',tool_use_id:id,is_error:false}]}]}
}

test('only the matching live observation narrows the provider schema to its exact nextRun',async()=>{
  const {api,state}=fixture(2)
  const flow=createFlow(api,{config:configFor('F')})
  const c=client(flow,form,{userText:request(2)})
  try{
    await c.call('observe')
    for(const api of ['messages','chat','responses']){
      const payload=requestFor('call-1',api)
      const before=structuredClone(payload)
      const out=flow.answerRequest(payload)
      assert.ok(out,api)
      const [other,tool]=out.tools
      const schema=tool.input_schema??tool.function?.parameters??tool.parameters
      assert.deepEqual(Object.keys(schema.properties).sort(),Object.keys(c.view.nextRun).sort())
      assert.deepEqual(schema.required.slice().sort(),Object.keys(c.view.nextRun).sort())
      for(const [k,v] of Object.entries(c.view.nextRun))assert.deepEqual(schema.properties[k].enum,[v])
      assert.equal(schema.additionalProperties,false)
      assert.equal(out.tool_choice,undefined)
      assert.equal(other,payload.tools[0])
      assert.deepEqual(tool.cache_control,payload.tools[1].cache_control)
      assert.deepEqual(payload,before)
      assert.equal(flow.answerRequest(requestFor('unknown',api)),undefined)
    }
    assert.deepEqual(state.writes,[])
    assert.equal((await c.call('run',c.view.nextRun)).state,'verified')
    assert.equal(flow.answerRequest(requestFor('call-1')),undefined)
    assert.equal(state.writes.length,2)
  }finally{await flow.stop()}
})

test('no nextRun projection on mixed calls, errors, new user input, reset or a replaced ticket',async()=>{
  const {api}=fixture(2)
  const flow=createFlow(api,{config:configFor('F')})
  const c=client(flow,form,{userText:request(2)})
  try{
    await c.call('observe')
    for(const change of [
      p=>p.messages[0].content.push({type:'tool_use',id:'two',name:'other'}),
      p=>p.messages[1].content.push({type:'text',text:'wait'}),
      p=>p.messages[1].content[0].is_error=true,
      p=>p.messages[0].content[1].name='other',
      p=>p.messages.push({role:'user',content:'wait'}),
      p=>p.tools.push(p.tools[1])
    ]){
      const payload=requestFor('call-1')
      change(payload)
      assert.equal(flow.answerRequest(payload),undefined)
    }
    await c.call('observe')
    assert.equal(flow.answerRequest(requestFor('call-1')),undefined)
    assert.ok(flow.answerRequest(requestFor('call-2')))
    await flow.reset()
    assert.equal(flow.answerRequest(requestFor('call-2')),undefined)
  }finally{await flow.stop()}
})

test('a noncompliant act still burns its grant and never replays it as a run',async()=>{
  const {api,state}=fixture(2)
  const flow=createFlow(api,{config:configFor('F')})
  const c=client(flow,form,{userText:request(2)})
  try{
    await c.call('observe')
    const raw=c.view.nextRun
    assert.equal((await c.call('act',{action:{action:'setText',ref:'@e2',text:values[0]}})).reason,'run_required')
    assert.equal(flow.answerRequest(requestFor('call-1')),undefined)
    const retry=await flow.run({id:'retry',raw,userText:request(2)})
    assert.equal(retry.details.reason,'stale_frame')
    assert.deepEqual(state.writes,[])
  }finally{await flow.stop()}
})
