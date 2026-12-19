import test from 'node:test'
import assert from 'node:assert/strict'
import {createFlow} from '../core/flow.mjs'
import {settings} from '../core/trace.mjs'
import {Fault} from '../core/policy.mjs'
import {documentScope,independentFields,expectedDelivery} from '../core/acceleration.mjs'
import {runningApp,processForWindow} from '../drivers/applications.mjs'
import {client} from '../bench/v3/native.mjs'
import {fixture,form,model,request,targets,values} from '../bench/v3/fixture.mjs'

// No application-specific profile, stable helper refs or field identifiers.
function generic(options={}){
  const {api,state}=fixture(2,{hook:options.hook})
  api.verifiedProfile=async()=>undefined
  const open=api.openDaily
  state.access=[]
  api.openDaily=async o=>{
    state.access.push(o.writes?'write':'read')
    const worker=await open(o)
    return {...worker,async invoke(name,args,live){
      if(!o.writes)assert.notEqual(name,'act_ui')
      const r=await worker.invoke(name,args,live)
      if(name==='find_roots')options.roots?.(r.result.details,state)
      if(r.frame){
        for(const n of r.frame.nodes)if(n.role==='TextField')n.identifier=''
        options.frame?.(r.frame,state)
        if(name==='act_ui'&&options.webDelivery)r.delivery='pid'
      }
      return r
    }}
  }
  const running=api.runningApp
  api.runningApp=async()=>({...await running(),processStart:state.instance??'instance'})
  const events=[]
  const flow=createFlow(api,{config:{...settings({}),trace:'metrics',...options.config},sink:e=>events.push(e)})
  const {ctx}=model(options)
  if(options.provider)ctx.model.provider=options.provider
  const userText=options.user??request(2)
  const c=client(flow,form,{ctx,userText})
  const run=async()=>{
    await c.call('observe')
    return c.call('run',{goal:userText,targets:targets(c.view,2),mode:c.view.runMode??'stream'})
  }
  const write=i=>c.call('act',{action:{action:'setText',text:values[i],ref:targets(c.view,1,false,i)[0].ref}})
  return {state,c,flow,events,run,write}
}
const lost=(reason,mutate)=>async (phase,s)=>{
  if(phase==='effect'&&s.writes.length===1){
    mutate?.(s)
    throw new Fault(reason)
  }
}
function web(f,s){
  const [root]=f.nodes
  const node=(role,ref,parent=root.ref,extra={})=>({...root,role,ref,parent,...extra})
  const fields=f.nodes.filter(n=>n.role==='TextField')
  for(const n of fields){n.parent='@e3';n.can=['press','setText','typeText']}
  f.nodes=[root,node('Toolbar','@e1'),node('TextField','@e2','@e1',{
    label:'地址和搜索栏',can:['typeText','setText'],value:s.url??'https://example.org/sample'}),
    node('WebArea','@e3',root.ref,{label:'Sample'}),...fields]
}

