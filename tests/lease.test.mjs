import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {requestGate,createManager} from '../drivers/lease.mjs'
import {settings} from '../core/trace.mjs'
const key={turnEpoch:1,build:'b',backendRevision:'r',helperHash:'h',bundleId:'a',pid:1,
  processStart:'t',windowId:9,kind:'window',documentKey:'d',access:'write',drive:false,browser:false,images:false}
function setup(options={},events={}){
  const count={opens:0,closes:0,begins:0,ends:0}
  const manager=createManager({...options,open:async({signal})=>{
    count.opens++
    await events.start?.()
    return {begin(){count.begins++},end(){count.ends++;events.end?.()},
      close(){count.closes++},invoke:async()=>{await events.call?.();signal.throwIfAborted();return 'ok'}}
  }})
  const acquire=(k=key,s=new AbortController().signal)=>manager.acquire({signal:s,key:k,retain:true})
  return {manager,acquire,count}
}
test('safe defaults, three exact writes, every key change and unknown scopes partition connections',async()=>{
  assert.deepEqual(settings({PI_SKYDIVE_PLAN:'x'}),{reuse:'off',plan:'step',trace:'off'})
  const {manager,acquire,count}=setup()
  for(let i=0;i<3;i++){
    const w=await acquire()
    assert.equal(await w.invoke('act_ui'),'ok')
    await w.close()
    await assert.rejects(w.invoke('observe_ui'))
  }
  assert.deepEqual(count,{opens:1,closes:0,begins:3,ends:3})
  for(const [name,value] of Object.entries(key)){
    const prior=count.opens
    await (await acquire({...key,[name]:typeof value==='boolean'?!value:'changed'})).close()
    await (await acquire()).close()
    assert.equal(count.opens,prior+2)
  }
  await (await acquire(null)).close()
  assert.equal(count.opens,count.closes)
  await manager.close()
})
test('old frames, request IDs, sequence, capabilities, different target and generation are rejected',()=>{
  for(const bad of [{generation:1},{leaseId:'other'},{requestId:'r1'},{index:7},{op:'BEGIN'}]){
    const gate=requestGate('l','c')
    const enter=(index,op,generation,extra={})=>{
      gate.enter({op,index,leaseId:'l',requestId:'r'+index,generation,capability:'c',scope:key,...extra})
      gate.leave()
    }
    enter(1,'BEGIN',1);enter(2,'CALL',1);enter(3,'END',1);enter(4,'BEGIN',2)
    assert.throws(()=>enter(5,'CALL',2,bad))
    assert.throws(()=>enter(5,'CALL',2))
  }
  for(const bad of [{scope:{}},{capability:'upgrade'},{generation:1}]){
    const gate=requestGate('l','c')
    for(const [i,op] of ['BEGIN','END'].entries()){
      gate.enter({op,index:i+1,leaseId:'l',requestId:'old'+i,generation:1,capability:'c',scope:key});gate.leave()
    }
    assert.throws(()=>gate.enter({op:'BEGIN',index:3,leaseId:'l',requestId:'new',generation:2,capability:'c',scope:key,...bad}))
  }
})
test('single inflight, concurrent acquire is serialized and idle reap has no pending calls',async()=>{
  const pending=Promise.withResolvers()
  const {manager,acquire,count}=setup({idleMs:15},{call:()=>pending.promise})
  const a=await acquire(),b=acquire()
  const inFlight=a.invoke('observe_ui')
  await assert.rejects(a.invoke('act_ui'),/lease_busy/)
  await sleep(30)
  assert.equal(count.opens,1);assert.equal(count.closes,0)
  pending.resolve()
  await inFlight;await a.close();await (await b).close()
  assert.equal(count.begins,2)
  await sleep(40)
  assert.equal(count.closes,1);assert.equal(manager.active,false)
})
test('late handshake and queued work die on synchronous revoke',async()=>{
  const wait=Promise.withResolvers(),started=Promise.withResolvers()
  const {manager,acquire,count}=setup({},{start(){started.resolve();return wait.promise}})
  const a=acquire(),b=acquire()
  await started.promise
  const drained=manager.close()
  wait.resolve()
  await Promise.all([assert.rejects(a),assert.rejects(b),drained])
  assert.deepEqual(count,{opens:1,closes:1,begins:0,ends:0})
})
test('bad ACK, IPC failure, abort and absolute deadline discard the slot',async()=>{
  for(const method of ['end','call','abort','deadline']){
    const events={[method]:()=>{throw Error('fault')}}
    const {acquire,count}=setup({lifeMs:method==='deadline'?15:150000},events)
    const ctrl=new AbortController()
    const a=await acquire(key,ctrl.signal)
    if(method==='abort')ctrl.abort()
    if(method==='deadline')await sleep(40)
    if(method==='end')await assert.rejects(a.close())
    else{await assert.rejects(a.invoke('act_ui'));await a.close(false)}
    assert.equal(count.closes,1)
  }
})

test('idle liveness loss and insufficient lifetime evict the old worker',async()=>{
  let clock=0,starts=0,closed=0
  const manager=createManager({now:()=>clock,open:async()=>({
    begin(){starts++},end(){},close(){closed++},invoke(){return true},
    health(){throw Error('permission revoked')}
  })})
  const get=()=>manager.acquire({key,signal:new AbortController().signal,retain:true})
  await (await get()).close()
  clock=90000
  await (await get()).close()
  assert.equal(starts,2);assert.equal(closed,1)
  await sleep(1600)
  assert.equal(closed,2)
  assert.equal(manager.active,false)
})
test('failed cleanup quarantines the session and cannot be bypassed with a new scope',async()=>{
  let starts=0
  const manager=createManager({open:async()=>{
    starts++
    return {close(){throw Error('stuck')}}
  }})
  const options={signal:new AbortController().signal,key}
  const one=await manager.acquire(options)
  await assert.rejects(one.close(),/cleanup_failed/)
  await assert.rejects(manager.acquire({...options,key:null}),/cleanup_failed/)
  assert.equal(starts,1)
})
test('no two acquires can inherit the lifetime signal of a finished invocation',async()=>{
  const {count,acquire,manager}=setup()
  const source=new AbortController()
  const one=await acquire(key,source.signal)
  await one.close()
  const other=await acquire()
  source.abort()
  assert.equal(await other.invoke('observe_ui'),'ok')
  await other.close()
  await manager.close()
  assert.equal(count.opens,1)
  assert.equal(count.closes,1)
})
