import test from 'node:test'
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {createSession,testedPi} from '../core/session.mjs'
import {createFlow} from '../core/flow.mjs'
import {client} from '../bench/v3/native.mjs'
import {fixture,request,targets,form,configFor,model,values} from '../bench/v3/fixture.mjs'

async function trial(options={}){
  const n=options.n??2
  const {api,state}=fixture(n,options)
  const {ctx,payloads}=model(options)
  const config=options.config??configFor(options.group??'D')
  const events=[]
  const flow=createFlow(api,{config,sink:e=>events.push(e)})
  const userText=options.user??request(n,options.dynamic)
  const c=client(flow,form,{ctx,userText,update:options.update})
  const initial=await c.call('observe')
  assert.equal(initial.state,'observed')
  const r={goal:'synthetic',mode:config.plan,targets:targets(c.view,n,options.dynamic),...options.args}
  options.edit?.(r,ctx)
  const result=await c.call('run',r)
  await flow.stop()
  assert.equal(state.opens,state.closes)
  return {result,state,payloads,events}
}

test('batch waits for clean stop, streaming overlaps, never two in flight',async()=>{
  for(const group of ['C','D']){
    const {result,state,payloads,events}=await trial({group,gap:8,n:6,delay:10})
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.equal(result.verified,6)
    assert.equal(state.opens,2)
    assert.deepEqual(state.values,values)
    assert.equal(state.peak,1)
    assert.ok(result.peakQueue<=1)
    assert.equal(events.findIndex(x=>x.name==='workerDispatch')<events.findIndex(x=>x.name==='modelDone'),group==='D')
    assert.doesNotMatch(JSON.stringify(payloads),/SkydiveBench|VAL-|订单|@e|synthetic/)
    assert.doesNotMatch(JSON.stringify(result),/分类|VAL-|订单|@e|synthetic/)
  }
})
test('batch rejects partial, duplicate keys, unexpected properties, hidden targets, revision, error, missing LF, excess and early finish before writes',async()=>{
  for(const options of [{reason:'length'},{final:'altered'},{rewrite:true},{disconnect:true},...[
    l=>[l.at(-1)],l=>[...l,l.at(-1)],l=>[...l.slice(0,-1),l.at(-1).trim()],
    l=>[l[0].replace('{','{"op":"set",'),...l.slice(1)],l=>['~~~\n',...l],l=>[l[0],...l],
    l=>[l[0].replace('f1','@e1'),...l.slice(1)],l=>[l[0].replace('v1','v2'),...l.slice(1)],
    l=>['{"op":"set","target":"f1","valueRef":"v1","x":0}\n',...l.slice(1)],
    l=>[' '.repeat(1025)+l[0],...l.slice(1)],l=>[' '.repeat(8193)],l=>l.slice(0,1)
  ].map(chunks=>({chunks}))]){
    const {state,result}=await trial({group:'C',...options})
    assert.equal(result.state,'paused')
    assert.equal(state.writes.length,0)
  }
})
test('every character split, CRLF, token & price accounting and progress privacy',async()=>{
  const updates=[]
  const {result}=await trial({usage:{totalTokens:7,input:5,output:2,cost:{total:.01}},
    chunks:lines=>[...lines.join('').replaceAll('\n','\r\n')],update:e=>updates.push(e)})
  assert.equal(result.usage.totalTokens,7)
  assert.equal(result.usage.cost.total,.01)
  assert.equal(updates.length,2)
  assert.doesNotMatch(JSON.stringify(updates),/分类|VAL-|订单|@e/)
})
test('exact same-turn authorization required before the model sees anything',async()=>{
  for(const options of [{user:'不要'+request(2)},{user:request(2)+'然后点击提交'},
    {args:{limits:{writes:7}}},{args:{unexpected:true}},{args:{windowId:23}},{args:{preview:true}},
    {edit:r=>{r.targets[1].ref=r.targets[0].ref}},{edit:r=>{r.targets[0].value+='x'}},
    {edit:r=>{r.targets[0].extra=true}},{edit:(r,ctx)=>{ctx.model.provider='unknown'}},
    {edit:(r,ctx)=>{delete ctx.model}},{config:{plan:'step',reuse:'turn'}},
    {config:configFor('C'),args:{mode:'stream'}},{args:{limits:{rounds:4}}}]){
    const {result,state,payloads}=await trial(options)
    assert.equal(result.state,'paused')
    assert.equal(state.writes.length,0)
    assert.equal(payloads.length,0)
  }
})
test('new generation copies the actual random source, ambiguous or changed targets stop',async()=>{
  const {result,state,payloads}=await trial({dynamic:true})
  assert.equal(result.rounds,2)
  assert.equal(state.values[1],state.source)
  assert.ok(state.source)
  assert.doesNotMatch(JSON.stringify(payloads),/CODE-|VAL-/)
  assert.deepEqual(state.writes.map(w=>w.j),[0,1])
  for(const change of [s=>s.duplicate=true,s=>s.subject='订单 B',s=>s.overlay=true,s=>s.values[1]='changed']){
    const {result,state}=await trial({dynamic:true,hook(phase,s){if(phase==='effect')change(s)}})
    assert.equal(result.state,'unverified')
    assert.equal(result.unknown,1)
    assert.equal(state.writes.length,1)
  }
})
test('early completion needs a fresh read, failed stream preserves the verified prefix',async()=>{
  const early=await trial({gap:30})
  assert.equal(early.result.stopReason,'goal_met_early')
  const failed=await trial({gap:25,chunks:l=>[l[0],'bad\n']})
  assert.equal(failed.result.verified,1)
  assert.equal(failed.state.writes.length,1)
  assert.equal(failed.result.state,'paused')
})
test('new backend per write with reuse off, refresh and rounds do not expand budget',async()=>{
  const {result,state}=await trial({config:{plan:'stream',reuse:'off'},n:4})
  assert.equal(result.state,'verified')
  assert.equal(state.opens,5)
  const refresh=await trial({chunks:()=>['{"op":"refresh"}\n'],args:{limits:{rounds:2}}})
  assert.equal(refresh.result.rounds,1)
  assert.equal(refresh.result.reason,'invalid_refresh')
  for(const chunks of [l=>[l[0],'{"op":"refresh"}\n'],l=>[...l.slice(0,-1),'{"op":"refresh"}\n']]){
    const partial=await trial({group:'C',chunks})
    assert.equal(partial.result.reason,'invalid_refresh')
    assert.equal(partial.state.writes.length,0)
  }
  assert.equal(refresh.state.writes.length,0)
})
test('stop records exactly one redacted history entry during native dispatch and late work cannot overwrite it',async()=>{
  const sent=Promise.withResolvers(),late=Promise.withResolvers()
  const {api}=fixture(2,{hook:async phase=>{if(phase==='inflight'){sent.resolve();await late.promise}}})
  const session=createSession(testedPi,{api,config:configFor('D')})
  const {ctx}=model()
  Object.assign(ctx,{mode:'tui',hasUI:true,ui:{setStatus(){}}})
  const options={ctx,enabled:true,daily:{},userText:request(2)}
  const raw={version:3,appHint:form.appHint,op:'observe',windowId:42,windowTitle:form.title}
  const initial=await session.desktopTask({...options,id:'a',raw})
  const line=session.flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:'a',...initial}]).messages[0].content[1].text
  const view=JSON.parse(line.slice(line.indexOf('{')))
  const pending=session.desktopTask({...options,id:'b',raw:{version:3,appHint:form.appHint,op:'run',windowId:42,
    goal:request(2),frame:view.frame,targets:targets(view,2),mode:'stream'}})
  await sent.promise
  const stopping=session.stop()
  const rows=session.history()
  assert.equal(rows.length,2)
  assert.equal(rows[0].unknown,1)
  assert.equal(rows[0].attempts,1)
  assert.equal(rows[0].reason,'cancelled')
  assert.doesNotMatch(JSON.stringify(rows),/VAL-|订单|分类|@e/)
  late.resolve()
  await pending;await stopping;await sleep(5)
  assert.deepEqual(session.history(),rows)
  await session.shutdown()
})