test('ordinary semantic windows reuse only a writer in this turn and support unprofiled run',async()=>{
  assert.deepEqual(settings({}),{reuse:'turn',plan:'stream',trace:'off'})
  for(const env of [{PI_SKYDIVE_REUSE:'bad'},{PI_SKYDIVE_PLAN:'bad'}])
    assert.deepEqual(settings(env),{reuse:'off',plan:'step',trace:'off'})
  const {state,c,write,flow}=generic()
  await c.call('observe')
  assert.equal(c.view.runMode,'stream')
  for(const i of [0,1])assert.equal((await write(i)).state,'verified')
  assert.deepEqual(state.access,['read','write'])
  await flow.reset()
  assert.equal(state.opens,state.closes)
  for(const provider of ['deepseek','other']){
    const task=generic({provider,frame:web})
    const result=await task.run()
    assert.equal(result.state,'verified',result.reason)
    assert.equal(task.c.view.runMode,provider==='deepseek'?'stream':'batch')
    assert.deepEqual(task.state.values,values.slice(0,2))
    await task.flow.stop()
  }
})
test('signed instance selection stays local and requires an exact unique process',async()=>{
  const rows=[1,2].map(pid=>({name:'Sample',bundle:'org.example.app',pid,instance:String(pid).repeat(64),path:'/private/sample'}))
  const app=await runningApp('Sample',new AbortController().signal,async()=>rows)
  assert.deepEqual(JSON.parse(JSON.stringify(app)),{bundleId:'org.example.app'})
  assert.equal(processForWindow(app,2).processStart,rows[1].instance)
  assert.equal(processForWindow(app,3).processStart,undefined)
  assert.doesNotMatch(JSON.stringify(processForWindow(app,1)),/private|instance/)
})
test('ambiguous, incomplete, sensitive or unanchored observations never offer multiple writes',async()=>{
  for(const change of [
    (f,s)=>{s.instance='';delete f.root.processStart;f.root.title=''},
    f=>{f.partial=true},f=>{f.hidden=true},f=>{f.visual=true},f=>{f.popup={rows:[]}},
    f=>{f.nodes.at(-1).label='Search'},f=>{f.nodes.at(-1).label=f.nodes.at(-2).label},
    f=>{f.nodes.at(-1).box=undefined},f=>{f.nodes.at(-1).role='Dialog'},
    f=>{web(f,{});f.nodes[2].focus=true},f=>{web(f,{});f.nodes[2].value=''},
    f=>{web(f,{});f.nodes[1].parent='@e3';f.nodes.splice(1,0,f.nodes.splice(3,1)[0])},
    f=>{web(f,{});f.nodes[2].value='https://example.org/…'},
    f=>{web(f,{});f.nodes.at(-1).label='登录'}
  ]){
    const t=generic({frame:change})
    await t.c.call('observe')
    assert.equal(t.c.view?.runMode,undefined,change.toString())
    assert.deepEqual(t.state.writes,[])
    await t.flow.stop()
  }
})
test('browser address drift cancels before any dispatch, including cold single actions',async()=>{
  for(const reuse of ['off','turn'])for(const single of [false,true]){
    const t=generic({frame:web,config:{reuse}})
    await t.c.call('observe')
    assert.equal(t.c.view.runFields.length,2)
    const before=documentScope(t.state.frame)?.key
    t.state.url='https://example.org/another'
    const result=single?await t.write(0):await t.c.call('run',{mode:'stream',targets:targets(t.c.view,2),goal:request(2)})
    assert.equal(result.reason,'document_changed')
    assert.notEqual(before,documentScope(t.state.frame)?.key)
    assert.equal(t.state.writes.length,0)
    await t.flow.stop()
  }
})
test('web focus may move only to the field just written',async()=>{
  for(const wrong of [false,true]){
    const t=generic({webDelivery:true,frame:(f,s)=>{
      web(f,s)
      const current=s.writes.at(-1)?.j
      f.nodes[current==null?3:4+(wrong?1-current:current)].focus=true
    }})
    const result=await t.run()
    assert.equal(result.state,wrong?'unverified':'verified',result.reason)
    assert.equal(t.state.writes.length,wrong?1:2)
    await t.flow.stop()
  }
})
test('a process restart during planning invalidates the next write before dispatch',async()=>{
  const t=generic({hook:async(phase,s)=>{if(phase==='effect')s.instance='new process'}})
  const r=await t.run()
  assert.equal(r.reason,'target_changed')
  assert.equal(r.attempts,1)
  assert.deepEqual(t.state.writes.map(w=>w.j),[0])
  await t.flow.stop()
})
test('PID delivery for web setText needs a single proven replacement, never HID or native fields',async()=>{
  const t=generic({frame:web})
  await t.c.call('observe')
  const f=structuredClone(t.state.frame),[field]=independentFields(f)
  const input={action:'setText',ref:field.ref,text:'A'}
  const step={delivery:'pid',deliveryPolicy:'ax_only',performed:{grounding:'keyboard-events'},outcome:'worked',evidence:{value:'A'}}
  const check=(steps,extra)=>expectedDelivery(f,input,{steps,...extra},true)
  assert.equal(check([step]),true)
  for(const bad of [{delivery:'hid'},{delivery:'ax'},{outcome:'didnt'},{evidence:{value:'B'}},{performed:{}},{deliveryPolicy:'default'}])
    assert.equal(check([{...step,...bad}]),false)
  assert.equal(check([step,step]),false)
  assert.equal(check([step],{escalatedToForeground:true}),false)
  field.parent=f.nodes[0].ref
  assert.equal(check([step]),false)
  assert.equal(check([{delivery:'ax',deliveryPolicy:'ax_only'}]),true)
  await t.flow.stop()
})
test('only literal same-turn field order, app and exact window are authorized',async()=>{
  const text=request(2).replace(' 中',' 的「'+form.title+'」窗口中，把')
  for(const user of [text,text.replace(form.title,'other'),text.replace(form.appHint,'Another'),text.replace('分类','城市'),text+'，再提交']){
    const t=generic({user})
    assert.equal((await t.run()).state,user===text?'verified':'paused')
    assert.equal(t.state.writes.length,user===text?2:0)
    await t.flow.stop()
  }
  const t=generic({chunks:lines=>[lines[1],lines[0],lines[2]]})
  assert.equal((await t.run()).state,'paused')
  assert.equal(t.state.writes.length,0)
  await t.flow.stop()
})
for(const reason of ['target_closed','post_action_observation_failed']){
  test(reason+' retires the writer, probes read-only and continues only after a verified receipt',async()=>{
    const t=generic({hook:lost(reason),roots:(d,s)=>{
      if(s.writes.length===1&&s.access.length===3)d.windows[0].isOnscreen=false
      else d.windows[0].isOnscreen=true
    }})
    const r=await t.run()
    assert.equal(r.state,'verified',r.reason)
    assert.equal(r.recovered,1)
    assert.equal(r.unknown,0)
    assert.deepEqual(t.state.access,['read','write','read','read','write'])
    assert.deepEqual(t.state.writes.map(w=>w.j),[0,1])
    assert.equal(t.state.peak,1)
    await t.flow.stop()
    assert.equal(t.state.opens,t.state.closes)
  })
}
test('lost acknowledgements and changed receivers remain unknown with no fallback write',async()=>{
  for(const [reason,mutation] of [
    ['ipc_sequence'],['unexpected_delivery'],['target_changed'],['backend_error'],['cancelled'],
    ['target_closed',s=>s.values[0]='wrong'],['target_closed',s=>s.subject='订单 B'],
    ['target_closed',s=>s.instance='next'],['target_closed',s=>s.overlay=true],
    ['target_closed',s=>s.duplicate=true],['target_closed',s=>s.values[1]='foreign']
  ]){
    const t=generic({hook:lost(reason,mutation)})
    const result=await t.run()
    assert.equal(result.state,'unverified',result.reason)
    assert.equal(result.unknown,1)
    if(!mutation)assert.deepEqual(t.state.access,['read','write'])
    await t.c.call('observe')
    assert.equal((await t.write(0)).reason,'previous_action_unverified')
    assert.equal(t.state.writes.length,1)
    await t.flow.stop()
  }
})
test('a missing window exhausts three read-only probes, then stops',async()=>{
  const t=generic({hook:lost('target_closed'),roots:(d,s)=>{if(s.writes.length)d.windows[0].isOnscreen=false}})
  const r=await t.run()
  assert.equal(r.state,'unverified')
  assert.equal(r.reason,'readback_unavailable')
  assert.deepEqual(t.state.access,['read','write','read','read','read'])
  assert.equal(t.state.writes.length,1)
  await t.flow.stop()
})

