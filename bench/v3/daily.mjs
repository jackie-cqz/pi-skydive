import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {mkdtempSync,rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {browser} from '../v2/acceptance/run.mjs'
import {openDaily,build} from '../../drivers/daily.mjs'
import {createFlow} from '../../core/flow.mjs'
import {settings} from '../../core/trace.mjs'
import {model} from './fixture.mjs'
import {receiver,client} from './native.mjs'

const args=process.argv.slice(2)
assert.ok(args[0]==='--native'&&args.every(x=>['--native','--step','--draft','--cold','--paid-deepseek','--direct'].includes(x)))
const direct=args.includes('--direct')
const paid=args.includes('--paid-deepseek'),step=args.includes('--step'),draft=args.includes('--draft')
const cold=args.includes('--cold')
assert.ok(!cold||step&&!draft)
assert.ok(!step||!paid)
const labels=draft?['分类','负责人']:['组别','城市']
const values=draft?['蓝组','小李']:['蓝组','杭州']
async function exercise({appHint,title,windowId}){
  const userText='在 '+appHint+' 的「'+title+'」窗口中，把'+labels.map((k,i)=>k+'填成'+values[i]).join('，')+'，核对后停止。'
  if(paid){
    const file=fileURLToPath(new URL('daily.py',import.meta.url))
    const {stdout}=await promisify(execFile)('python3',['-B',file,'--paid-deepseek'],{
      env:{...process.env,SKY_TRIAL:JSON.stringify({appHint,title,windowId,userText,labels,values,profile:direct?'direct':undefined})},timeout:140000})
    return JSON.parse(stdout)
  }
  const events=[],results=[]
  const config=settings({...(direct?{PI_SKYDIVE_PLAN:'auto'}:{}),PI_SKYDIVE_TRACE:'metrics',...(cold?{PI_SKYDIVE_REUSE:'off'}:{})})
  const flow=createFlow(undefined,{config,sink:e=>events.push(e)})
  const count=name=>events.filter(e=>e.name===name).length
  const c=client(flow,{title,appHint,windowId},{ctx:model().ctx,userText})
  try{
    results.push(await c.call('observe'))
    const mode=c.view?.recommendedMode??c.view?.runMode
    const field=i=>c.view.controls.find(n=>n.role==='TextField'&&n.label===labels[i])
    if(c.view&&mode){
      const targets=labels.map((_,i)=>({ref:field(i).ref,value:values[i]}))
      if(!direct)assert.ok(targets.every(t=>c.view.runFields.includes(t.ref)))
      if(step){
        for(const [i,text] of values.entries()){
          results.push(await c.call('act',{action:{action:'setText',ref:field(i).ref,text}}))
          if(results.at(-1).state!=='verified')break
        }
      }else results.push(await c.call('run',direct?{mode}:{mode,goal:userText,targets}))
    }
    return {status:'local',reuse:config.reuse,mode,results,workers:count('workerStart'),hits:count('leaseHit')}
  }finally{await flow.stop()}
}
async function check(form,collect){
  const report=await exercise(form)
  const receipt=await collect()
  const {results}=report
  console.log(JSON.stringify({build:build.slice(0,12),app:form.appHint,...report,...receipt}))
  assert.equal(results[0]?.state,'observed')
  assert.equal(results.at(-1)?.state,'verified')
  assert.equal(results.reduce((v,x)=>v+x.attempts,0),2)
  assert.equal(results.reduce((v,x)=>v+(x.verified??0),0),2)
  assert.ok(results.every(x=>!x.unknown))
  if(draft)assert.ok(results.some(x=>x.recovered===1)&&receipt.returned)
  assert.deepEqual(receipt.effects,[0,1])
  assert.ok(receipt.correct)
  if(paid)assert.ok(report.status==='done'&&!report.denied&&report.answered)
  else if(!draft)assert.equal(report.workers,cold?3:2)
  if(step&&!draft)assert.equal(report.hits,cold?0:1)
  if(direct)assert.ok(report.mode==='direct'&&results[1].modelRequests===0)
  else if(!step)assert.ok(report.mode==='stream'&&results[1].rounds===1)
}

if(draft){
  const form=await receiver(2,0)
  try{
    await check(form,async()=>{
      const status=await form.read('status','status')
      return {effects:form.rows.filter(e=>e.event==='effect').map(e=>e.index),
        returned:form.rows.some(e=>e.event==='returned'&&e.id===form.windowId),
        correct:status.values.every((v,i)=>v===values[i])&&status.values.length===2}
    })
  }finally{await form.close()}
}else{
  const profile=mkdtempSync('/private/tmp/sky-v3-chrome-')
  const nonce=randomBytes(12).toString('hex'),path='/'+nonce
  const title='Sample-'+nonce
  const effects=[]
  // No submission controls. Independent receiver sends only indices and equality bits to loopback.
  const page='<meta charset="utf-8"><title>'+title+'</title><h1>登记</h1>'+
    labels.map(k=>'<p><input aria-label="'+k+'"></p>').join('')+
    '<script>const fields=[...document.querySelectorAll("input")],expected='+JSON.stringify(values)+
    ';let seq=0;document.addEventListener("input",e=>{const i=fields.indexOf(e.target);'+
    'fetch(location.pathname,{method:"POST",body:JSON.stringify([++seq,i,e.target.value===expected[i],'+
    'fields.every((f,j)=>f.value===expected[j])])})})</script>'
  const server=createServer((req,res)=>{
    if(req.url!==path){res.writeHead(404);return res.end()}
    if(req.method==='GET'){res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'});return res.end(page)}
    let data=''
    req.on('data',s=>{if(data.length<100)data+=s})
    req.on('end',()=>{
      if(/^\[\d+,[01],(true|false),(true|false)\]$/.test(data))effects.push(JSON.parse(data))
      res.writeHead(204);res.end()
    })
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  try{
    await browser('http://127.0.0.1:'+server.address().port+path,async q=>{
      const signal=AbortSignal.timeout(15000)
      const w=await openDaily({signal,flow:true,browser:true})
      let form
      try{
        await w.begin(null)
        const rows=(await w.invoke('find_roots',q,signal)).result.details.windows
        const found=rows.filter(r=>r.windowTitle.includes(title)&&r.pid===q.pid&&r.isOnscreen)
        assert.equal(found.length,1)
        form={appHint:'Google Chrome',title:found[0].windowTitle,windowId:found[0].windowId}
      }finally{await w.close()}
      await check(form,async()=>{
        await sleep(300)
        effects.sort((a,b)=>a[0]-b[0])
        return {effects:effects.map(e=>e[1]),correct:effects.every(e=>e[2])&&!!effects.at(-1)?.[3]}
      })
    },{profile,app:false})
  }finally{server.close();rmSync(profile,{force:true,recursive:true,maxRetries:3})}
}
