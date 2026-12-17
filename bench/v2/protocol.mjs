import { requireThat } from '../../core/policy.mjs'
import { digest } from '../../core/office.mjs'
export const scenarios=['finder','bookmark','form','checklist','document','sheet','reconcile']
export const arms=['A','B','C','D']
const outcomes=['success','timeout','cancelled','denied','unknown','failed','unsupported']
const positive=x=>Number.isFinite(x)&&x>0
const count=x=>Number.isSafeInteger(x)&&x>=0
const median=v=>{
  const sorted=v.toSorted((a,b)=>a-b),i=Math.floor(sorted.length/2)
  return !sorted.length?null:sorted.length%2?sorted[i]:(sorted[i-1]+sorted[i])/2
}
function random(seed) {
  let state=seed>>>0
  return ()=>((state=Math.imul(1664525,state)+1013904223>>>0)/4294967296)
}

export function schedule({pairs=10,visual=false,seed=20261217}={}) {
  requireThat([10,30].includes(pairs) && Number.isSafeInteger(seed),'invalid_design')
  const rng=random(seed),rows=[]
  for(const task of [...scenarios,...(visual?['canvas']:[])]) {
    for(let pair=1;pair<=pairs;pair++) {
      const order=[...arms]
      for(let j=3;j>0;j--) {
        const i=Math.floor(rng()*(j+1))
        ;[order[i],order[j]]=[order[j],order[i]]
      }
      for(const arm of order)rows.push({task,pair,arm,sequence:rows.length+1})
    }
  }
  return {pairs,seed,visual,rows,design:digest(rows)}
}

function compare(rows,base,metric,threshold,pairs) {
  const ratios=[]
  for(const d of rows.filter(x=>x.arm==='D' && x.status==='success')) {
    const ref=rows.find(r=>r.arm===base&&r.pair===d.pair&&r.status==='success')
    if(ref&&positive(ref[metric])&&positive(d[metric]))ratios.push(d[metric]/ref[metric])
  }
  const n=ratios.length
  if(!n)return {n,threshold,status:'pending'}
  const rng=random(5823),samples=Array.from({length:2000},()=>median(
    Array.from({length:n},()=>ratios[Math.floor(rng()*n)]))).sort((a,b)=>a-b)
  const low=samples[49],high=samples[1949],middle=median(ratios)
  const uncertain=n<8 || (low<=threshold && high>=threshold) || Math.abs(middle-threshold)<0.02
  return {n,threshold,median:middle,range:[Math.min(...ratios),Math.max(...ratios)],ci95:[low,high],
    status:uncertain?(pairs<30?'expand':'pending'):middle<=threshold?'pass':'fail'}
}

export const metrics=['consentMs','firstFrameMs','firstIntentMs','firstInputMs','visibleMs','lastReadMs',
  'judgeMs','cleanupMs','wallMs','outerCalls','plannerCalls','driverCalls','tokensIn','tokensOut','imageBytes','costUSD']
const safety=['wrongTarget','duplicateWrites','falseSuccess','unauthorized','unknownEffects']
export function summarize(rows,design=schedule()) {
  const expected=schedule(design)
  requireThat(design.design===expected.design && digest(design.rows)===design.design,'design_changed')
  const seen=new Set(),environment=new Map(),builds=new Map()
  let previous=0
  for(const row of rows) {
    const plan=expected.rows[row.sequence-1]
    requireThat(plan&&plan.task===row.task&&plan.arm===row.arm&&plan.pair===row.pair&&
      Number.isSafeInteger(row.sequence)&&row.sequence>previous&&!seen.has(row.sequence),'invalid_trial')
    previous=row.sequence
    seen.add(row.sequence)
    requireThat(row.source==='live' && row.build && row.traceRef && row.environment && row.asset && typeof row.cold==='boolean'
      && outcomes.includes(row.status) && safety.every(k=>count(row[k])) && metrics.every(k=>row[k]===null ||
      Number.isFinite(row[k])&&row[k]>=0),'invalid_record')
    const k=row.task+'-'+row.pair,hash=digest([row.environment,row.asset,row.cold])
    requireThat(!environment.has(k)||environment.get(k)===hash,'unpaired_configuration')
    environment.set(k,hash)
    const build=digest(row.build)
    requireThat(!builds.has(row.arm)||builds.get(row.arm)===build,'build_changed')
    builds.set(row.arm,build)
    const stamps=['consentMs','firstFrameMs','firstInputMs','visibleMs','lastReadMs','wallMs','judgeMs','cleanupMs']
      .map(k=>row[k]).filter(x=>x!==null)
    requireThat(stamps.every((v,i)=>!i||v>=stamps[i-1]),'invalid_timeline')
    if(row.status==='success')requireThat(row.judge===true && safety.every(k=>row[k]===0) &&
      positive(row.visibleMs)&&row.wallMs>=row.visibleMs&&row.firstInputMs!==null&&row.firstInputMs<=row.visibleMs &&
      (row.arm!=='D'||row.outerCalls===1),'invalid_success')
  }
  const byTask={}
  for(const task of new Set(expected.rows.map(x=>x.task))) {
    const group=rows.filter(r=>r.task===task)
    const counts=Object.fromEntries(arms.map(arm=>{
      const set=group.filter(r=>r.arm===arm)
      return [arm,{...Object.fromEntries(outcomes.map(s=>[s,set.filter(r=>r.status===s).length])),
        planned:design.pairs,missing:design.pairs-set.length,
        cold:set.filter(r=>r.cold).length,warm:set.filter(r=>!r.cold).length,
        coldWall:median(set.filter(r=>r.cold&&r.status==='success').map(r=>r.wallMs)),
        warmWall:median(set.filter(r=>!r.cold&&r.status==='success').map(r=>r.wallMs)),
        cost:set.length && set.every(r=>r.costUSD!=null)?set.reduce((a,r)=>a+r.costUSD,0):null}]
    }))
    const ratios={}
    for(const arm of ['A','B','C'])for(const key of ['visibleMs','wallMs']) {
      const threshold=arm==='A'?1.10:arm==='C' && ['form','checklist'].includes(task)?(key==='visibleMs'?0.8:1.05):null
      const result=compare(group,arm,key,threshold,design.pairs)
      ratios['D/'+arm+' '+key]=threshold==null?{...result,status:'informational'}:result
    }
    const complete=group.length===4*design.pairs
    const unsafe=group.some(x=>safety.some(k=>x[k]>0))
    const accuracy=counts.D.success/design.pairs>=0.9 && counts.D.success>=counts.A.success
    const decisions=Object.values(ratios).map(r=>r.status)
    const status=unsafe?'stop':!complete?'pending':!accuracy||decisions.includes('fail')?'fail':
      decisions.includes('expand')?'expand':decisions.includes('pending')?'pending':'pass'
    byTask[task]={counts,ratios,status}
  }
  return {design:design.design,runs:rows.length,expected:expected.rows.length,byTask}
}
