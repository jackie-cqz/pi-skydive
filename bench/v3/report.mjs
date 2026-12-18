import {readFileSync} from 'node:fs'
import {random} from './replay.mjs'
const read=path=>readFileSync(path,'utf8').trim().split('\n').filter(Boolean).map(s=>JSON.parse(s))
const finite=Number.isFinite
const round=n=>finite(n)?Math.round(n*1000)/1000:null
const median=a=>a.length?(a[Math.floor((a.length-1)/2)]+a[Math.floor(a.length/2)])/2:null
function successInterval(k,n){
  const z=1.96,p=k/n,center=p+z*z/(2*n),h=z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)
  return [round((center-h)/(1+z*z/n)),round((center+h)/(1+z*z/n))]
}
function distribution(values){
  const a=values.filter(finite).sort((x,y)=>x-y)
  if(!a.length)return null
  const percentile=(a,p)=>a[Math.ceil(a.length*p)-1]
  const rand=random(812)
  const boot=Array.from({length:1000},()=>{
    const sample=Array.from(a,()=>a[Math.floor(rand()*a.length)]).sort((x,y)=>x-y)
    return [median(sample),percentile(sample,.95)]
  })
  const ci=i=>{
    const array=boot.map(x=>x[i]).sort((x,y)=>x-y)
    return [round(percentile(array,.025)),round(percentile(array,.975))]
  }
  return {n:a.length,p50:round(median(a)),p95:round(percentile(a,.95)),ci50:ci(0),ci95:ci(1)}
}
function metrics(row){
  const events=row.events??[]
  const all=name=>events.filter(e=>e.name===name)
  const first=name=>all(name)[0]?.ms
  const last=name=>all(name).at(-1)?.ms
  const sum=name=>all(name).reduce((s,e)=>s+e.value,0)
  const requests=new Map()
  // The PTY audit stores each completed outer response once and each run's
  // aggregated usage once. A repeated request ID must not count twice.
  for(const [i,x] of (row.outer??[]).entries())requests.set('outer'+(x.requestId??i),x)
  const outer=requests.size
  let inner=0
  for(const [i,x] of (row.results??[]).entries())if(x.rounds){
    const key='inner'+(x.requestId??i)
    if(requests.has(key))continue
    inner+=x.rounds
    requests.set(key,x.usage?{...x.usage,cost:x.usage.cost?.total}:null)
  }
  const usage=[...requests.values()]
  const unfinished=Math.max(0,all('before_provider_request').length-(row.outer?.length??0))
  const readUse=key=>!unfinished&&usage.length&&usage.every(u=>finite(u?.[key]))?usage.reduce((s,u)=>s+u[key],0):null
  const firstDone=first('modelDone')< (all('requestStart')[1]?.ms??Infinity)?first('modelDone'):undefined
  const lead=firstDone-first('workerDispatch')
  const receiverLead=firstDone-first('receiverEffect')
  const ordering=ms=>!finite(ms)||!finite(row.error)?null:Math.abs(ms)<=row.error?'uncertain':ms>0?'overlap':'after'
  // Never use a later epoch's model completion as evidence for an earlier
  // write. Missing completion (including early cancellation) stays unknown.
  const starts=all('requestStart')
  const epochs=starts.map(({ms},i)=>{
    const end=starts[i+1]?.ms??Infinity
    const at=name=>all(name).find(e=>e.ms>=ms&&e.ms<end)?.ms
    const received=at('receiverEffect'),done=at('modelDone')
    return {epoch:i+1,received:finite(received),finished:finite(done),lead:round(done-received),
      order:ordering(done-received)}
  })
  const gap=(end,start)=>round(first(end)-first(start))
  const order=row.order??[]
  return {build:row.build,scenario:row.scenario,group:row.group,n:row.count,index:row.index,ok:row.ok,
    epochs,declaredRequests:row.results?.at(-1)?.modelRequests,skipped:row.results?.at(-1)?.skipped,started:finite(first('turnStart')),visible:row.visible,sameWindow:row.sameWindow,
    firstEffect:first('receiverEffect'),verify:last('finalVerify'),answer:last('outerAnswerEnd'),
    leaseToReady:gap('helperReady','leaseAcquire'),readyToHello:gap('workerHello','helperReady'),
    helloToView:gap('observeReady','workerHello'),validToIPC:gap('ipcSend','firstValidLine'),
    dispatchLead:round(lead),receiverLead:round(receiverLead),clockError:round(row.error),
    order:ordering(lead),receiverOrder:ordering(receiverLead),
    helper:all('helperStart').length,worker:all('workerStart').length,hits:sum('leaseHit'),
    misses:sum('leaseMiss'),invalidations:sum('invalidate'),cleanup:all('cleanupDone').length,
    ipcBytes:sum('ipcBytes'),reads:sum('axRead'),writes:sum('axWrite'),queue:Math.max(0,...all('queuePeak').map(e=>e.value)),
    rss:Math.max(0,...all('rss').map(e=>e.value)),outer,inner,unfinished,
    dispatched:all('workerDispatch').length,readbacks:all('readbackOK').length,
    received:order.length,ordered:order.length<=row.count&&order.every((v,i)=>v===i)&&
      all('receiverEffect').length===order.length&&all('receiverEffect').every((e,i)=>e.value===i+1),
    matched:row.received===true,unknown:row.results?.reduce((s,r)=>s+(r.unknown??0),0)??0,
    ...Object.fromEntries(['input','output','cacheRead','cacheWrite','totalTokens'].map(k=>[k,readUse(k)])),
    reportedCost:readUse('cost')||null,actualCharge:null,usageUnknown:unfinished+usage.filter(u=>!u?.totalTokens).length}
}
const fields=['firstEffect','verify','answer','leaseToReady','readyToHello','helloToView','validToIPC','dispatchLead','receiverLead','helper','worker','hits',
  'ipcBytes','reads','writes','rss','outer','inner','input','output','cacheRead','cacheWrite','totalTokens']
