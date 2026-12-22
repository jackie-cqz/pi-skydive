import test from 'node:test'
import {fixture,form,values,request} from '../bench/v3/fixture.mjs'
import assert from 'node:assert/strict'
import {createComputerUse} from '../core/computer-use.mjs'
import {nativeAction,transportControl,nativeChange,semanticTarget,needsVision,nativeView} from '../core/native-view.mjs'
import {userScope} from '../core/user-scope.mjs'
import {Fault} from '../core/policy.mjs'
import {listApps,runningDesktopApp} from '../drivers/applications.mjs'
import {workerTools,tools} from '../drivers/pi-computer-use.mjs'

const app='Example',bundleId='test.example',pid=8,windowId=42,title='Demo'
const kind='window',root={app,bundleId,kind,pid,windowId,title,ref:'@r1'}
const button={action:'click',ref:'@i1'}
const intent='我Example现在播放的音乐，帮我暂停吧'
function player(id,playing=true){
  return {root:{...root},id,visual:true,size:[640,480],hash:'tree',
    nodes:[{ref:'@e1',role:'Window',label:'Demo',value:'',focus:true,can:[],ocr:[],box:[0,0,640,480]}],
    footer:[40,playing?44:40].map(length=>({bars:[[400,3,length]],words:[],[playing?'pause':'play']:[310,420,16,20]}))}
}
function harness(t,userText=intent){
  const backend={calls:[],writes:[],playing:true,start:'initial'}
  let seq=0,serial=0
  const api={
    delay:0,runningApp:async()=>({bundleId,pid,processStart:backend.start}),
    listApps:async()=>[app+' · '+bundleId],openNamedApp:async()=>({state:'app_active',verified:1}),
    openDaily:async opts=>({close:async()=>{},invoke:async(name,args)=>{
      backend.calls.push([name,args])
      assert.equal(opts.native,true)
      if(name==='find_roots'){
        assert.equal(args.bundleId,bundleId)
        if(backend.empty){
          backend.empty--
          if(backend.restart)backend.start='restarted'
          return {result:{details:{windows:[],returned:0,hasMore:!!backend.partial}}}
        }
        return {result:{details:{windows:[{kind,windowRef:'@r1',windowId,windowTitle:title,bundleId,pid,isOnscreen:true,app}],returned:1}}}
      }
      if(name==='act_ui'){
        if(backend.disclosure){
          assert.ok(opts.writes&&!opts.drive)
          backend.writes.push(args)
          if(backend.restart)backend.start='restart'
          if(!backend.ack)throw new Fault(backend.disclosure)
        }
        if(!backend.ack){
          assert.ok(opts.writes&&opts.drive)
          backend.writes.push(args)
          if(backend.lost)throw new Fault('backend_error')
          if(!backend.noEffect)backend.playing=!backend.playing
        }
      }else if(name==='observe_ui'){
        if(backend.failure){backend.failure=false;throw new Fault('backend_error')}
        if(backend.wait)await backend.wait
      }else if(name==='wait_for')return {found:true,timedOut:false}
      else if(name==='read_text')return {text:'synthetic text'}
      else return {refs:['@e1'],ref:args.ref??'@e1'}
      const frame=player('private'+(++serial),backend.playing)
      frame.visual=args.mode==='visual'||name==='act_ui'
      if(backend.disclosure){
        const delayed=backend.writes.length&&name==='observe_ui'&&backend.lag
        if(delayed)backend.lag=false
        const after=backend.writes.length>0&&!delayed
        if(backend.ack)frame.visual=false
        if(after)backend.readonly=!opts.writes
        const row={ref:'@e2',role:backend.role??'DisclosureTriangle',label:'Archive',identifier:'item',value:'',
          box:[12,12,24,20],can:['press'],ocr:[],expanded:after&&!backend.noEffect}
        frame.nodes.push(row)
        if(after){
          frame.nodes.push({ref:'@e3',role:'StaticText',label:'Size',value:'18 MB',can:[],ocr:[]})
          if(backend.duplicate)frame.nodes.push({...row,ref:'@e4'})
          if(backend.partial)frame.partial=true
        }
      }
      if(backend.ack)return {frame,delivery:'ax',outcome:'worked'}
      return {frame,visualHash:'pixels',delivery:'hid',outcome:'unknown'}
    }})
  }
  const engine=createComputerUse({api,config:{trace:'metrics'},sink:e=>(backend.events??=[]).push(e.name)})
  backend.delay=ms=>{api.delay=ms}
  t.after(()=>engine.stop())
  const call=async(op,params={},extra={})=>{
    const id='tool'+(++seq)
    const result=await engine.run({id,raw:{op,params},signal:AbortSignal.timeout(3000),userEntry:'entry',userText,...extra})
    const message={role:'toolResult',toolCallId:id,toolName:op,...result}
    const ctx=engine.context([{role:'user'},message])
    const line=ctx?.messages.at(-1).content[1]?.text
    const view=line?JSON.parse(line.slice(line.indexOf('{'))):undefined
    return {view,message,...result.details}
  }
  const observe=async()=> (await call('observe_ui',{app,mode:'visual'})).view
  const act=(view,action=button)=>call('act_ui',{stateId:view.stateId,actions:[action]})
  return {backend,engine,call,observe,act}
}

