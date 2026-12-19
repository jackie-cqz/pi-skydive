// Offline matrix. Report planner replay and receiver checks separately from
// real model performance. No effects leave the fixture.
import assert from 'node:assert/strict'
import {generalFixture} from './general-fixture.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'

export const families=['selection','form','detail','media']
// Alternate outlines and controls are independent of the development cases.
// Use a permutation to vary state without changing the paired goals.
export function holdout(family,index,sealed=false){
  const k=(17*index+7)%30
  const catalog=index%2?
    {app:'Orchard',folder:'山野',item:'观察笔记',key:'出版时间',label:'等级',value:'新芽',button:'Details',title:'EAST'}:
    {app:'Archive',folder:'外业',item:'地图册',key:'归档日期',label:'色调',value:'琥珀',button:'Next',title:'DUSK'}
  if(sealed)Object.assign(catalog,index%2?
    {app:'DeskMap',folder:'采购部',item:'年度摘要',key:'版本号',label:'标记',value:'海蓝',pane:'SplitGroup',propertyRole:'StaticText',title:'RAIN'}:
    {app:'CollectionKit',folder:'季度',item:'春季汇总',key:'采集日期',label:'层级',value:'青山',pane:'Group',propertyRole:'Heading',title:'RIVER'})
  return {catalog,variant:k%3!==2,paged:family==='selection'&&k%3===0,
    popup:family==='media'&&k%2===0,playing:family==='media'&&k%5===2,
    opened:k%4!==0,selected:k%6===1,menu:family==='form'&&k%2===1}
}
const quantile=(samples,p)=>[...samples].sort((a,b)=>a-b)[Math.ceil(samples.length*p)-1]??null
export function proportion(success,n){
  const z=1.95996398454,p=success/n,z2=z*z,base=1+z2/n
  const center=(p+z2/(2*n))/base
  const margin=z*Math.sqrt((p*(1-p)+z2/(4*n))/n)/base
  return [Math.max(0,center-margin),Math.min(1,center+margin)].map(x=>Number(x.toFixed(4)))
}
export function summary(rows){
  const passed=rows.filter(r=>r.ok)
  const values=k=>passed.map(r=>r[k]).filter(Number.isFinite)
  const metrics={}
  for(const k of ['first','verify','answer','workerStarts','modelRequests','tokens']){
    const sample=values(k)
    metrics[k]={n:sample.length,p50:quantile(sample,.5),p95:quantile(sample,.95)}
  }
  return {n:rows.length,success:passed.length,interval:proportion(passed.length,rows.length),metrics,
    failures:rows.filter(r=>!r.ok).map(({index,reason})=>({index,reason}))}
}
async function run(opts){
  const t=generalFixture(opts)
  try{
    const {ok,details,state}=await t.run()
    const first=state.events.find(e=>e.name==='receiverEffect')
    const verify=state.events.findLast(e=>e.name==='finalVerify')
    assert.ok(!state.active&&state.peak<=1&&!state.openedItems)
    return {ok,index:opts.index,reason:details.reason,actions:state.history.length,first:first?.ms,verify:verify?.ms,
      workerStarts:state.access.length,modelRequests:details.modelRequests,unknown:details.unknown,route:details.route}
  }finally{await t.flow.stop()}
}
export async function matrix(){
  const results={}
  for(const family of families){
    results[family]={}
    for(const mode of ['batch','stream']){
      const rows=[]
      for(let index=0;index<30;index++){
        const opts={index,family,mode,variant:index%2===1,popup:family==='media'&&index%2===1,paged:family==='selection'&&index%4===0,playing:family==='media'&&index%5===4}
        rows.push(await run(opts))
      }
      results[family][mode]=summary(rows)
    }
  }
  let stops=0,faults=0
  for(let i=0;i<100;i++){
    const mode=i%2?'stream':'batch'
    const phase=['observe','effect','offer','model'][Math.floor(i/2)%4]
    let atStop
    const stop=()=>{
      if(atStop!==undefined)return
      atStop=t.state.history.length
      void t.flow.stop()
    }
    const t=generalFixture({family:'detail',mode,index:i,hook:(p,state)=>{
      if(p===phase&&(p!=='observe'||state.reads===Math.floor(i/8)%2))stop()
    },provider:{before(i){if(phase==='offer'&&i===1||phase==='model'&&!i)stop()}}})
    try{
      const {details,state}=await t.run()
      assert.notEqual(atStop,undefined)
      assert.equal(state.history.length,atStop)
      assert.ok(['cancelled','unverified'].includes(details.state))
      assert.equal(state.active,0)
      stops++
    }finally{await t.flow.stop()}
  }
  const negatives=[
    ['selection','duplicate',0],['selection','wrong_detail',1],['selection','drift',0],
    ['selection','hidden',0],['selection','stalled',1],['detail','lost',1],['detail','blocked',0],
    ['form','menu_owner',1],['media','ad',3],['media','static',4]
  ]
  for(let i=0;i<80;i++){
    const [family,fault,expected]=negatives[i%negatives.length]
    const row=await run({family,mode:Math.floor(i/10)%2?'stream':'batch',opened:true,index:1,
      fault,paged:fault==='stalled'})
    assert.equal(row.ok,false)
    assert.equal(row.actions,expected,JSON.stringify({fault,row}))
    faults++
  }
  return {build:fingerprint().slice(0,12),simulated:true,planner:'replay',results,stops,faults}
}
if(import.meta.main){
  const result=await matrix()
  console.log(JSON.stringify(result))
  for(const pair of Object.values(result.results))
    for(const row of Object.values(pair))assert.ok(row.success/row.n>=.9,JSON.stringify(row.failures))
}
