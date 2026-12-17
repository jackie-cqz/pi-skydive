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