test('a scoped object can be paused, while cancelling the agent still stops writes',()=>{
  for(const text of [intent,'暂停教学视频','把计时器暂停一下','Pause the demo'])assert.equal(userScope(text,{native:true}),'normal')
  for(const text of ['先暂停','暂停一下任务','暂停','请帮我暂停吧','停止操作','别再操作','不要暂停视频','只看播放器','stop']){
    assert.equal(userScope(text,{native:true}),'read',text)
  }
  assert.equal(userScope(intent),'read')
})

test('tool access is partitioned and app names stay distinct from bundle IDs',async()=>{
  assert.deepEqual(new Set(workerTools(true,true)),new Set(tools))
  assert.ok(!workerTools(false,true).includes('act_ui'))
  assert.deepEqual(workerTools(false,false),['find_roots','observe_ui'])
  const opts={signal:AbortSignal.timeout(1000),call:async()=>[[app,bundleId]]}
  assert.deepEqual(await listApps({query:app},opts),[app+' · '+bundleId])
  assert.deepEqual(await listApps({query:app},{...opts,structured:true}),[{app,bundleId}])
})

test('stop cancels an in-flight observation and its queued state cannot be used',async t=>{
  const {engine,backend,call}=harness(t)
  await engine.reset()
  let release
  backend.wait=new Promise(resolve=>{release=resolve})
  const pending=call('observe_ui',{app})
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(backend.calls.some(([op])=>op==='observe_ui'))
  await assert.rejects(call('observe_ui',{app}),/lease_busy/)
  const stopping=engine.stop()
  release()
  assert.equal((await pending).reason,'cancelled')
  await stopping
  await assert.rejects(call('observe_ui',{app}),/cancelled/)
  assert.equal(backend.writes.length,0)
})

test('transport glyph requires two consistent samples and corroborating motion',()=>{
  assert.equal(transportControl(player('a')).label,'pause')
  assert.equal(transportControl(player('b',false)).label,'play')
  for(const damage of [f=>f.obstructed=true,f=>f.partial=true,f=>f.footer[1].pause[0]++,
    f=>f.footer[1].bars[0][2]=40,f=>f.footer[1].bars.push([404,2,12]),f=>delete f.footer[0].pause]){
    const frame=player('a');damage(frame)
    assert.equal(transportControl(frame),undefined)
  }
  const a=player('a'),b=player('b',false),click={action:'click',x:318,y:430}
  assert.equal(nativeChange(a,b,click),'icon_changed')
  assert.equal(nativeChange(a,b,{...click,x:289}),undefined)
  b.root.pid++
  assert.equal(nativeChange(a,b,click),undefined)
})

