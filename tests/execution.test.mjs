import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {indexFrame,rebind,sameSubject,compatible} from '../core/anchors.mjs'
import {createFlow} from '../core/flow.mjs'
import {settings} from '../core/trace.mjs'
import {Fault} from '../core/policy.mjs'
import {fixture,form,request,values} from '../bench/v3/fixture.mjs'
import {client} from '../bench/v3/native.mjs'

test('indexed and ordinary frames agree on identity, duplicates, geometry, order and changing refs',async()=>{
  const {api,state}=fixture(4)
  const flow=createFlow(api)
  try{
    await client(flow,form,{userText:request(4)}).call('observe')
    const old=state.frame
    const field=old.nodes.find(n=>n.role==='TextField')
    assert.throws(()=>field.box[1]+=2,TypeError)
    assert.throws(()=>field.label='other',TypeError)
    const check=(a,b)=>[sameSubject(a,b),sameSubject(a,b,{allowNew:true}),compatible(a,b),
      rebind(a,b,field.ref)?.ref,rebind(a,b,field.ref,true)?.ref]
    for(const change of [
      (f,n)=>n.ref='@e9000',
      (f,n)=>n.box[0]+=2,
      f=>f.nodes[2].value='订单 B',
      f=>f.nodes[2].selected=true,
      f=>f.nodes.push({...f.nodes[2],ref:'@e7777',value:'已保存'}),
      (f,n)=>f.nodes.push({...n,ref:'@e7778'},{...n,ref:'@e7779'}),
      (f,n)=>n.parent=f.nodes[1].ref,
      (f,n)=>n.value='partial'
    ]){
      const a=structuredClone(old),b=structuredClone(old)
      change(b,b.nodes.find(n=>n.ref===field.ref))
      const expected=check(a,b)
      indexFrame(b)
      assert.deepEqual(check(old,b),expected)
      assert.deepEqual(check(old,b),expected)
      assert.deepEqual(check(old,{...b,nodes:b.nodes.slice()}),expected)
    }
  }finally{await flow.stop()}
})

const pilot={PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_DIRECT_REUSE:'1',PI_SKYDIVE_DIRECT_READBACK:'early'}
async function run({env={},n=4,profile=true,hook,process,frame,update,delay=2,mark}={}){
  const {api,state}=fixture(n,{delay,hook})
  if(!profile)api.verifiedProfile=async()=>undefined
  const events=[],open=api.openDaily,running=api.runningApp
  let observations=0,processes=0
  api.runningApp=async()=>{
    processes++
    return {...await running(),...await process?.(processes,state)}
  }
  api.openDaily=async opts=>{
    const worker=await open(opts)
    return {...worker,async invoke(name,...args){
      if(name==='observe_ui')observations++
      const result=await worker.invoke(name,...args)
      if(result.frame)frame?.(name,result,state,observations)
      return result
    }}
  }
  const config=settings({...pilot,PI_SKYDIVE_TRACE:'metrics',...env})
  const flow=createFlow(api,{config,sink:e=>{events.push(e.name);mark?.(e,flow)}})
  const c=client(flow,form,{userText:request(n),update:u=>update?.(state,u,flow)})
  try{
    await c.call('observe')
    const result=await c.call('run',c.view.nextRun)
    return {observations,processes,result,state,events,probes:events.filter(e=>e==='readbackProbe').length}
  }finally{await flow.stop();assert.equal(state.opens,state.closes)}
}

test('fallback all disables indexing and pilots without removing user restrictions',async()=>{
  const {api,state}=fixture(4)
  const flow=createFlow(api,{config:settings({...pilot,PI_SKYDIVE_SIDEBAR:'isolated'})})
  try{
    await flow.disable('all')
    await flow.reset()
    assert.equal(flow.config.index,false)
    for(const key of ['directReuse','earlyReadback','sidebar'])assert.equal(flow.config[key],undefined)
    assert.equal(flow.config.plan,'step')
    assert.equal(flow.config.reuse,'off')
    const c=client(flow,form,{userText:'只读，不要填写'})
    await c.call('observe')
    const ref=c.view.controls.find(n=>n.role==='TextField').ref
    assert.equal((await c.call('act',{action:{action:'setText',ref,text:'other'}})).reason,'user_restricted')
    assert.equal(state.writes.length,0)
  }finally{await flow.stop()}
})

