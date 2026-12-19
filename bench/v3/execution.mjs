// Offline, paired execution benchmark. An optional baseline directory must
// contain a trusted source snapshot of this project (e.g. git archive).
import assert from 'node:assert/strict'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {client} from './native.mjs'
import {fixture,form,model,request,values,targets} from './fixture.mjs'
import {createFlow} from '../../core/flow.mjs'
import {settings} from '../../core/trace.mjs'

const baseline=process.argv[2]
const before=baseline?(await import(pathToFileURL(resolve(baseline,'core/flow.mjs')))).createFlow:createFlow
const pairs=Number(process.argv[3]??7)
assert.ok(Number.isInteger(pairs)&&pairs>=3&&pairs<=100)
const auto={PI_SKYDIVE_PLAN:'auto'}
const pilot={...auto,PI_SKYDIVE_DIRECT_REUSE:'1',PI_SKYDIVE_DIRECT_READBACK:'early'}
const groups=[
  {mode:'stream',nodes:1000},
  {mode:'direct',nodes:100},
  {mode:'direct',nodes:1000},
  {mode:'direct',nodes:7,delay:true},
  {mode:'direct',nodes:7,delay:true,profile:true}
]
async function run({mode,nodes,delay,profile},original){
  const {api,state}=fixture(4)
  if(!profile)api.verifiedProfile=async()=>undefined
  if(delay)delete api.delay
  const open=api.openDaily,running=api.runningApp
  const counts={find_roots:0,observe_ui:0,act_ui:0,process:0}
  api.runningApp=async(...args)=>{counts.process++;return running(...args)}
  api.openDaily=async opts=>{
    const worker=await open(opts)
    return {...worker,async invoke(name,...args){
      counts[name]++
      const result=await worker.invoke(name,...args)
      const rows=result.frame?.nodes
      if(rows)for(let i=rows.length;i<nodes;i++)rows.push({...rows[2],ref:'@e'+(100000+i),
        identifier:'t'+i,value:'Static caption '+i,box:[0,i,35,2]})
      return result
    }}
  }
  const env=mode==='stream'?{}:auto
  const config=settings(original?{...env,PI_SKYDIVE_INDEX:'off',PI_SKYDIVE_READBACK:'fixed'}:profile?pilot:env)
  const flow=(original?before:createFlow)(api,{config})
  const {ctx,payloads}=model()
  const userText=request(4),c=client(flow,form,{ctx,userText})
  const start=performance.now()
  try{
    assert.equal((await c.call('observe')).state,'observed')
    const result=await c.call('run',mode==='stream'?{mode,goal:userText,targets:targets(c.view,4)}:c.view.nextRun)
    const ms=performance.now()-start
    assert.equal(result.state,'verified',result.reason)
    assert.deepEqual(state.values,values.slice(0,4))
    assert.deepEqual(state.writes.map(w=>w.j),[0,1,2,3])
    assert.deepEqual([result.verified,result.unknown,counts.act_ui,counts.process,payloads.length],[4,0,4,6,mode==='stream'?1:0])
    return {ms,counts}
  }finally{await flow.stop();assert.equal(state.opens,state.closes)}
}

function summary(rows){
  const sorted=rows.map(r=>r.ms).sort((a,b)=>a-b)
  const p=n=>Number(sorted[Math.ceil(n*sorted.length)-1].toFixed(2))
  return {p50:p(.50),p95:p(.95),reads:rows.map(r=>r.counts.observe_ui)}
}
console.log(JSON.stringify({offline:true,node:process.version,baseline:baseline?'source snapshot':'fixed readback, index off and pilots off',pairs}))
for(const group of groups){
  const a=[],b=[]
  for(let i=-1;i<pairs;i++)for(const original of i%2?[false,true]:[true,false]){
    const row=await run(group,original)
    if(i>=0)(original?a:b).push(row)
  }
  const old=summary(a),updated=summary(b)
  console.log(JSON.stringify({...group,old,updated,reductionPct:Number((100*(1-updated.p50/old.p50)).toFixed(1))}))
}