test('native UI text is ephemeral, state IDs and roots are turn-local',async t=>{
  const {call,engine,act,backend}=harness(t)
  await engine.reset()
  const lists=await call('find_roots',{app})
  const root=lists.view.roots[0].ref
  const {view,message}=await call('observe_ui',{root,mode:'visual'})
  assert.equal(view.icons[0].label,'pause')
  assert.ok(!JSON.stringify(message).includes('Demo'))
  assert.ok(!JSON.stringify(view).includes('private'))
  assert.equal(engine.context([message,{role:'user'}]).messages[0].content.length,1)
  assert.equal((await call('observe_ui',{app},{userEntry:'other'})).reason,'stale_state')
  await engine.reset()
  assert.equal(engine.context([message]),undefined)
  assert.equal((await act(view)).reason,'stale_state')
  assert.equal((await call('observe_ui',{root})).reason,'invalid_root')
  assert.equal(backend.writes.length,0)
})

test('model selects a visible icon without a local goal parser and receives an independent readback',async t=>{
  const {observe,act,engine,backend}=harness(t)
  await engine.reset()
  const first=await observe()
  const result=await act(first)
  assert.equal(result.change,'icon_changed',JSON.stringify(result))
  assert.equal(result.verified,1)
  assert.equal(result.unknown,0)
  assert.equal(result.view.icons[0].label,'play')
  assert.notEqual(result.view.stateId,first.stateId)
  assert.equal((await act(first)).reason,'stale_state')
  assert.equal(backend.writes.length,1)
  assert.equal(backend.writes[0].actions[0].x,318)
  assert.ok(backend.writes[0].stateId.startsWith('private'))
})

test('all outline operations use the worker state, and wait refreshes the state',async t=>{
  const {call,engine,observe,backend}=harness(t)
  await engine.reset()
  const stateId=(await observe()).stateId
  const target={stateId,ref:'@e1'}
  for(const op of ['inspect_ui','expand_ui','search_ui']){
    const {view}=await call(op,op==='search_ui'?{stateId,role:'Window'}:target)
    assert.equal(view.controls[0].ref,target.ref)
    assert.equal(backend.calls.at(-1)[1].stateId,'private1')
  }
  assert.equal((await call('read_text',target)).view.text,'synthetic text')
  assert.equal((await call('inspect_ui',{stateId,ref:'@e5'})).reason,'unseen_target')
  const wait=await call('wait_for',{...target,text:'Demo'})
  assert.equal(wait.found,true)
  assert.notEqual(wait.view.stateId,stateId)
  assert.equal((await call('read_text',target)).reason,'stale_state')
})

test('native actions never infer a window text target',()=>{
  const previous={frame:player('a'),refs:new Set(['@e1'])}
  assert.throws(()=>nativeAction(previous,{action:'typeText',text:'hi'}),/need_focused_control/)
  assert.throws(()=>nativeAction(previous,button),/invalid_action/)
})

test('a target process restart, changed icon, or two-action batch cannot reach the helper',async t=>{
  for(const fault of ['restart','toggle','batch']){
    const {call,observe,engine,backend}=harness(t)
    await engine.reset()
    const {stateId}=await observe()
    if(fault==='restart')backend.start='new instance'
    if(fault==='toggle')backend.playing=false
    const result=await call('act_ui',{stateId,actions:fault==='batch'?[button,button]:[button]})
    assert.equal(result.reason,fault==='batch'?'one_action_required':'target_changed')
    assert.equal(backend.writes.length,0)
  }
})

test('read-only and explicit no-submit instructions cannot be widened by the model',async t=>{
  for(const text of ['不要操作','只看界面','在分类中填蓝组，不要提交']){
    const {observe,act,engine,backend,call}=harness(t,text)
    await engine.reset()
    assert.equal((await act(await observe())).reason,'user_restricted')
    assert.equal((await call('open_app',{app})).reason,'user_restricted')
    assert.equal(backend.writes.length,0)
  }
})

test('one interrupted read is recoverable, unknown delivery never replays',async t=>{
  for(const fault of ['lost','noEffect']){
    const {observe,act,engine,backend}=harness(t)
    await engine.reset()
    backend.failure=true
    const view=await observe()
    assert.equal(backend.calls.filter(([name])=>name==='observe_ui').length,2)
    backend[fault]=true
    const result=await act(view)
    assert.equal(result.unknown,1)
    assert.equal((await act(await observe())).reason,'user_restricted')
    assert.equal(backend.writes.length,1)
  }
})

