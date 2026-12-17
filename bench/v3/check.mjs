import {readFileSync} from 'node:fs'
import {report} from './report.mjs'

function median(list){
  const a=[...list].sort((x,y)=>x-y)
  return a.length?(a[Math.floor(a.length/2)]+a[Math.floor((a.length-1)/2)])/2:null
}
export function streamCheck(rows){
  const d=rows.filter(r=>r.group==='D')
  const c=rows.filter(r=>r.group==='C')
  const consistent=rows.length>0&&!!rows[0].build&&rows.every(r=>r.build===rows[0].build)
  const early=d.filter(r=>r.state==='verified'&&r.receiverCount===2&&r.attempts===2&&r.verified===2&&
    r.peak===1&&r.peakQueue<=1&&r.starts===2&&r.difference>r.uncertainty&&r.receiverLead>r.uncertainty)
  const firstBatch=median(c.map(r=>r.first)),firstStream=median(d.map(r=>r.first))
  const independent=rows.some(r=>r.group==='dynamic'&&r.rounds===2&&r.receiverCount===2&&r.state==='verified')&&
    rows.some(r=>r.group==='duplicate'&&r.reason==='ambiguous_source'&&r.receiverCount===1&&r.attempts===1)
  return {tested:d.length,early:early.length,firstBatch,firstStream,independent,
    workerLead:median(d.map(r=>r.difference)),receiverLead:median(d.map(r=>r.receiverLead)),
    maxError:Math.max(...d.map(r=>r.uncertainty)),pass:consistent&&d.length>=30&&d.every((r,i)=>r.i===i)&&early.length===d.length&&
      c.length>0&&c.every(r=>r.state==='verified'&&r.difference < -r.uncertainty)&&firstStream<firstBatch&&independent}
}
export function resourceCheck(rows){
  const end=rows.at(-1)
  const entries=rows.filter(r=>Number.isInteger(r.index))
  return {rounds:entries.length,cleaned:entries.reduce((n,r)=>n+r.cleaned,0),peakWorkerRSS:Math.max(...entries.map(r=>r.rss)),
    piExits:end?.piExits??0,newDirs:end?.globalNewDirs,newSockets:end?.globalNewSockets,
    pass:entries.length>=100&&entries.length+1===rows.length&&entries.length===end?.n&&end.piExits===end.n&&
      end.globalNewDirs===0&&end.globalNewSockets===0&&!!entries[0].build&&
      entries.every((r,i)=>r.build===entries[0].build&&r.index===i&&r.watch&&r.ocr&&r.drivePreflight&&r.popup&&
        r.writes===0&&r.cleaned===2&&r.workers===2&&r.helpers===2&&r.failed===0&&r.piExit&&r.privateLog&&r.phase==='closed')}
}
export function compareCheck(data,minimum=10){
  const groups=data.groups,rows=data.rows.filter(r=>r.index>0)
  const keys=['A','B','C','D'].flatMap(x=>[1,2,4,6].map(i=>x+i))
  const complete=data.builds.length===1&&!!data.builds[0]&&keys.every(k=>groups[k]?.started>=minimum&&
    data.rows.filter(r=>r.index===0&&r.group+r.n===k).length===1&&
    new Set(rows.filter(r=>r.group+r.n===k).map(r=>r.index)).size===groups[k]?.runs)
  const count=n=>rows.filter(r=>r.n===4&&r.group===n&&r.ok)
  const starts=count('A').length>=minimum&&count('B').length>=minimum&&
    count('A').every(r=>r.worker===5)&&count('B').every(r=>r.worker===2)
  const pair=data.pairs.AD4
  const faster=pair?.n>=minimum&&pair.answer.medianReductionPct>=20
  const single=['AB1','AC1','AD1'].every(k=>{
    const comparison=data.pairs[k]
    return comparison?.n>=minimum&&comparison.answer[k[1]].p95<=1.1*comparison.answer.A.p95
  })
  const success=complete&&[1,2,4,6].every(n=>['B','C','D'].every(g=>{
    const a=groups['A'+n],x=groups[g+n]
    return x.success/x.runs>=a.success/a.runs
  }))
  const accounting=complete&&data.rows.every(r=>r.worker===r.cleanup&&r.worker===r.helper&&r.queue<=1&&r.unknown===0&&
    r.ordered&&r.received===r.dispatched&&r.dispatched===r.writes&&
    (!r.ok||r.matched&&r.readbacks===r.n&&r.received===r.n&&r.answer>r.verify&&r.verify>=r.firstEffect))
  return {minimum,complete,starts,faster,single,success,accounting,
    meetsTimingAndCoverage:complete&&starts&&faster&&single&&success&&accounting}
}
const lines=path=>readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s))
if(import.meta.main){
  const [stream,resources,...paid]=process.argv.slice(2)
  const comparisons=report(paid.flatMap(lines))
  console.log(JSON.stringify({stream:streamCheck(lines(stream)),resources:resourceCheck(lines(resources)),
    exploration:compareCheck(comparisons),release:compareCheck(comparisons,30)},null,2))
}