function compare(entries,a,b){
  const key=r=>JSON.stringify([r.build,r.scenario,r.index,r.group])
  const unique=new Map()
  for(const r of entries)unique.set(key(r),unique.has(key(r))?null:r)
  const eligible=[...unique.values()].filter(r=>r?.ok&&r.build)
  const pairs=eligible.filter(r=>r.group===a).map(x=>[x,unique.get(key({...x,group:b}))]).filter(([,y])=>y?.ok)
  const stages=['firstEffect','verify','answer']
  return {n:pairs.length,...Object.fromEntries(stages.map(key=>{
    const x=distribution(pairs.map(([x])=>x[key])),y=distribution(pairs.map(([,y])=>y[key]))
    return [key,{[a]:x,[b]:y,medianReductionPct:x&&y?round((1-y.p50/x.p50)*100):null,
      deltaMs:distribution(pairs.map(([x,y])=>x[key]-y[key]))}]
  }))}
}
export function report(input){
  const rows=input.map(metrics)
  const groups={},pairs={}
  for(const n of [1,2,3,4,6]){
    const entries=rows.filter(x=>x.n===n&&x.index>0)
    if(!entries.length)continue
    for(const name of 'ABCDFGHI'){
      const group=entries.filter(x=>x.group===name),good=group.filter(x=>x.ok)
      if(!group.length)continue
      const epochs=good.flatMap(x=>x.epochs)
      groups[name+n]={receiverEpochs:epochs.filter(e=>e.order).length,
        receiverEpochOverlap:epochs.filter(e=>e.order==='overlap').length,
        receiverEpochUncertain:epochs.filter(e=>e.order==='uncertain').length,
        missingCompletion:epochs.filter(e=>!e.finished).length,
        missingReceipt:epochs.filter(e=>!e.received).length,
        noWrites:good.filter(x=>x.skipped===n).length,
        unknownCost:group.filter(x=>x.reportedCost===null).length,
        runs:group.length,started:group.filter(r=>r.started).length,success:good.length,
        success95:successInterval(good.length,group.length),fail:group.length-good.length,
        overlap:good.filter(x=>x.order==='overlap').length,
        uncertain:good.filter(x=>x.order==='uncertain').length,
        receiverOverlap:good.filter(x=>x.receiverOrder==='overlap').length,
        receiverUncertain:good.filter(x=>x.receiverOrder==='uncertain').length,
        ...Object.fromEntries(fields.map(key=>[key,distribution(good.map(x=>x[key]))]))}
    }
    for(const pair of ['AB','BC','CD','AD','AC','CF','DF','GH','GI','HI'])pairs[pair+n]=compare(entries,...pair)
  }
  return {builds:[...new Set(input.map(x=>x.build))],preheat:rows.filter(r=>!r.index).length,
    failures:input.filter(x=>!x.ok).map(r=>({group:r.group,n:r.count,index:r.index,status:r.status,denied:r.denied,
      visible:r.visible,sameWindow:r.sameWindow,reasons:r.results?.map(t=>t.reason??t.state),received:r.order?.length})),groups,pairs,rows}
}
if(import.meta.main)console.log(JSON.stringify(report(process.argv.slice(2).flatMap(read)),null,2))