async function ordinaryWindow(t,{reuse='turn',fixedReadback=false,lag=false}={}){
  const {api,state}=fixture(1,{delay:8})
  api.verifiedProfile=async()=>undefined
  const open=api.openDaily,events=[],leases=[],modes=[]
  let instance='first',pending=lag,id=0
  const running=api.runningApp
  api.runningApp=async()=>({...await running(),processStart:instance})
  api.openDaily=async opts=>{
    const worker=await open(opts)
    return {...worker,begin:async key=>{leases.push(key);await worker.begin()},
      async invoke(op,args,s){
        const r=await worker.invoke(op,args,s)
        if(op==='observe_ui'){
          modes.push(args.mode)
          r.frame.visual=args.mode==='visual'
          if(r.frame.visual)r.frame.pointSize=r.frame.size
          if(pending&&state.writes.length){
            pending=false
            r.frame.nodes.find(n=>n.role==='TextField').value=''
          }
        }
        return r
      }}
  }
  const engine=createComputerUse({api,config:{trace:'metrics',reuse,fixedReadback},sink:e=>events.push(e.name)})
  await engine.reset()
  t.after(()=>engine.stop())
  const call=async(op,params)=>{
    const name='call'+(++id)
    const r=await engine.run({id:name,raw:{op,params},signal:AbortSignal.timeout(2000),
      userEntry:instance,userText:request(1)})
    const message={role:'toolResult',toolCallId:name,toolName:op,...r}
    const line=engine.context([{role:'user'},message])?.messages.at(-1).content[1]?.text
    return {view:line&&JSON.parse(line.slice(line.indexOf('{'))),...r.details}
  }
  const observe=async(mode='fused')=>(await call('observe_ui',{app:form.appHint,mode})).view
  const write=view=>call('act_ui',{stateId:view.stateId,
    actions:[{action:'setText',ref:view.controls.find(n=>n.role==='TextField').ref,text:values[0]}]})
  return {engine,state,leases,call,observe,write,events,modes,restart:()=>{instance='second'}}
}

test('native leases reuse scrubbed helpers but never tickets, PID generations or capabilities',async t=>{
  const {engine,state,leases,call,observe,write,restart}=await ordinaryWindow(t)
  await call('find_roots',{app:form.appHint})
  const first=await observe()
  assert.equal(state.opens,1)
  assert.equal(leases[0].discovery,true)
  assert.deepEqual(leases[0],leases[1])
  await engine.finish()
  await engine.reset()
  assert.equal((await write(first)).reason,'stale_state')
  const next=await observe()
  assert.equal(state.opens,1)
  assert.notEqual(next.stateId,first.stateId)
  assert.equal((await write(next)).verified,1)
  assert.equal(state.opens,2)
  assert.equal(leases.at(-1).access,'write')
  assert.equal(leases.at(-1).windowId,form.windowId)
  assert.ok(leases.at(-1).documentKey&&!leases.at(-1).discovery)
  await engine.finish()
  restart()
  await engine.reset()
  await observe()
  assert.equal(state.opens,3)
  await engine.stop()
  assert.equal(state.closes,state.opens)
})

test('native fast readback rechecks a delayed field without replaying delivery',async t=>{
  for(const lag of [false,true]){
    const {state,observe,write,events,modes}=await ordinaryWindow(t,{lag})
    const first=await observe()
    assert.deepEqual(first.editable,[first.controls.find(n=>n.role==='TextField').ref])
    assert.equal((await write(first)).valueVerified,true)
    assert.equal(state.writes.length,1)
    assert.ok(events.includes('readbackProbe'))
    assert.equal(events.includes('readbackLag'),lag)
    assert.deepEqual(modes,Array(lag?4:3).fill('semantic'))
  }
})

