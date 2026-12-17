import assert from 'node:assert/strict'
import {createFlow} from '../../core/flow.mjs'
import {receiver,client} from './native.mjs'
import {model,configFor,request,targets,values} from './fixture.mjs'
import {build,openDaily} from '../../drivers/daily.mjs'
import {runningApp} from '../../drivers/applications.mjs'
import {verifiedProfile} from '../../drivers/profiles.mjs'
if(!process.argv.includes('--native'))throw Error('Explicit --native required. Uses only the synthetic AX form.')
const n=Number(process.argv[process.argv.indexOf('--native')+1]??1)
const form=await receiver(2)
try{
  for(const group of ['C','D','dynamic','duplicate']){
    for(let i=0;i<(group==='D'?n:1);i++){
      const dynamic=group.length>1
      const config=configFor(dynamic?'D':group),events=[]
      let outstanding=0,peak=0
      const api={runningApp,verifiedProfile,openDaily:async options=>{
        const worker=await openDaily(options)
        const invoke=worker.invoke
        worker.invoke=async(name,...rest)=>{
          if(name!=='act_ui')return invoke(name,...rest)
          peak=Math.max(peak,++outstanding)
          try{return await invoke(name,...rest)}
          finally{outstanding--}
        }
        return worker
      }}
      const flow=createFlow(api,{config,sink:(e,start)=>events.push({...e,at:e.ms+start})})
      try{
        await form.read('reset',dynamic?group:'reset')
        const {offset,error}=await form.sync()
        const before=form.rows.length
        const {ctx}=model({gap:group==='D'||group==='C'?650:0})
        const userText=request(2,dynamic)
        const c=client(flow,form,{ctx,userText})
        const start=performance.now()
        const initial=await c.call('observe')
        assert.equal(initial.state,'observed',JSON.stringify(initial))
        const result=await c.call('run',{mode:config.plan,goal:userText,targets:targets(c.view,2,dynamic)})
        const status=await form.read('status','status')
        const effects=form.rows.slice(before).filter(r=>r.event==='effect')
        const time=key=>events.find(e=>e.name===key)?.at
        const difference=time('modelDone')-time('workerDispatch')
        const receiverLead=time('modelDone')-(effects[0]?.at+offset)
        const uncertainty=error+Math.max(0,...events.filter(e=>e.name==='clockError').map(e=>e.value))
        const row={group,i,build:build.slice(0,12),...result,first:time('workerDispatch')-start,difference,receiverLead,uncertainty,
          peak,receiverCount:effects.length,starts:events.filter(e=>e.name==='workerStart').length}
        console.log(JSON.stringify(row))
        if(group==='duplicate'){
          assert.equal(result.reason,'ambiguous_source');assert.equal(effects.length,1)
          continue
        }
        assert.equal(result.state,'verified')
        assert.equal(result.attempts,2)
        assert.equal(result.verified,2)
        assert.deepEqual(status.values,[values[0],dynamic?status.challenge:values[1]])
        assert.deepEqual(effects.map(r=>r.index),[0,1])
        assert.equal(row.starts,2)
        assert.equal(peak,1)
        assert.ok(result.peakQueue<=1)
        if(dynamic)assert.equal(result.rounds,2)
        else if(group==='D')assert.ok(difference>uncertainty&&receiverLead>uncertainty)
        else assert.ok(difference < -uncertainty)
      }finally{await flow.stop()}
    }
  }
}finally{await form.close()}