test('independent pilots retain four writes, four receipts, every process check and a separate final observation',async()=>{
  for(const [options,count,early] of [
    [{},7,3],
    [{env:{PI_SKYDIVE_DIRECT_REUSE:'0'}},11,3],
    [{env:{PI_SKYDIVE_DIRECT_READBACK:'off'}},7,0],
    [{env:{PI_SKYDIVE_INDEX:'off'}},7,3],
    [{profile:false},11,0],
    [{env:{PI_SKYDIVE_REUSE:'off'}},11,0],
    [{n:2},7,0]
  ]){
    const {observations,processes,result,state,probes}=await run(options)
    const n=options.n??4
    assert.equal(result.state,'verified',result.reason)
    assert.equal(observations,count)
    assert.equal(processes,n+2)
    assert.equal(probes,early)
    assert.equal(result.verified,n)
    assert.equal(result.unknown,0)
    assert.deepEqual(state.values,values.slice(0,n))
    assert.deepEqual(state.writes.map(w=>w.j),Array.from({length:n},(_,i)=>i))
  }
})

test('a stale process lookup refreshes and rebinds before sending or stops on a changed field',async()=>{
  for(const change of [false,true]){
    const {observations,result,state}=await run({process:async(i,s)=>{
      if(i===3){await sleep(115);if(change)s.values[0]='external'}
    }})
    assert.equal(result.state,change?'paused':'verified',result.reason)
    assert.equal(observations,change?3:8)
    assert.equal(state.writes.length,change?0:4)
  }
})

test('an early AX response only triggers observation, with one delayed read for a lagging value',async()=>{
  for(const stale of ['once','forever','ack']){
    const {observations,result,state,probes}=await run({frame:(name,r,s,count)=>{
      if(stale==='ack'){if(name==='act_ui')r.outcome='unknown';return}
      if(name==='observe_ui'&&s.writes.length===1&&(stale==='forever'||count===3))
        r.frame.nodes.find(n=>n.role==='TextField').value=''
    }})
    assert.equal(result.state,stale==='forever'?'unverified':'verified',result.reason)
    assert.equal(observations,stale==='forever'?4:stale==='once'?8:7)
    assert.equal(probes,stale==='ack'?0:stale==='once'?3:1)
    assert.equal(state.writes.length,stale==='forever'?1:4)
  }
})

const ordinary={profile:false,delay:50,env:{PI_SKYDIVE_DIRECT_REUSE:'0',PI_SKYDIVE_DIRECT_READBACK:'off'}}
test('adaptive readback retains preflights and final checks and skips the last pending field',async()=>{
  for(const mode of ['normal','fixed','unknown','prefilled','wrong-delivery']){
    const t=await run({...ordinary,env:{...ordinary.env,PI_SKYDIVE_READBACK:mode==='fixed'?'fixed':undefined},
      hook(phase,s){if(mode==='prefilled'&&phase==='start')s.values[3]=values[3]},
      frame(name,r){
        if(name!=='act_ui')return
        if(mode==='unknown')r.outcome='unknown'
        if(mode==='wrong-delivery')r.delivery='pid'
      }})
    const count=mode==='prefilled'?3:4
    assert.equal(t.result.state,'verified',t.result.reason)
    assert.equal(t.state.writes.length,count)
    assert.equal(t.observations,3+count*2)
    assert.equal(t.events.filter(k=>k==='readbackEarly').length,mode==='normal'?3:mode==='prefilled'?2:0)
    assert.deepEqual(t.events.slice(t.events.lastIndexOf('readbackOK')).filter(k=>k==='observeReady'||k==='finalVerify'),
      ['observeReady','finalVerify'])
  }
})