test('native rollback disables helper reuse and early readback',async t=>{
  const {state,observe,write,events,call}=await ordinaryWindow(t,{reuse:'off',fixedReadback:true})
  await call('find_roots',{app:form.appHint})
  const first=await observe()
  assert.equal((await write(first)).valueVerified,true)
  assert.equal(state.opens,3)
  assert.ok(!events.includes('readbackProbe')&&!events.includes('leaseHit'))
})

test('an explicit visual observation still allows AX edits but never projects pixels or popups',async t=>{
  const {observe,write,modes}=await ordinaryWindow(t)
  assert.equal((await write(await observe('visual'))).valueVerified,true)
  assert.deepEqual(modes,['visual','semantic','semantic'])
  const frame=player('a')
  frame.pointSize=frame.size
  const field={ref:'@e2',role:'TextField',label:'Topic',can:['setText'],ocr:[{text:'Topic'}]}
  frame.nodes.push(field)
  const input={action:'setText',ref:field.ref},ticket={frame,refs:new Set([field.ref])}
  assert.equal(needsVision(frame,'topic'),false)
  assert.equal(needsVision(frame,'missing'),true)
  assert.equal(semanticTarget(ticket,input).frame.visual,false)
  assert.ok(frame.visual&&field.ocr.length)
  for(const extra of [{popup:{}},{obstructed:true},{partial:true},{visualIssue:'not_frontmost'}])
    assert.equal(semanticTarget({...ticket,frame:{...frame,...extra}},input),undefined)
  field.picture=true
  assert.equal(semanticTarget(ticket,input),undefined)
  assert.equal(needsVision(frame),true)
})

test('Retina AX projection uses measured point bounds and refuses lossy coordinate conversion',()=>{
  const frame=player('v')
  frame.pointSize=[320,240]
  const field={ref:'@e2',role:'TextField',label:'Topic',can:['setText'],box:[78,216,454,60],ocr:[]}
  frame.nodes.push(field)
  const action={action:'setText',ref:field.ref}
  const project=f=>semanticTarget({frame:f,refs:new Set([field.ref])},action)
  const result=project(frame).frame
  assert.deepEqual(result.size,[320,240])
  assert.deepEqual(result.nodes[1].box,[39,108,227,30])
  assert.deepEqual(frame.nodes[1].box,[78,216,454,60])
  assert.notEqual(result.hash,frame.hash)
  for(const pointSize of [undefined,[320,239],[0,0],[400,300]])
    assert.equal(project({...frame,pointSize}),undefined)
  field.box[0]++
  assert.equal(project(frame),undefined)
})

test('a fresh identical observation retires only the old view and ticket',async t=>{
  const {engine,call,backend,act}=harness(t)
  await engine.reset()
  const read=()=>call('observe_ui',{app,mode:'visual'})
  const a=await read(),b=await read()
  assert.equal(b.sameVisiblePage,true)
  assert.equal(b.view.sameVisiblePage,true)
  assert.notEqual(a.view.stateId,b.view.stateId)
  assert.equal(backend.calls.filter(([name])=>name==='observe_ui').length,2)
  const context=engine.context([{role:'user'},a.message,b.message]).messages
  assert.equal(context[1].content.length,1)
  assert.equal(context[2].content.length,2)
  assert.equal((await act(a.view)).reason,'stale_state')
  backend.playing=false
  assert.equal((await read()).sameVisiblePage,undefined)
  assert.equal(backend.writes.length,0)
})

test('the visible index cannot reveal filtered controls or point into another page',async t=>{
  const {call,observe,write}=await ordinaryWindow(t)
  const page=await observe()
  assert.deepEqual(page.mentioned,page.editable)
  const filtered=await call('observe_ui',{query:'does not exist',mode:'semantic'})
  assert.equal(filtered.view.mentioned,undefined)
  assert.equal(filtered.view.controls.length,0)
  assert.equal(filtered.sameVisiblePage,undefined)
  assert.equal((await write(page)).reason,'stale_state')
})

