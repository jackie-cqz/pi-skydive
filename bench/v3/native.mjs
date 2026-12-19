import assert from 'node:assert/strict'
import {createInterface} from 'node:readline'
import {spawn,execFileSync} from 'node:child_process'
import {randomBytes} from 'node:crypto'
import {once} from 'node:events'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {runningApp} from '../../drivers/applications.mjs'
import {verifiedProfile} from '../../drivers/profiles.mjs'
import {createFlow} from '../../core/flow.mjs'

export async function receiver(count,interruptAt){
  const recovery=Number.isInteger(interruptAt)||['fold','ready','satisfied','ambiguous','prefs','pair'].includes(interruptAt)
  const general=/^(?:closed|selected|open|edit|media|playing|form|menu|page|duplicate)2?$/.test(interruptAt)
  const appHint=general?'SkydiveLab':recovery?'SkydiveDraft':'SkydiveBench'
  const app=fileURLToPath(new URL('../../dist/v3/'+appHint+'.app',import.meta.url))
  execFileSync('/usr/bin/codesign',['--verify','--strict',app])
  const nonce=randomBytes(8).toString('hex'),title=appHint+' '+nonce
  const child=spawn(app+'/Contents/MacOS/'+appHint,[nonce,...(general?[interruptAt]:[String(count)]),...(recovery?[String(interruptAt)]:[])])
  const exit=once(child,'exit')
  const reader=createInterface({input:child.stdout})
  const rows=[]
  const read=async(event,cmd)=>{
    const signal=AbortSignal.timeout(5000)
    for(;;){
      const result=once(reader,'line',{signal})
      if(cmd){child.stdin.write(cmd+'\n');cmd=null}
      const row=JSON.parse((await result)[0])
      if(row.event===event)return row
    }
  }
  reader.on('line',s=>rows.push(JSON.parse(s)))
  const close=async()=>{if(child.exitCode===null&&!child.signalCode)child.stdin.end('quit\n');await exit;reader.close()}
  try{
    const {id:windowId,secondary}=await read('ready')
    await sleep(300)
    const process=await runningApp(appHint,AbortSignal.timeout(8000))
    assert.equal(process.pid,child.pid)
    assert.ok(process.processStart,'missing process identity')
    assert.equal(process.path,app)
    assert.equal(!!await verifiedProfile(process),!recovery&&!general)
    if(recovery){
      // Wait for the new sample to appear on the active Space before a
      // trial. Never reset an interrupted write or move a user's window.
      let ready=await read('status','status')
      for(let i=0;i<3&&!ready.available;i++){
        assert.ok(ready.values.every(v=>v===''))
        await read('reset','reset')
        await sleep(300)
        ready=await read('status','status')
      }
      assert.ok(ready.available&&ready.id===windowId,'fixture unavailable before trial')
    }
    const sync=async()=>{
      let best={error:Infinity}
      for(let i=0;i<5;i++){
        const t=performance.now(),r=await read('pong','ping'),end=performance.now()
        const error=(end-t)/2
        if(error<best.error)best={offset:t+error-r.at,error}
      }
      return best
    }
    return {appHint,title,windowId,secondary,sourceTitle:'Source '+nonce,rows,sync,read,close}
  }catch(e){await close();throw e}
}

export function client(flow,form,extra={}){
  let latest,seq=0
  const signal=AbortSignal.timeout(150000)
  async function call(op,params={}){
    const id='call-'+(++seq)
    const raw={version:3,appHint:form.appHint,windowId:form.windowId,op,
      ...(['act','run'].includes(op)?{frame:latest.frame}:{windowTitle:form.title}),...params}
    const result=await flow.run({id,raw,signal,...extra})
    const message=flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:id,...result}])?.messages[0]
    const line=message?.content[1]?.text
    latest=line?JSON.parse(line.slice(line.indexOf('{'))):undefined
    if(latest?.windows)latest=undefined
    if(latest)assert.ok(latest.title===form.title&&latest.windowId===form.windowId,JSON.stringify(result.details))
    return result.details
  }
  return {call,get view(){return latest}}
}

if(import.meta.main&&process.argv[2]==='--native'){
  const form=await receiver(4)
  const rows=[]
  const flow=createFlow(undefined,{config:{reuse:'turn',trace:'metrics',plan:'step'},sink:e=>rows.push(e)})
  try{
    const c=client(flow,form,{userText:'填写测试表单'})
    console.log(await c.call('observe'))
    console.log(c.view?.controls?.map(n=>[n.role,n.identifier,n.label,n.value,n.can]))
    for(let i=0;i<4;i++){
      const ref=c.view.controls.find(n=>n.identifier==='sky-'+(i+1)).ref
      const r=await c.call('act',{action:{action:'setText',ref,text:'TEST'+i}})
      console.log(r)
      assert.equal(r.state,'verified')
    }
    const status=await form.read('status','status')
    assert.deepEqual(status.values,['TEST0','TEST1','TEST2','TEST3'])
    assert.equal(rows.filter(x=>x.name==='workerStart').length,2)
    assert.deepEqual(form.rows.filter(x=>x.event==='effect').map(x=>x.index),[0,1,2,3])
    console.log('PASS native read + four writes')
  }finally{
    await flow.stop()
    console.log(rows.filter(x=>['leaseHit','helperStart','workerStart','workerHello','cleanupDone'].includes(x.name)))
    await form.close()
  }
}
