import assert from 'node:assert/strict'
import {createFlow} from '../../core/flow.mjs'
import {build} from '../../drivers/daily.mjs'
import {client,receiver} from './native.mjs'
import {model,request,targets,values,configFor} from './fixture.mjs'

assert.equal(process.argv[2],'--native','Local signed test windows only')
// The six actual interruptions from the previous build, including their
// original group, number of fields, trial and zero-based field position.
const cases=[['A',4,4,0],['B',2,6,1],['B',2,7,1],['C',2,7,0],['D',2,8,0],['A',4,9,2]]
for(const [group,n,index,position] of cases){
  const form=await receiver(n,position)
  const config=configFor(group),events=[]
  const flow=createFlow(undefined,{config,sink:e=>events.push(e)})
  const {ctx}=model()
  const userText=request(n).replace('SkydiveBench',form.appHint)
  const c=client(flow,form,{ctx,userText})
  const results=[]
  const count=name=>events.filter(e=>e.name===name).length
  try{
    const initial=await c.call('observe')
    assert.equal(initial.state,'observed',JSON.stringify(initial))
    if(config.plan==='step'){
      for(let i=0;i<n;i++){
        const [item]=targets(c.view,1,false,i)
        const result=await c.call('act',{action:{action:'setText',ref:item.ref,text:item.value}})
        results.push(result)
        if(result.state!=='verified')break
      }
    }else{
      assert.equal(c.view.runMode,config.plan)
      results.push(await c.call('run',{mode:config.plan,goal:userText,targets:targets(c.view,n)}))
    }
    const status=await form.read('status','status')
    const effects=form.rows.filter(r=>r.event==='effect').map(r=>r.index)
    const changed=form.rows.filter(r=>r.event==='hidden'||r.event==='returned')
    const row={build:build.slice(0,12),group,n,index,position,events:changed.map(x=>x.event),
      sameWindow:changed.every(r=>r.id===form.windowId),effects,attempts:count('axWrite'),
      probes:count('readbackProbe'),recovered:count('readbackRecovered'),verified:count('readbackOK'),
      unknown:results.reduce((n,r)=>n+(r.unknown??0),0),state:results.at(-1).state,reason:results.at(-1).reason}
    console.log(JSON.stringify(row))
    assert.equal(row.state,'verified')
    assert.ok(row.sameWindow&&row.recovered===1&&row.unknown===0&&row.verified===n&&row.attempts===n)
    assert.deepEqual(row.events,['hidden','returned'])
    assert.deepEqual(effects,Array.from({length:n},(_,i)=>i))
    assert.deepEqual(status.values,values.slice(0,n))
  }finally{await flow.stop();await form.close()}
}