test('adaptive readback polls only the old value, backs off for this run and never repeats a write',async()=>{
  for(const stale of [1,2,3]){
    let samples=0
    const t=await run({...ordinary,n:3,frame(name,r,s){
      if(name==='observe_ui'&&s.writes.length===1&&++samples<=stale)
        r.frame.nodes.find(n=>n.role==='TextField').value=''
    }})
    assert.equal(t.result.state,stale===3?'unverified':'verified',t.result.reason)
    assert.deepEqual(t.state.writes.map(x=>x.j),stale===3?[0]:[0,1,2])
    assert.equal(t.events.filter(k=>k==='readbackEarly').length,1)
    assert.equal(t.events.filter(k=>k==='readbackLag').length,1)
    assert.equal(t.observations,stale===3?6:9+stale)
  }
})

test('a late final value can settle, a conflicting intermediate value or cancellation cannot be polled away',async()=>{
  for(const mode of ['final','partial','subject','moved','stop']){
    let samples=0
    const t=await run({...ordinary,n:2,frame(name,r,s){
      if(name!=='observe_ui'||s.writes.length!==(mode==='final'?2:1)||++samples>1)return
      const fields=r.frame.nodes.filter(n=>n.role==='TextField')
      fields[mode==='final'?1:0].value=mode==='partial'?'VAL':''
      if(mode==='subject')r.frame.nodes[2].value='订单 B'
      if(mode==='moved')fields[1].focus=true
    },mark(e,flow){if(mode==='stop'&&e.name==='readbackLag')void flow.stop()}})
    assert.equal(t.result.state,mode==='final'?'verified':'unverified',mode)
    assert.deepEqual(t.state.writes.map(x=>x.j),mode==='final'?[0,1]:[0])
    if(mode!=='final')assert.equal(samples,1)
    if(mode==='stop')assert.equal(t.result.reason,'cancelled')
  }
})

test('pilot stops on drift, cancellation, process replacement and unknown delivery without replay',async()=>{
  for(const mutate of [s=>s.overlay=true,s=>s.subject='订单 B',s=>s.duplicate=true,
    s=>s.values[1]='external',()=>{throw new Fault('lost_ack')}]){
    const {state,result}=await run({hook:(phase,s)=>{if(phase==='effect')mutate(s)}})
    assert.equal(result.state,'unverified')
    assert.equal(result.unknown,1)
    assert.equal(state.writes.length,1)
  }
  const switched=await run({process:i=>i===4?{processStart:'other'}:undefined})
  assert.equal(switched.result.reason,'target_changed')
  assert.equal(switched.state.writes.length,1)
  const stopped=await run({update:(s,u,flow)=>{if(u.details.verified===1)void flow.stop()}})
  assert.equal(stopped.result.reason,'cancelled')
  assert.equal(stopped.state.writes.length,1)
})

test('a late external edit after the fourth receipt prevents success',async()=>{
  const {result,state}=await run({update:(s,u)=>{if(u.details.verified===4)s.values[0]='late edit'}})
  assert.equal(result.state,'paused')
  assert.equal(state.writes.length,4)
  assert.equal(state.values[0],'late edit')
})

test('binding paths remain exact while subject paths normalize ancestors and track selected text',()=>{
  const root={bundleId:'demo',pid:1,windowId:1,kind:'window',title:'Demo'}
  const n=(ref,role,label,parent)=>({ref,role,label,parent,identifier:'',value:'',can:[],box:[1,2,60,12]})
  const a={root,size:[100,100],nodes:[n('@e1','Group',' Café '),n('@e2','StaticText','订单','@e1'),
    {...n('@e3','TextField','城市','@e1'),can:['setText']}]}
  const b=structuredClone(a)
  b.nodes[0].label='Cafe\u0301'
  indexFrame(a)
  indexFrame(b)
  assert.equal(sameSubject(a,b),true)
  assert.equal(rebind(a,b,'@e3'),undefined)
  for(const selected of [false,true]){
    const old=structuredClone(a)
    old.nodes[2].selected=selected
    const fresh=structuredClone(old)
    fresh.nodes[2].value='杭州'
    indexFrame(old)
    indexFrame(fresh)
    assert.equal(compatible(old,fresh),false)
    assert.equal(compatible(old,fresh,new Map([['@e3','杭州']])),true)
    assert.equal(compatible(old,fresh,new Map([['@e3','苏州']])),false)
  }
})
