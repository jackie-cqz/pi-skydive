import {compileLocalTask} from '../core/local-commands.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import { runDynamic } from '../core/dynamic.mjs'
import { compileTask } from '../core/task-v2.mjs'
import { Decoder } from '../core/stream.mjs'
import { interlock,createBackend,diagnose,releaseRevision } from '../drivers/pi-computer-use.mjs'
import { world,root,request,setup,planner,node } from './v2/world.mjs'
import { roots,parseTree,locate } from '../core/observe.mjs'
import { createSession,testedPi } from '../core/session.mjs'

const signal=new AbortController().signal
const run=async(fault,options)=>runDynamic({...await setup(fault),plan:planner,...options})
const capture=(windows=[root])=>({windows,totalMatches:windows.length,returned:windows.length,hasMore:false})
const details=d=>({isError:false,result:{details:d,content:[]}})
test('P6 published 0.5.1 uses semantic mode without the newer Git-only detail argument',async()=>{
  const scene=world(),driver=createBackend(scene.invoke,{sourceRevision:releaseRevision})
  const [win]=await driver.find({},signal)
  await driver.bind(win,signal)
  assert.deepEqual(scene.calls[1].args,{root:'@r1',mode:'semantic'})
  assert.throws(()=>createBackend(scene.invoke,{sourceRevision:'other'}),/backend_drift/)
  driver.close()
})
test('P10 semantic actions refuse extra coordinates, raw keys and invalid text before dispatch',async()=>{
  const {driver,initial}=await setup()
  const item=initial.nodes[1]
  for(const action of [{action:'setText',text:'a',x:4},{action:'setText',text:'\0'},
    {action:'keypress',keys:['left']},{action:'click'},{action:'scroll',scrollY:Infinity}])
    await assert.rejects(driver.act(initial,item,{ref:item.ref,...action},signal),/unsupported_action/)
  assert.equal(driver.counts.writes,0)
})
test('P6 scopes calls to one parent, input, name and use',async()=>{
  const gate=interlock()
  const event={toolName:'act_ui',input:{stateId:'s0'},parentToolCallId:'parent'}
  const ctx={executeTool:async()=>{
    for(const e of [{...event,input:{}},{...event,parentToolCallId:'spoof'},{...event,toolName:'read_text'}])
      assert.ok(gate.check(e).block)
    assert.equal(gate.check(event),undefined)
    assert.ok(gate.check(event).block)
    return true
  }}
  assert.ok(gate.check(event).block)
  assert.equal(await gate.invoke(ctx,'parent','act_ui',event.input,signal),true)
  assert.ok(gate.check(event).block)
  await assert.rejects(gate.invoke({executeTool:async()=>true},'parent','act_ui',event.input,signal),/missing_call_hook/)
  gate.shutdown()
  await assert.rejects(gate.invoke(ctx,'parent','act_ui',event.input,signal),/desktop_scope/)
})
test('P6 rejects wrong package origins and callable collisions',()=>{
  const t={name:'find_roots',sourceInfo:{path:import.meta.filename}}
  for(const [list,callable,status] of [[[],[],'missing_backend'],[[t,t],[t],'duplicate_tool'],[[t],[],'tool_unavailable'],
    [[t],[t,t],'tool_unavailable'],[[t],[t],'wrong_source']])assert.equal(diagnose(list,callable,[t.name]).status,status)
})
test('P6 complete set, identity and visibility before title',()=>{
  assert.throws(()=>roots({...capture(),hasMore:true},{}),/incomplete_roots/)
  assert.throws(()=>roots({...capture(),totalMatches:2},{}),/incomplete_roots/)
  assert.throws(()=>roots(capture([root,root]),{}),/ambiguous_root/)
  assert.throws(()=>roots(capture(),{bundleId:'another'}),/invalid_root/)
  assert.equal(roots(capture([{...root,isMinimized:true}]),{})[0].available,false)
  assert.equal(roots(capture([root,{...root,windowId:42,windowRef:'@r2'}]),{}).length,2)
})
test('P6 truncated or secure outlines never establish uniqueness',()=>{
  const n=node('AXTextField','A','',{ref:'@e1',truncated:true})
  assert.throws(()=>locate(parseTree({root:n}),{role:'field',label:'A'}),/truncated/)
  assert.throws(()=>parseTree({root:{...n,subrole:'AXSecureTextField'}}),/protected/)
  assert.throws(()=>parseTree({root:{...n,children:[n]}}),/malformed/)
})
test('P6 rejects cached refs and target swaps',async()=>{
  const {initial,driver}=await setup()
  const current=await driver.observe(signal)
  await assert.rejects(driver.inspect(initial,initial.nodes[1],signal),/stale_state/)
  await assert.rejects(driver.inspect(current,initial.nodes[1],signal),/stale_ref/)
  await assert.rejects(driver.act(current,initial.nodes[1],{action:'press'},signal),/stale_ref/)
  const r=await run('focus')
  assert.equal(r.state,'unverified')
  assert.equal(r.reason,'target_changed')
  assert.equal(r.writes,1)
})
test('P6 read_text paginates Unicode using code points and retains provenance',async()=>{
  const calls=[]
  const {driver,initial}=await setup(null,next=>async(tool,args)=>{
    if(tool!=='read_text')return next(tool,args)
    calls.push(args)
    return details({tool,ref:args.ref,offset:args.offset,...(args.stateId?{totalChars:3}:
      {totalBytes:10,limit:args.offset?3:7,complete:true}),hasMore:!args.offset,text:args.offset?'好':'🪂你'})
  })
  assert.deepEqual(await driver.readText(initial,initial.nodes[1],signal),{text:'🪂你好',historical:false,stateId:initial.id})
  assert.deepEqual(await driver.readText(initial,'@o21',signal),{text:'🪂你好',historical:true,stateId:null})
  assert.deepEqual(calls.map(c=>c.offset),[0,2,0,7])
  assert.ok(!('stateId' in calls[2]))
})
test('P6 unexpected image, missing capture and CDP are rejected',async()=>{
  for(const [patch,error] of [[{capture:null},/invalid_capture/],[{kind:'browser_page'},/invalid_capture/],
    [{view:'diff',baseStateId:'s999'},/stale_base/]]) {
    await assert.rejects(setup(null,next=>async(name,args)=>{
      const out=await next(name,args)
      if(name==='observe_ui')Object.assign(out.result.details,patch)
      return out
    }),error)
  }
  const {invoke}=world()
  const driver=createBackend(async(...args)=>{
    const d=await invoke(...args)
    if(args[0]==='observe_ui')d.result.content.push({type:'image'})
    return d
  })
  const [w]=await driver.find({},signal)
  await assert.rejects(driver.bind(w,signal),/unexpected_image/)
})
test('P6 only explicit semantic observation by default',async()=>{
  const scene=world(),d=createBackend(scene.invoke)
  const [w]=await d.find({},signal)
  const f=await d.bind(w,signal)
  assert.deepEqual(scene.calls[1].args,{root:'@r1',mode:'semantic',detail:'outline'})
  await assert.rejects(d.search(f,'分类',signal),/capture_disabled/)
  await assert.rejects(d.act(f,f.nodes[1],{action:'setText',ref:f.nodes[1].ref,text:'A'},signal),/write_disabled/)
  assert.equal(d.counts.writes,0)
})
test('P7 dynamic, buffered and fixed plans share fresh bindings and final reads',async()=>{
  for(const options of [{plan:planner},{plan:planner,mode:'batch'},{}]) {
    const x=await setup()
    const report=await runDynamic({...x,...options})
    assert.equal(report.state,'simulation')
    assert.equal(report.modelRequests,options.plan?2:0)
    assert.equal(report.verified,3)
    assert.deepEqual(x.scene.values(),['蓝组','K-11'])
    assert.ok(!x.scene.views[0].includes('代号'))
    assert.deepEqual(x.scene.writes,['分类','代号'])
    assert.equal(x.scene.calls.at(-1).tool,'observe_ui')
    assert.doesNotMatch(JSON.stringify(report),/K-11|private|蓝组/)
  }
})
test('P7 stops on ambiguity and does not report a wait timeout as a write',async()=>{
  for(const [fault,state,reason] of [['duplicate','paused','ambiguous'],['lost','unverified','unverified_action'],
    ['timeout','paused','wait_timeout']]) {
    const out=await run(fault)
    assert.deepEqual([out.state,out.reason,out.writes],[state,reason,1])
  }
})
test('P7 same goal repeated before dispatch skips values already correct',async()=>{
  const x=await setup()
  const task=compileTask({...request,steps:[{...request.steps[0],value:'蓝组'}]})
  const r=await runDynamic({...x,task,plan:async function*(args) {
    const row=JSON.stringify(args.view[0].intent)+'\n'
    yield {type:'text_start',contentIndex:0}
    yield {type:'text_delta',contentIndex:0,delta:row+row+'{"op":"finish"}\n'}
    yield {type:'text_end',contentIndex:0}
    yield {type:'done',reason:'stop'}
  }})
  assert.equal(r.state,'simulation')
  assert.equal(r.writes,1)
})
test('P7 queued writes are discarded on cancellation during a blocked tool',async()=>{
  const ac=new AbortController()
  const x=await setup(null,next=>async(...args)=>{
    if(args[0]==='act_ui') {ac.abort();return new Promise(()=>{})}
    return next(...args)
  })
  const r=await runDynamic({...x,signal:ac.signal,plan:planner})
  assert.deepEqual([r.state,r.reason,r.unknown,r.writes],['unverified','cancelled',1,1])
})
test('P7 empty refresh bursts bounded independently of changing state numbers',async()=>{
  const r=await run(null,{rounds:12,plan:async function*(){
    yield {type:'text_start',contentIndex:0}
    yield {type:'text_delta',contentIndex:0,delta:'{"op":"refresh"}\n'}
    yield {type:'text_end',contentIndex:0}
    yield {type:'done',reason:'stop'}
  }})
  assert.equal(r.reason,'no_progress')
  assert.equal(r.writes,0)
})
test('P7 expired lease and early finish do not authorize input',async()=>{
  const stale=await run(null,{leaseStart:-40000})
  assert.equal(stale.reason,'lease_expired')
  const done=await run(null,{plan:async function*(){
    yield {type:'text_start',contentIndex:0}
    yield {type:'text_delta',contentIndex:0,delta:'{"op":"finish"}\n'}
    yield {type:'text_end',contentIndex:0}
    yield {type:'done',reason:'stop'}
  }})
  assert.equal(done.reason,'incomplete_goal')
  assert.equal(stale.writes+done.writes,0)
})
test('P7 natural language, unresolved constraints and strict plans',()=>{
  assert.equal(compileLocalTask({...request,steps:undefined,goal:'将负责人从小李改为小王'}).rules[0].value,'小王')
  assert.ok(compileTask({...request,steps:undefined}).previewOnly)
  assert.ok(compileTask({...request,constraints:['只读']}).previewOnly)
  for(const patch of [{mode:'write'},{steps:[{...request.steps[0],ref:'@e1'}]},{appHint:'Terminal'},
    {goal:'密码'},{steps:[{op:'shell',role:'button',label:'执行'}]}])assert.throws(()=>compileTask({...request,...patch}))
})
test('P7 dynamic decoder rejects extra lines after refresh including a partial line',()=>{
  for(const tail of ['{"op":"finish"}\n','{','{"x":1,"x":2}\n']) {
    const d=new Decoder({},0,'stream',x=>x)
    assert.throws(()=>{
      Array.from(d.feed({type:'text_start',contentIndex:0}))
      Array.from(d.feed({type:'text_delta',contentIndex:0,delta:'{"op":"refresh"}\n'+tail}))
      Array.from(d.feed({type:'text_end',contentIndex:0}));d.end()
    })
  }
})
test('P7 session history bounded to 20 entries and cleared on shutdown',async()=>{
  const session=createSession(testedPi)
  const ctx={mode:'tui',hasUI:true,ui:{setStatus(){},select:async(_,choices)=>choices[0]}}
  for(let i=0;i<21;i++)await session.v2({ctx,raw:request})
  assert.equal(session.history().length,20)
  assert.doesNotMatch(JSON.stringify(session.history()),/蓝组|K-11|分类/)
  session.shutdown()
  assert.equal(session.history().length,0)
})
test('P6 re-issued root reference follows the same native identity only',async()=>{
  const observed=[]
  const x=await setup(null,next=>async(tool,args)=>{
    const out=await next(tool,args)
    if(tool==='observe_ui'){
      observed.push(args.root)
      out.result.details.target={...root,windowRef:'@r'+(observed.length+1)}
      if(observed.length===3)out.result.details.target.pid=666
    }
    return out
  })
  await x.driver.observe(signal)
  await assert.rejects(x.driver.observe(signal),/target_changed/)
  assert.deepEqual(observed,['@r1','@r2','@r3'])
})

test('P5 a single timed-out read never becomes an unknown write',async()=>{
  const session=createSession(testedPi,{async openDesktop(){return {
    subscribe:()=>()=>{},stop(){},close:async()=>{},snapshot:async epoch=>({epoch,verified:0}),
    apply:async()=>{throw Error('timeout')}
  }}})
  const ctx={mode:'tui',hasUI:true,ui:{select:async(_,menu)=>menu[1],confirm:async()=>true,setStatus(){}}}
  const out=await session.desktop('finder watch "完成"',ctx)
  assert.equal(out.details.state,'paused')
})
