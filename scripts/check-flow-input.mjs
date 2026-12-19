// Run the production flow against a signed, disposable AppKit editor only.
// No model, clipboard, screenshot, pointer or network involved.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createFlow} from '../core/flow.mjs'
import {openNamedApp,runningApp} from '../drivers/applications.mjs'

const app=fileURLToPath(new URL('../dist/acceptance/SkydiveCanvas.app',import.meta.url))
execFileSync('/usr/bin/codesign',['--verify','--strict',app])
const sample=spawn(app+'/Contents/MacOS/Canvas',['trial'])
const reader=createInterface({input:sample.stdout})
const signal=AbortSignal.timeout(65000)
const userText=`在测试画布输入 lanxing，追加 27，向左移动光标一次`
const appHint='local.pi.skydive.canvas'
async function ask(line='status'){
  const response=once(reader,'line',{signal})
  sample.stdin.write(line+'\n')
  const row=JSON.parse((await response)[0])
  assert.ok(row.front&&row.visible&&!row.obscured&&row.id>0&&!row.failed)
  return row
}
const flow=createFlow()
let seq=0,view
async function run(action){
  const id='call-'+(++seq)
  const raw={version:3,appHint,...(action?{op:'act',frame:view.frame,action}:{op:'observe'})}
  const result=await flow.run({userText,signal,id,raw})
  const m=flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:id,...result}])?.messages[0]
  const text=m?.content[1]?.text
  if(text){
    view=JSON.parse(text.slice(text.indexOf('{')))
    assert.equal(view.windowId,(await ask()).id)
  }
  console.log(action?.action??'observe',result.details)
  return result.details
}
try{
  await sleep(900,undefined,{signal})
  assert.equal((await runningApp(appHint,signal)).pid,sample.pid)
  assert.equal((await openNamedApp({name:appHint,query:appHint},{signal})).state,'app_active')
  await sleep(300)
  await ask('focus')
  await sleep(200)
  const text='lanxing'
  const editor=()=>view.controls.find(n=>n.role==='TextField'&&n.focus)
  await run()
  assert.equal((await ask()).length,0)
  const root=view.controls.find(n=>n.role==='Window')
  const rejected=await run({action:'typeText',ref:root.ref,text})
  assert.equal(rejected.reason,'need_focused_editor')
  assert.equal(rejected.attempts,0)
  assert.equal((await ask()).length,0)
  await run()
  const cmd={action:'typeText',ref:editor().ref,text}
  const typed=await run(cmd)
  assert.equal(typed.delivery,'ax')
  assert.equal(typed.state,'verified')
  assert.equal(editor().value,text)
  assert.equal((await ask()).length,text.length)
  await run()
  const duplicate=await run(cmd)
  assert.equal(duplicate.reason,'already_typed')
  assert.equal(duplicate.attempts,0)
  assert.equal((await ask()).length,text.length)
  await run()
  const append=await run({...cmd,text:'27'})
  assert.equal(append.delivery,'pid')
  assert.equal(append.state,'verified')
  assert.equal((await ask()).length,text.length+2)
  const before=await ask()
  const left=await run({action:'keypress',ref:editor().ref,keys:['left']})
  assert.equal(left.delivery,'pid')
  assert.equal((await ask()).caret,before.caret-1)
  console.log('PASS window input rejected, exact single insertion, replay blocked, caret moved once')
}finally{flow.reset();reader.close();sample.stdin.end();sample.kill()}