test('a signed instance replacement during single-step observation blocks the pending write',async()=>{
  const t=generic({hook(phase,s){
    if(phase==='read'&&s.reads===1)s.instance='replacement'
  }})
  try{
    await t.c.call('observe')
    const result=await t.write(0)
    assert.equal(result.reason,'target_changed')
    assert.equal(result.attempts,0)
    assert.deepEqual(t.state.writes,[])
  }finally{await t.flow.stop()}
})

test('cached document and field results cannot be edited through a caller-owned view',async()=>{
  const t=generic({frame:web})
  try{
    await t.c.call('observe')
    const frame=t.state.frame
    const page=documentScope(frame)
    page.web.clear()
    page.url.hostname='localhost'
    page.key='different'
    independentFields(frame).splice(0)
    const actual=documentScope(frame)
    assert.notEqual(actual.key,'different')
    assert.equal(actual.url.hostname,'example.org')
    assert.ok(actual.web.size>0)
    assert.equal(independentFields(frame).length,2)
  }finally{await t.flow.stop()}
})

// Two sibling native panes. Every real field and its ref come from the
// receiver fixture; the added search field is never a valid receiver target.
function withSidebar(f){
  const root=f.nodes[0]
  const extra=(role,id,parent,box)=>({...root,role,identifier:id,label:id,ref:'@e'+id+root.ref.slice(2),parent,box,can:[]})
  const split=extra('SplitGroup','9001',root.ref,[0,0,440,400])
  const side=extra('Group','9002',split.ref,[0,0,140,400])
  const main=extra('ScrollArea','9003',split.ref,[150,0,290,400])
  const search={...extra('TextField','9004',side.ref,[5,8,130,24]),label:'搜索',identifier:'sidebarSearch',
    subrole:'AXSearchField',can:['typeText','setText']}
  for(const n of f.nodes.slice(1))n.parent=main.ref
  f.nodes.splice(1,0,split,side,search,main)
  return {side,main,search}
}
const sidebarConfig=settings({PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_SIDEBAR:'isolated'})

