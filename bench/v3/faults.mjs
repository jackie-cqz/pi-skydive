import assert from 'node:assert/strict'
import {parseArgs} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {createSession,testedPi} from '../../core/session.mjs'
import {Fault} from '../../core/policy.mjs'
import {fixture,model,request,targets,configFor,form} from './fixture.mjs'
import {random} from './replay.mjs'

const stops=['start','partial','queue','preflight','inflight','readback','refresh','close']
const faults=['disconnect','worker_exit','reload_required','console_unavailable','permission_missing',
  'ambiguous','subject_changed','revision','lost_ack','eof']
const now=()=>performance.now()
async function trial(scenario,kind){
  const dynamic=scenario==='refresh'
  const count=dynamic?2:4
  let armed=false,hit=false,session,at,writes,closed
  const stop=()=>{
    if(hit)return
    hit=true;at=now();writes=state.writes.length;closed=session.stop()
  }
  const injected=reason=>{hit=true;at=now();writes=state.writes.length;throw new Fault(reason)}
  let reads=0
  const {state,api}=fixture(count,{dynamic,delay:1,async hook(phase,s){
    if(!armed)return
    if(phase==='read')reads++
    if(kind==='stop'){
      if((scenario==='start'&&phase==='start')||(scenario==='preflight'&&phase==='read'&&reads===2)||
        (scenario==='inflight'&&phase==='inflight')||(scenario==='readback'&&phase==='read'&&s.writes.length===1)||
        (scenario==='close'&&phase==='end')||(scenario==='refresh'&&phase==='read'&&reads===4))stop()
      return
    }
    if(scenario==='disconnect'&&phase==='begin')injected('worker_unavailable')
    if(scenario==='worker_exit'&&phase==='inflight')injected('worker_unavailable')
    if(scenario==='lost_ack'&&phase==='effect')injected('worker_timeout')
    if(phase==='read'&&reads===2){
      if(['console_unavailable','permission_missing','reload_required'].includes(scenario))injected(scenario)
      if(scenario==='ambiguous')s.duplicate=true
      if(scenario==='subject_changed')s.subject='B'
    }
  }})
  const events=[]
  const {ctx}=model({rewrite:scenario==='revision',disconnect:scenario==='eof',
    chunks:l=>scenario==='partial'?['{',l[0].slice(1),...l.slice(1)]:l,
    before:i=>{if(scenario==='partial'&&i===1)stop()}})
  Object.assign(ctx,{mode:'tui',hasUI:true,ui:{setStatus(){}}})
  session=createSession(testedPi,{api,config:configFor(['revision','eof'].includes(scenario)?'C':'D'),sink:e=>{
    events.push(e)
    if(scenario==='queue'&&e.name==='queuePeak')stop()
  }})
  const options={enabled:true,daily:{},ctx,userText:request(count,dynamic)}
  const raw={version:3,appHint:form.appHint,windowId:form.windowId}
  const initial=await session.desktopTask({...options,id:'a',raw:{...raw,op:'observe',windowTitle:form.title}})
  const result={role:'toolResult',toolName:'dive_task',toolCallId:'a',...initial}
  const text=session.flow.context([result]).messages[0].content[1].text
  const view=JSON.parse(text.slice(text.indexOf('{')))
  armed=true
  const call=await session.desktopTask({...options,id:'b',raw:{...raw,op:'run',frame:view.frame,goal:options.userText,
    mode:['revision','eof'].includes(scenario)?'batch':'stream',targets:targets(view,count,dynamic)}})
  await closed
  const end=now(),rows=session.history(),last=rows[0]
  if(kind==='stop'){
    assert.ok(hit,scenario)
    assert.equal(last.reason,'cancelled',scenario)
  }else{
    assert.ok(last.reason&&last.state!=='verified',scenario)
    assert.equal(last.unknown,['worker_exit','lost_ack'].includes(scenario)?1:0,scenario)
  }
  assert.equal(rows.length,2)
  assert.equal(last.attempts,state.writes.length,scenario)
  if(hit)assert.equal(state.writes.length,writes,scenario)
  assert.ok(state.peak<=1)
  assert.doesNotMatch(JSON.stringify([rows,events]),/VAL-|订单|@e|SkydiveBench/)
  await session.flow.reset()
  await sleep(1)
  assert.equal(session.flow.context([result]),undefined)
  assert.deepEqual(session.history(),rows)
  await session.shutdown()
  assert.equal(state.opens,state.closes)
  return {scenario,kind,attempts:last.attempts,verified:last.verified,unknown:last.unknown,reason:last.reason,
    cleanupMs:at?end-at:null,returned:call.details.state}
}
export async function faultsRun(stop,fault,seed=812){
  const rng=random(seed)
  const rows=[]
  for(const [kind,n,scenarios] of [['stop',stop,stops],['fault',fault,faults]]){
    const cases=Array.from({length:n},(_,i)=>scenarios[i%scenarios.length])
    while(cases.length)rows.push(await trial(cases.splice(Math.floor(rng()*cases.length),1)[0],kind))
  }
  return {simulated:true,seed,stop,fault,postStopDispatch:0,lateContamination:0,rows}
}
if(import.meta.main){
  const {values:{stop,fault}}=parseArgs({options:{stop:{type:'string',default:'100'},fault:{type:'string',default:'80'}}})
  for(const n of [stop,fault])assert.ok(Number.isSafeInteger(+n)&&+n>0)
  console.log(JSON.stringify(await faultsRun(+stop,+fault),null,2))
}
