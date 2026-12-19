// Report failed trials even when only successful pairs can contribute latency.
// Input is JSONL produced by general-daily.mjs, never raw TUI transcripts.
import {readFileSync} from 'node:fs'
import {summary} from './general.mjs'
import assert from 'node:assert/strict'

export function dailyRows(input){
  const occurrence=new Map()
  return input.map((row,index)=>{
    const {layout,general,first,answer,workerStarts,error,events=[]}=row
    const key=row.results.at(-1)?.build+'-'+general+'-'+layout
    const nth=occurrence.get(key)??0
    occurrence.set(key,nth+1)
    const result=row.results.at(-1)
    const unknown=row.results.some(r=>r.unknown>0)
    const ok=row.ok&&!unknown
    const verify=!unknown&&row.verify>=row.effects?.at(-1)?row.verify:undefined
    const inner=row.results.reduce((n,x)=>n+(x.modelRequests??0),0)
    const tokens=row.usage.map(x=>x.totalTokens)
    for(const r of row.results)if(r.modelRequests)tokens.push(r.usage?.totalTokens)
    const requests=events.filter(e=>e.name==='requestStart')
    const done=events.find(e=>e.name==='modelDone'&&e.ms>requests[0]?.ms&&e.ms<(requests[1]?.ms??Infinity))
    const lead=done&&Number.isFinite(first)&&Number.isFinite(error)?done.ms-first:null
    return {index,layout,general,ok,receiverOk:row.receiverOk??row.ok,unknown,first,verify,answer:answer??(row.answered?row.ms:undefined),workerStarts,
      lastReadback:row.lastReadback,lead,error,pair:layout+'-'+nth,
      reason:result?.reason??(unknown?'unverified':row.denied?'audit_veto':!row.answered?'no_answer':!ok?'receiver_mismatch':undefined),
      modelRequests:inner,outer:row.usage.length,actions:row.history.length,build:result?.build,
      tokens:tokens.length&&tokens.every(Number.isFinite)?tokens.reduce((a,b)=>a+b,0):null}
  })
}
export function paired(rows){
  const modes={}
  for(const mode of ['step','batch','stream']){
    const all=rows.filter(r=>r.general===mode)
    if(!all.length)continue
    const successes=all.filter(r=>r.ok&&Number.isFinite(r.first)&&Number.isFinite(r.verify)&&
      rows.some(p=>p.general===(mode==='batch'?'stream':'batch')&&p.ok&&p.pair===r.pair&&
        p.build===r.build&&Number.isFinite(p.first)&&Number.isFinite(p.verify)))
    const samples=successes.filter(r=>Number.isFinite(r.lead))
    modes[mode]={all:summary(all),paired:successes.length?summary(successes):null,
      timed:samples.length,overlap:samples.filter(r=>r.lead>r.error).length}
  }
  return modes
}
if(import.meta.main){
  const files=process.argv.slice(2)
  assert.ok(files.length)
  const rows=dailyRows(files.flatMap(f=>readFileSync(f,'utf8').trim().split('\n').map(line=>JSON.parse(line))))
  console.log(JSON.stringify({rows,results:paired(rows)}))
}