for(const reason of ['target_closed','post_action_observation_failed']){
  test('a delivered disclosure press with '+reason+' uses a new reader exactly once',async t=>{
    const {engine,backend,call,act}=harness(t,'Expand Archive and read Size')
    backend.disclosure=reason
    await engine.reset()
    const {view}=await call('observe_ui',{app})
    assert.deepEqual(view.collapsed,['@e2'])
    const result=await act(view,{action:'press',ref:'@e2'})
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.equal(result.recoveredReadback,true)
    assert.equal(result.change,'expansion_changed')
    assert.deepEqual(result.view.newText,['@e3'])
    assert.deepEqual(result.view.mentioned,['@e2','@e3'])
    assert.equal(backend.readonly,true)
    assert.equal(backend.writes.length,1)
    assert.equal(backend.calls.filter(([name])=>name==='observe_ui').length,3)
    assert.equal((await call('inspect_ui',{stateId:result.view.stateId,ref:'@e2'})).state,'observed')
  })
}

test('an unresolved press cannot be confirmed by stale, ambiguous or unrelated readback',async t=>{
  for(const fault of [{noEffect:true},{restart:true},{duplicate:true},{partial:true},{role:'Button'},{disclosure:'backend_error'}]){
    const {engine,backend,call,act}=harness(t,'Expand Archive')
    Object.assign(backend,{disclosure:'target_closed'},fault)
    await engine.reset()
    const {view}=await call('observe_ui',{app})
    const result=await act(view,{action:'press',ref:'@e2'})
    assert.equal(result.state,'unverified',JSON.stringify(fault))
    assert.equal(result.unknown,1)
    assert.equal(result.verified,0)
    assert.equal(backend.writes.length,1)
    if(fault.restart||fault.role||fault.disclosure)assert.equal(backend.readonly,undefined)
  }
})

test('page equality ignores ref renumbering but preserves values, geometry, parentage and scope',()=>{
  function sample(base,mutate=()=>{}){
    const f=player('view'+base)
    f.visual=false
    const top=f.nodes[0]
    top.ref='@e'+base
    f.nodes.push({ref:'@e'+(base+1),parent:top.ref,label:'Topic',role:'TextField',value:'Hello',
      can:['setText'],box:[20,50,110,40],ocr:[]})
    mutate(f)
    return nativeView({frame:f},'token'+base,{},'Edit Topic')
  }
  const first=sample(1),fresh=sample(100)
  assert.ok(first.ticket.pageKey)
  assert.equal(first.ticket.pageKey,fresh.ticket.pageKey)
  assert.deepEqual(fresh.data.mentioned,['@e101'])
  assert.ok(!fresh.ticket.refs.has('@e2'))
  for(const mutate of [f=>f.nodes[1].value='Bye',f=>f.nodes[1].box[0]++,
    f=>delete f.nodes[1].parent,f=>f.root.windowId++])
    assert.notEqual(first.ticket.pageKey,sample(1,mutate).ticket.pageKey)
  for(const mutate of [f=>f.partial=true,f=>f.obstructed=true,f=>f.visualIssue='not_frontmost']){
    const view=sample(1,mutate)
    assert.equal(view.ticket.pageKey,undefined)
    assert.equal(view.data.mentioned,undefined)
  }
})

test('native action hints pair each visible target with its own verb',()=>{
  const f=player('v')
  f.nodes[0].ocr=[{box:[12,20,50,18],text:'Details'}]
  f.nodes.push({ref:'@e2',role:'Button',label:'More',value:'',can:['press'],ocr:[]})
  const {data,ticket}=nativeView({frame:f},'one')
  assert.deepEqual(data.icons[0].input,{action:'click',ref:'@i1'})
  assert.deepEqual(nativeAction(ticket,data.icons[0].input),{action:'click',x:318,y:430})
  assert.deepEqual(data.controls[0].ocr[0].input,{action:'click',ref:'@t1'})
  assert.deepEqual(data.controls[1].input,{action:'press',ref:'@e2'})
  const popup={rows:[{text:'Open',ref:'@p1'}]}
  const panel=nativeView({frame:{...f,popup}},'two').data
  assert.deepEqual(panel.popup.items[0].input,{action:'click',ref:'@p1'})
  assert.equal(panel.controls[1].input,undefined)
  for(const ref of ['@i1','@t1','@p1']){
    assert.throws(()=>nativeAction(ticket,{action:'press',ref}),/invalid_action/)
    assert.throws(()=>nativeAction(ticket,{action:'setText',ref,text:'a'}),/invalid_action/)
  }
  f.footer[1].play=f.footer[1].pause
  assert.equal(transportControl(f),undefined)
})