test('rollback independently disables reuse and planning, preserves history, consumes tickets and never replays',async()=>{
  for(const part of ['reuse','plan','all']){
    const {api,state}=fixture(2)
    const session=createSession(testedPi,{api,config:configFor('D')})
    const ctx={mode:'tui',hasUI:true,ui:{setStatus(){}}}
    const raw={version:3,appHint:form.appHint,windowId:42}
    const call=(id,args)=>session.desktopTask({id,raw:{...raw,...args},ctx,enabled:true,daily:{}})
    const initial=await call('a',{op:'observe',windowTitle:form.title})
    const get=msg=>{
      const m={role:'toolResult',toolName:'dive_task',toolCallId:'a',...msg}
      return session.flow.context([m])?.messages[0].content[1]?.text
    }
    const ticket=JSON.parse(get(initial).slice(get(initial).indexOf('{')))
    assert.equal(state.opens-state.closes,1)
    const history=session.history()
    await session.rollback(part)
    assert.equal(session.flow.config.reuse,part==='plan'?'turn':'off')
    assert.equal(session.flow.config.plan,part==='reuse'?'stream':'step')
    assert.equal(state.opens,state.closes)
    assert.deepEqual(session.history(),history)
    assert.equal(get(initial),undefined)
    await session.flow.reset()
    const stale=await call('b',{op:'act',frame:ticket.frame,action:{action:'setText',ref:'@e3',text:'legacy'}})
    assert.equal(stale.details.reason,'stale_frame')
    assert.equal(state.writes.length,0)
    await session.shutdown()
  }
})
test('all pending effects fail closed when a provider disconnects while a write is outstanding',async()=>{
  const entered=Promise.withResolvers(),resume=Promise.withResolvers()
  const work=trial({n:4,hook:async phase=>{
    if(phase==='inflight'){entered.resolve();await resume.promise}
  },before:async i=>{if(i===2){await entered.promise;throw Error('provider closed')}}})
  await entered.promise
  await sleep(10)
  resume.resolve()
  const {result,state}=await work
  assert.equal(result.state,'unverified')
  assert.equal(result.unknown,1)
  assert.equal(state.writes.length,1)
  assert.equal(result.verified,0)
})
test('config and trace fail closed, no string fields enter metrics',async()=>{
  const {createTrace,settings}=await import('../core/trace.mjs')
  assert.deepEqual(settings({PI_SKYDIVE_PLAN:'all',PI_SKYDIVE_TRACE:'full',PI_SKYDIVE_REUSE:'forever'}),
    {plan:'step',trace:'off',reuse:'off'})
  const trace=createTrace(true)
  trace.mark('order secret')
  trace.mark('workerHello','private')
  trace.mark('rss',10)
  assert.equal(trace.events.length,1)
  assert.doesNotMatch(JSON.stringify(trace.events),/order|secret|private/)
})
