import {spawn,execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {randomBytes} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {readdirSync,existsSync} from 'node:fs'
import {runningApp} from '../../drivers/applications.mjs'
import {build} from '../../drivers/daily.mjs'
import {createSession,testedPi} from '../../core/session.mjs'

const n=Number(process.argv[3])
assert.ok(process.argv[2]==='--native'&&Number.isSafeInteger(n)&&n>0&&n<=100,'Use --native N, AX, foreground test form and local-only OCR.')
const app=fileURLToPath(new URL('../../dist/v3/SkydiveScope.app',import.meta.url))
execFileSync('/usr/bin/codesign',['--verify','--strict',app])
const nonce=randomBytes(8).toString('hex'),title='SkydiveScope '+nonce,appHint='SkydiveScope'
const sample=spawn(app+'/Contents/MacOS/SkydiveScope',[nonce])
const exit=once(sample,'exit')
const dirs=()=>readdirSync('/private/tmp').filter(x=>/^sky-daily-[a-zA-Z0-9]{6}$/.test(x))
const initial=new Set(dirs())
let log=''
sample.stdout.setEncoding('utf8').on('data',s=>log+=s)
try{
  for(let i=0;i<80&&!log.includes('popup')&&sample.exitCode===null&&!sample.signalCode;i++)await sleep(100)
  assert.ok(log.includes('popup'),'resource window not ready')
  await sleep(1100)
  const processInfo=await runningApp('local.pi.skydive.scope',AbortSignal.timeout(8000))
  assert.equal(processInfo.pid,sample.pid)
  assert.equal(processInfo.path,app)
  for(let i=0;i<n;i++){
    const metrics=[]
    const config={plan:'step',reuse:'turn',trace:'metrics'}
    const session=createSession(testedPi,{config,sink:e=>metrics.push(e)})
    const ctx={mode:'tui',hasUI:true,ui:{setStatus(){}}}
    const signal=AbortSignal.timeout(80000)
    const call=(id,params)=>session.desktopTask({ctx,enabled:true,daily:{},id,signal,userText:'测试浮窗点击',
      raw:{version:3,appHint,windowTitle:title,...params}})
    assert.equal(session.history().length,0)
    try{
      const watch=await call('watch',{op:'watch',vision:true,until:'PINE',timeoutMs:3000})
      assert.equal(watch.details.state,'verified',JSON.stringify(watch.details))
      const m=session.flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:'watch',...watch}]).messages[0]
      const line=m.content[1].text
      const view=JSON.parse(line.slice(line.indexOf('{')))
      assert.equal(view.title,title)
      assert.ok(view.popup?.items.some(x=>x.text==='PINE'))
      assert.ok(view.controls.flatMap(n=>n.ocr??[]).some(x=>x.text==='Filter'))
      // The invalid ref deliberately exercises drive startup and a fresh OCR
      // read without moving the user's pointer even once during the soak.
      const drive=await call('drive',{op:'act',frame:view.frame,action:{action:'click',ref:'@p9999'}})
      assert.equal(drive.details.reason,'unseen_target',JSON.stringify(drive.details))
      assert.equal(drive.details.attempts,0)
      assert.doesNotMatch(JSON.stringify([session.history(),metrics,drive,watch]),/Filter|PINE|SkydiveScope|@p|data:image/)
    }finally{await session.shutdown()}
    assert.equal(session.history().length,0)
    assert.equal(session.flow.context([]),undefined)
    const count=name=>metrics.filter(x=>x.name===name).length
    assert.equal(count('helperStart'),2)
    assert.equal(count('workerStart'),2)
    assert.equal(count('cleanupDone'),2)
    assert.equal(count('cleanupFailed'),0)
    assert.ok(!log.includes('chosen')&&!log.includes('key'))
    console.log(JSON.stringify({build:build.slice(0,12),index:i,watch:true,popup:true,ocr:true,drivePreflight:true,
      writes:count('axWrite'),cleaned:count('cleanupDone'),rss:Math.max(...metrics.filter(x=>x.name==='rss').map(x=>x.value))}))
  }
}finally{sample.stdin.end();await exit}
const remaining=dirs().filter(d=>!initial.has(d))
console.log(JSON.stringify({n,globalNewDirs:remaining.length,globalNewSockets:remaining.filter(d=>existsSync('/private/tmp/'+d+'/bridge.sock')).length}))