test('icon verification is private to the preflight and the successor still has a fresh view',async t=>{
  const {call,engine,backend,act}=harness(t)
  await engine.reset()
  const {view}=await call('observe_ui',{app,mode:'icons'})
  const result=await act(view,view.icons[0].input)
  assert.equal(result.view.icons[0].label,'play')
  assert.deepEqual(backend.calls.filter(([n])=>n==='observe_ui').map(([,args])=>args.iconScan),
    ['locate','verify',undefined])
  assert.equal(backend.writes.length,1)
})

test('a point click uses a short private check once, separate from icon and input verification',async t=>{
  const {engine,backend,act,observe}=harness(t)
  await engine.reset()
  const first=await observe()
  await act(first,{action:'click',x:318,y:430})
  const reads=backend.calls.filter(([op])=>op==='observe_ui').map(([,a])=>a)
  assert.deepEqual(reads.map(a=>a.checkClick),[undefined,true,undefined])
  assert.ok(reads.every(a=>!a.iconScan))
})

test('live app resolution preserves signature evidence and only falls back on a miss or old helper',async()=>{
  const signal=new AbortController().signal
  const row={name:app,bundle:bundleId,pid,instance:'a'.repeat(64)}
  for(const result of [[row],[],new Fault('system_failed')]){
    const seen=[]
    const p=await runningDesktopApp(app,signal,async({operation,query})=>{
      assert.equal(query,app)
      seen.push(operation)
      if(operation==='find')return [row]
      if(result instanceof Fault)throw result
      return result
    })
    assert.equal(p.processStart,row.instance)
    assert.deepEqual(seen,result.length?['running']:['running','find'])
  }
  await assert.rejects(runningDesktopApp(app,signal,async()=>[row,{...row,bundle:'other.app'}]),/ambiguous_app/)
  await assert.rejects(runningDesktopApp(app,signal,async()=>{throw new Fault('bad_checksum')}),/bad_checksum/)
})

test('a listed window accepts a redundant matching app but rejects conflicting and expired refs',async t=>{
  const {call,engine,backend}=harness(t)
  await engine.reset()
  const get=async()=>(await call('find_roots',{app})).view.roots[0].ref
  const ref=await get()
  for(const alias of [app.toLowerCase(),bundleId]){
    const r=await call('observe_ui',{app:alias,root:ref,mode:'semantic'})
    assert.equal(r.view.windowId,windowId)
  }
  assert.equal((await call('observe_ui',{app:'Other',root:ref})).reason,'invalid_root')
  await engine.reset()
  assert.notEqual(await get(),ref)
  assert.equal((await call('observe_ui',{app,root:ref})).reason,'invalid_root')
  assert.equal(backend.writes.length,0)
})

test('a listed window tolerates a single empty enumeration only under the same process',async t=>{
  for(const [fault,expected] of [[{},'observed'],[{restart:true},'target_changed'],[{partial:true},'ambiguous_window'],[{empty:2},'window_unavailable']]){
    const {call,engine,backend}=harness(t)
    await engine.reset()
    const ref=(await call('find_roots',{app})).view.roots[0].ref
    Object.assign(backend,{empty:1},fault)
    const result=await call('observe_ui',{root:ref,mode:'semantic'})
    assert.equal(result.reason??result.state,expected)
    assert.equal(backend.calls.filter(([op])=>op==='find_roots').length,fault.restart||fault.partial?2:3)
    assert.equal(backend.writes.length,0)
  }
})

