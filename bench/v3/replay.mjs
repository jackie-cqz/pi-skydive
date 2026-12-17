import assert from 'node:assert/strict'
import {parseArgs} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {createFlow} from '../../core/flow.mjs'
import {client} from './native.mjs'
import {fixture,model,configs,configFor,request,targets,values,form} from './fixture.mjs'

export function random(seed){
  return ()=>((seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32)
}
export async function replay(group,count,seed=812,segments=1){
  const config=configFor(group)
  const rng=random(seed)
  const events=[]
  const before=performance.now()
  const {state,api}=fixture(count,{delay:2})
  const flow=createFlow(api,{config,sink:(e,base)=>events.push({event:e.name,at:e.ms+base-before})})
  const {ctx,payloads}=model({gap:4,chunks:lines=>lines.flatMap(l=>{
    const i=Math.floor(rng()*l.length)
    return [l.slice(0,i),l.slice(i,-1),'\n']
  })})
  // A second run may recheck the original goal, never substitute a new user message.
  const segment=count
  const opts={ctx,userText:request(segment)}
  const c=client(flow,form,opts)
  const results=[]
  try{
    assert.equal((await c.call('observe')).state,'observed')
    for(let j=0;j<segments;j++){
      if(config.plan==='step'||count===1){
        for(let i=0;i<segment;i++){
          const [item]=targets(c.view,1,false,i+j*segment)
          await sleep(4)
          const result=await c.call('act',{action:{action:'setText',ref:item.ref,text:item.value}})
          assert.equal(result.state,'verified')
          results.push(result)
        }
      }else{
        const result=await c.call('run',group==='F'?{mode:'direct'}:{mode:config.plan,goal:opts.userText,targets:targets(c.view,segment)})
        assert.equal(result.state,'verified',JSON.stringify(result))
        if(j)assert.equal(result.attempts,0)
        results.push(result)
      }
    }
    assert.deepEqual(state.values,values.slice(0,count))
    assert.equal(state.peak,1)
    assert.deepEqual(state.writes.map(r=>r.j),Array.from({length:count},(_,i)=>i))
    assert.equal(state.opens,1+(group==='A'?count:group==='E'?segments:1))
    const time=name=>events.find(e=>e.event===name)?.at
    const lead=time('modelDone')-time('workerDispatch')
    return {group,count,segments,writeStarts:state.opens-1,verified:results.reduce((n,r)=>n+r.verified,0),
      peak:state.peak,queue:Math.max(...results.map(r=>r.peakQueue??0)),innerRequests:payloads.length,
      firstMs:time('workerDispatch'),modelLeadMs:lead,ms:performance.now()-before}
  }finally{await flow.stop();assert.equal(state.opens,state.closes)}
}

if(import.meta.main){
  const {values:args}=parseArgs({options:{groups:{type:'string',default:'A,B,C,D'},seed:{type:'string',default:'812'}}})
  const groups=args.groups.split(','),seed=Number(args.seed),rows=[]
  for(const n of [1,2,4,6])for(const g of groups){
    assert.ok(Object.hasOwn(configs,g))
    rows.push(await replay(g,n,seed))
  }
  if(groups.includes('E'))for(const g of ['D','E'])rows.push(await replay(g,4,seed,2))
  console.log(JSON.stringify({simulated:true,paid:false,seed,rows},null,2))
}
