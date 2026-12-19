// An unregistered AppKit layout. Only its independent process can confirm
// the final state. The audit extension can veto calls but cannot add actions.
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {receiver,client} from './native.mjs'
import {build} from '../../drivers/daily.mjs'
import {createFlow} from '../../core/flow.mjs'
import {model} from './fixture.mjs'
import {decide} from './mixed.mjs'

const [scenario,profile,flag,measure]=process.argv.slice(2)
assert.ok(['fold','ready','satisfied','ambiguous','prefs','pair'].includes(scenario))
assert.ok(scenario==='pair'?profile==='transfer':['local','batch','stream','shadow','step'].includes(profile))
assert.ok(['--native','--paid-deepseek'].includes(flag))
assert.ok(!measure||measure==='--measure'&&flag==='--paid-deepseek')
assert.ok(profile!=='step'||flag==='--paid-deepseek')
const form=await receiver(1,scenario)
try{
  const {appHint,title,windowId,sourceTitle,secondary}=form
  const userText=scenario==='prefs'?
    '在 '+appHint+' 的「'+title+'」窗口中，关闭「提示」，主题选「深色」，核对后停止。':
    scenario==='pair'?
    '在 '+appHint+' 中，把「'+sourceTitle+'」窗口的「内容」复制到「'+title+'」窗口的「分类」，核对后停止。':
    '在 '+appHint+' 的「'+title+'」窗口中，把分类填成「蓝组」，开启「显示配送」，配送方式选「自提」，核对后停止。'
  const sync=measure?await form.sync():null
  const spec={measure:!!measure,appHint,title,windowId,sourceTitle,secondary,userText,profile,labels:['分类'],values:['蓝组']}
  let report
  if(flag==='--paid-deepseek'){
    const file=fileURLToPath(new URL('daily.py',import.meta.url))
    const {stdout}=await promisify(execFile)('python3',['-B',file,flag],{env:{...process.env,SKY_TRIAL:JSON.stringify(spec)},timeout:140000})
    report=JSON.parse(stdout)
  }else{
    const flow=createFlow(undefined,{config:{plan:'auto',autonomous:profile,reuse:'turn'}})
    try{
      const ctx=profile==='local'?undefined:model({chunks:(_,view)=>decide(view).map(v=>JSON.stringify(v)+'\n')}).ctx
      const c=client(flow,form,{ctx,userText})
      if(scenario==='pair')await client(flow,{appHint,title:sourceTitle,windowId:secondary},{ctx,userText}).call('observe')
      const first=await c.call('observe')
      const mode=c.view?.recommendedMode
      const roles=c.view?.controls.map(n=>[n.role,n.can,n.selected])
      const result=c.view?scenario==='pair'?await c.call('act',{action:{action:'navigate',choice:'n1'}}):
        await c.call('run',{mode:'autonomous'}):undefined
      report={mode,results:[first,result],roles}
    }finally{await flow.stop()}
  }
  const status=await form.read('status','status')
  const events=form.rows.filter(e=>['effect','toggle','choose','submit'].includes(e.event)).map(e=>e.event)
  const correct=scenario==='prefs'?!status.opened&&status.pickup:status.values[0]==='蓝组'&&(scenario==='pair'||status.opened&&status.pickup)
  if(sync){
    const t0=report.events?.find(e=>e.name==='turnStart')?.ms
    if(t0){
      for(const e of report.events)e.ms-=t0
      for(const row of form.rows.filter(e=>['effect','toggle','choose','submit'].includes(e.event))){
        report.events.push({name:'receiverEffect',value:['effect','toggle','choose','submit'].indexOf(row.event)+1,
          ms:row.at+sync.offset+performance.timeOrigin-t0})
      }
      report.events.sort((a,b)=>a.ms-b.ms)
      report.error=sync.error+Math.max(0,...report.events.filter(e=>e.name==='clockError').map(e=>e.value))
    }
  }
  console.log(JSON.stringify({scenario,profile,build:build.slice(0,12),report,correct,events}))
  if(flag==='--paid-deepseek'){
    assert.ok(report.status==='done'&&report.answered&&!report.denied&&report.reloaded)
    assert.ok(report.results.every(r=>r.build===build.slice(0,12)))
  }
  const r=report.results.at(-1)
  if(profile==='local'){
    assert.equal(r.transport,'local')
    assert.equal(r.modelRequests,0)
  }
  if(profile==='shadow'){
    assert.equal(events.length,0);assert.equal(r.reason,'shadow_only')
  }else if(scenario==='ambiguous'){
    assert.ok(!events.includes('choose')&&!events.includes('submit'))
    assert.equal(r.state,'unverified')
    assert.equal(r.reason,'ambiguous_group')
  }else{
    assert.equal(r.state,'verified')
    assert.ok(correct&&!r.unknown)
    const wanted={prefs:['toggle','choose'],pair:['effect'],satisfied:[],fold:['effect','toggle','choose'],ready:['effect','choose']}
    assert.deepEqual(events.sort(),wanted[scenario].sort())
  }
}finally{await form.close()}