test('stateful AX press checks independent numeric evidence and never repeats a delayed press',async t=>{
  for(const lag of [false,true]){
    const {engine,backend,call,act}=harness(t,'Expand Archive')
    Object.assign(backend,{ack:true,disclosure:true,lag})
    backend.delay(8)
    await engine.reset()
    const {view}=await call('observe_ui',{app})
    const result=await act(view,{action:'press',ref:'@e2'})
    assert.equal(result.change,'expansion_changed',JSON.stringify(result))
    assert.equal(backend.writes.length,1)
    assert.ok(backend.events.includes('readbackProbe'))
    assert.equal(backend.events.includes('readbackLag'),lag)
    assert.equal(backend.calls.filter(([name])=>name==='observe_ui').length,lag?4:3)
  }
})

test('repeating the listed app alone cannot silently rebind to a new process generation',async t=>{
  const {call,engine,backend}=harness(t)
  await engine.reset()
  await call('find_roots',{app})
  backend.start='new generation'
  assert.equal((await call('observe_ui',{app,mode:'semantic'})).reason,'target_changed')
  assert.equal(backend.calls.some(([op])=>op==='observe_ui'),false)
  assert.equal(backend.writes.length,0)
})

test('a merged app and root cannot change windows through a later listing',async t=>{
  const {call,engine,backend}=harness(t)
  await engine.reset()
  const listed=async()=>(await call('find_roots',{app})).view.roots[0].ref
  const first=await listed(),second=await listed()
  assert.notEqual(first,second)
  assert.equal((await call('observe_ui',{app,root:first})).reason,'invalid_root')
  assert.equal((await call('observe_ui',{app,root:second,mode:'semantic'})).view.windowId,windowId)
  assert.equal(backend.writes.length,0)
})

test('native scoped media requests use verified progress, not an arbitrary supplied title',async t=>{
  const {generalFixture}=await import('../bench/v3/general-fixture.mjs')
  const {api,app,state,userText,ctx}=generalFixture({family:'media'})
  const engine=createComputerUse({api,config:{plan:'auto',general:'batch',continuousMedia:true,reuse:'turn'}})
  t.after(()=>engine.stop())
  assert.deepEqual(engine.searchOffer(userText),{app,search:'play'})
  assert.equal(engine.searchOffer('打开'+app),undefined)
  const call=params=>engine.run({id:'m',ctx,userText,userEntry:'1',signal:AbortSignal.timeout(5000),raw:{op:'open_app',params}})
  await engine.reset()
  assert.equal((await call({app,search:'play',title:'other'})).details.reason,'user_restricted')
  assert.equal(state.launches,0)
  await engine.reset()
  const out=await call({app,search:'play'})
  assert.equal(out.details.state,'verified',JSON.stringify(out.details))
  assert.ok(out.details.playback.end>out.details.playback.start)
  assert.equal(state.launches,1)
  assert.equal(state.active,0)
})

test('only an explicit new search turn requires the correct open_app search argument',async()=>{
  const {searchRequest}=await import('../core/computer-use.mjs')
  const config={plan:'auto',general:'batch'}
  const inspect='打开Example，用搜索框查找文档「Catalog」，从搜索结果中选择该文档，核对编辑器是否有内容。保留当前内容，禁止重复输入，不要提交。'
  const tool={type:'function',function:{name:'open_app',parameters:{type:'object',properties:{app:{},search:{}},required:['app']}}}
  const payload={tools:[tool,{name:'observe_ui'}],messages:[{role:'user',content:inspect}]}
  const result=searchRequest(payload,config)
  const schema=result.tools[0].function.parameters
  assert.deepEqual(schema.required,['app','search'])
  assert.deepEqual(schema.properties.search.enum,['inspect'])
  assert.deepEqual(schema.properties.app.enum,['Example'])
  assert.deepEqual(tool.function.parameters.required,['app'])
  assert.equal(result.tools[1],payload.tools[1])
  for(const content of ['打开Example','打开Example，不要搜索',inspect+' 然后发送'])
    assert.equal(searchRequest({...payload,messages:[{role:'user',content}]},config),undefined)
  assert.equal(searchRequest({...payload,messages:[{role:'tool',content:inspect}]},config),undefined)
  assert.equal(searchRequest(payload,{...config,general:'shadow'}),undefined)
})
