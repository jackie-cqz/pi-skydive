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

// Evidence to review, never a switch that changes the user's execution mode.
// Negative-case evidence and stop/fault reports are evaluated separately.
export function previewCheck(data){
  const {rows,builds,pairs,groups}=data
  const sameBuild=builds.length===1&&!!builds[0]
  const rate=k=>groups[k]?.runs?groups[k].success/groups[k].runs:NaN
  const pairsReady=key=>{
    const pair=pairs[key]
    return sameBuild&&pair?.n>=30&&['firstEffect','verify','answer'].every(metric=>
      pair[metric].deltaMs?.n===pair.n&&pair[metric].deltaMs.ci50.every(Number.isFinite))
  }
  const timing=(key,fast,guard)=>{
    if(!pairsReady(key))return false
    const pair=pairs[key]
    return pair[fast].medianReductionPct>=10&&pair[fast].deltaMs.ci50[0]>0&&
      pair[guard][key[1]].p95<=1.05*pair[guard][key[0]].p95
  }
  const direct=rows.filter(r=>r.group==='F'&&r.n>1&&r.index>0)
  const observed=direct.filter(r=>r.ok)
  const zeroInner=observed.length>0&&observed.every(r=>r.inner===0&&r.declaredRequests===0)
  const directCoverage=[2,4,6].every(n=>pairsReady('CF'+n)&&pairsReady('DF'+n)&&
    rate('F'+n)>=Math.max(rate('C'+n),rate('D'+n)))
  const noExtraWrites=observed.length>0&&observed.every(r=>r.matched&&r.ordered&&!r.unknown&&r.received===r.n&&
    r.dispatched===r.n&&r.writes===r.n&&r.readbacks===r.n)
  const mixedCoverage=['GH3','GI3','HI3'].every(pairsReady)&&['G','H','I'].every(g=>
    new Set(rows.filter(r=>r.ok&&r.index>0&&r.group===g).map(r=>r.scenario).filter(Boolean)).size>=2)
  const success=['H3','I3'].every(k=>rate(k)>=Math.max(.95,rate('G3')))
  return {sameBuild,zeroInner,noExtraWrites,directCoverage,
    directTiming:directCoverage&&zeroInner&&noExtraWrites&&[4,6].every(n=>timing('DF'+n,'firstEffect','verify')),
    mixedCoverage,mixedSuccess:mixedCoverage&&success,
    streamTiming:mixedCoverage&&success&&groups.I3.receiverEpochOverlap>0&&
      (timing('HI3','firstEffect','verify')||timing('HI3','verify','firstEffect'))}
}