test('isolated sidebar stays opt-in and never becomes a Direct target',async()=>{
  for(const enabled of [false,true]){
    const t=generic({frame:withSidebar,config:enabled?sidebarConfig:{plan:'auto'}})
    try{
      await t.c.call('observe')
      assert.equal(t.c.view.nextRun?.mode,enabled?'direct':undefined)
      assert.equal(independentFields(t.state.frame).length,0)
      if(enabled){
        const out=await t.c.call('run',t.c.view.nextRun)
        assert.equal(out.state,'verified',out.reason)
        assert.deepEqual(t.state.writes.map(w=>w.j),[0,1])
      }
    }finally{await t.flow.stop()}
  }
})

test('a search field in the form, uncertain focus, overlapping panes and sensitive controls keep Direct unavailable',async()=>{
  for(const change of [p=>p.search.parent=p.main.ref,p=>p.search.focus=true,p=>p.search.value='active',
    p=>p.search.subrole='',p=>p.search.identifier='passwordSearch',p=>p.side.box[2]=170,
    p=>p.main.identifier='',(p,f)=>f.nodes.at(-1).label='密码',(p,f)=>f.nodes.at(-1).box=[5,35,100,22],
    (p,f)=>f.nodes.push({...p.search,ref:'@e9008'})]){
    const t=generic({config:sidebarConfig,frame:f=>change(withSidebar(f),f)})
    try{
      await t.c.call('observe')
      assert.equal(t.c.view.nextRun,undefined,change.toString())
      assert.equal(t.state.writes.length,0)
    }finally{await t.flow.stop()}
  }
})

test('sidebar anchoring is checked at preflight and after each write even with different refs',async()=>{
  for(const after of [0,1]){
    const t=generic({config:sidebarConfig,frame(f,s){
      const {side}=withSidebar(f)
      if(s.reads>1&&s.writes.length===after)side.identifier='another-pane'
    }})
    try{
      await t.c.call('observe')
      assert.equal(t.c.view.nextRun.mode,'direct')
      const out=await t.c.call('run',t.c.view.nextRun)
      assert.equal(out.state,after?'unverified':'paused')
      assert.equal(out.reason,'sidebar_changed')
      assert.equal(t.state.writes.length,after)
    }finally{await t.flow.stop()}
  }
})
