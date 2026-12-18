import test from 'node:test'
import assert from 'node:assert/strict'
import {previewCheck,streamCheck,compareCheck,resourceCheck} from '../bench/v3/check.mjs'
import {report} from '../bench/v3/report.mjs'

test('missing builds, unpaired observations, failed receipts and repeated trial IDs never qualify',()=>{
  const trial=(group,index,ok=true)=>({group,count:4,index,ok,status:'done',build:'v',results:[],
    events:['workerStart','workerDispatch','receiverEffect','finalVerify','outerAnswerEnd'].map((name,ms)=>({name,ms,value:1}))})
  const partial=report([trial('A',0),trial('A',1),trial('D',2),trial('A',2,false)])
  assert.equal(partial.pairs.AD4.n,0)
  assert.equal(partial.groups.A4.runs,2)
  assert.equal(partial.groups.A4.success,1)
  assert.equal(partial.preheat,1)
  assert.equal(partial.rows[0].actualCharge,null)
  assert.equal(compareCheck(partial).complete,false)
  const repeated=report(['A','B','C','D'].flatMap(g=>[1,2,4,6].flatMap(count=>Array.from({length:10},()=>({...trial(g,1),count})))))
  assert.equal(compareCheck(repeated).complete,false)
})
test('dispatch alone, timing uncertainty, missing cleanup and missing terminal exclude a pass',()=>{
  const d={group:'D',state:'verified',receiverCount:2,attempts:2,verified:2,peak:1,peakQueue:1,starts:2,difference:1,receiverLead:3,uncertainty:1}
  assert.equal(streamCheck(Array(30).fill(d)).early,0)
  assert.equal(streamCheck([{...d,difference:3,receiverCount:1}]).early,0)
  const rows=Array.from({length:100},(_,index)=>({build:'v',index,watch:true,popup:true,ocr:true,drivePreflight:true,
    writes:0,cleaned:2,rss:20,workers:2,helpers:2,failed:0,piExit:true,privateLog:true,phase:'closed'}))
  assert.equal(resourceCheck(rows).pass,false)
  rows.push({n:100,globalNewDirs:0,globalNewSockets:0})
  assert.equal(resourceCheck(rows).pass,false)
  rows.at(-1).piExits=100
  assert.equal(resourceCheck(rows).pass,true)
  rows[3].cleaned=1
  assert.equal(resourceCheck(rows).pass,false)
})
test('paired timing preserves the distinction between dispatch and receipt, deduplicating repeated usage',()=>{
  const usage={requestId:'id',input:20,output:5,totalTokens:25}
  const events=['turnStart','workerDispatch','modelDone','receiverEffect','finalVerify','outerAnswerEnd']
    .map((name,ms)=>({name,ms,value:1}))
  const trial={group:'D',count:2,index:1,ok:true,build:'v',order:[0],error:0.2,events,outer:[usage,usage],
    results:[{rounds:1,requestId:'id',usage},{rounds:1,requestId:'id',usage}]}
  const r=report([trial]).rows[0]
  assert.equal(r.order,'overlap')
  assert.equal(r.receiverOrder,'after')
  assert.equal(r.ordered,true)
  assert.equal(r.outer,1)
  assert.equal(r.inner,1)
  assert.equal(r.totalTokens,50)
  assert.equal(report([{...trial,order:[0,0]}]).rows[0].ordered,false)
  assert.equal(report([{...trial,error:1}]).rows[0].receiverOrder,'uncertain')
})

test('mixed comparisons require unique same-build pairs and timing is local to an epoch',()=>{
  const trial={build:'b',scenario:'fold',count:3,index:1,group:'I',ok:true,error:0.1,
    events:['requestStart','receiverEffect','requestStart','receiverEffect','modelDone']
      .map((name,ms)=>({name,ms,value:1}))}
  const h={...trial,group:'H'}
  const r=report([trial,h])
  assert.equal(r.pairs.HI3.n,1)
  assert.equal(r.groups.I3.receiverEpochOverlap,1)
  assert.equal(r.groups.I3.missingCompletion,1)
  assert.equal(r.rows[0].receiverLead,null)
  assert.equal(report([trial,h,h]).pairs.HI3.n,0)
  assert.equal(report([trial,{...h,build:'other'}]).pairs.HI3.n,0)
  assert.equal(report([trial,{...h,scenario:'ready'}]).pairs.HI3.n,0)
})

test('one successful direct trial proves neither timing gains nor mixed coverage',()=>{
  const row={build:'a',group:'F',count:4,index:1,ok:true,results:[{modelRequests:0}]}
  const gate=previewCheck(report([row]))
  assert.equal(gate.zeroInner,true)
  assert.equal(gate.directTiming,false)
  assert.equal(gate.mixedCoverage,false)
  assert.equal(gate.streamTiming,false)
  assert.equal(previewCheck(report([{...row,results:[]}])).zeroInner,false)
})
