// Isolated, signed AppKit fixture. No cloud model, raw screenshots or clipboard.
import {settings} from '../core/trace.mjs'
import {createFlow} from '../core/flow.mjs'
import {spawn,execFileSync} from 'node:child_process'
import {setTimeout as sleep} from 'node:timers/promises'
import {randomBytes} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {runningApp,openNamedApp} from '../drivers/applications.mjs'
const app=fileURLToPath(new URL('../dist/p7/SkydiveForm.app',import.meta.url))
execFileSync('codesign',['--verify','--strict',app])
const marker='Visual-'+randomBytes(6).toString('hex')
const lookup=process.argv.includes('--lookup')
const suggest=process.argv.includes('--suggest')
const sample=spawn(app+'/Contents/MacOS/SkydiveForm',[marker,lookup?'lookup':suggest?'suggest':'visual'])
let log=''
sample.stdout.setEncoding('utf8').on('data',s=>log+=s)
const timings=process.argv.includes('--timings')
const flow=createFlow(undefined,timings?{
  config:settings({...process.env,PI_SKYDIVE_TRACE:'metrics'}),
  sink:e=>{if(e.name.startsWith('visual'))console.log(e.name,Math.round(e.value))}
}:undefined)
const signal=AbortSignal.timeout(100000)
const userText=`在样本的 Filter 框输入 ${suggest?'1':'52727'}，选择 PINE`
const appHint='local.pi.skydive.form'
let view,count=0
async function step(action){
  const raw={version:3,appHint,windowTitle:'SkydiveForm '+marker,...(action?{op:'act',action,frame:view.frame}:{op:'observe',vision:true})}
  const id='visual-'+(++count)
  const result=await flow.run({userText,id,signal,raw})
  const line=flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:id,...result}])?.messages[0].content[1]?.text
  const data=line&&JSON.parse(line.slice(line.indexOf('{')))
  if(!timings)console.log(result.details,{focus:data?.visualFocus,options:data?.popup?.items,blocked:data?.overlayBlocked,
    ocr:data?.controls.flatMap(n=>n.ocr??[])})
  if(!data)console.log('events',log.trim().split('\n').map(s=>JSON.parse(s).event))
  assert.ok(data)
  view=data
  return result.details
}
try{
  await sleep(1100)
  assert.equal((await runningApp(appHint,signal)).pid,sample.pid)
  assert.equal((await openNamedApp({name:appHint,query:appHint},{signal})).state,'app_active')
  if(lookup){
    const raw={version:3,appHint,op:'lookup',query:'PINE'}
    const userText='Open '+appHint+', search for item "PINE", select the item from search results, check whether the editor is empty, preserve the draft, do not submit'
    const result=await flow.run({id:'lookup',userText,signal,raw})
    console.log(result.details)
    const events=log.trim().split('\n').map(s=>JSON.parse(s))
    console.log(events.map(s=>s.event))
    assert.equal(result.details.verified,3)
    assert.equal(result.details.inspection,'no_visible_text_near_caret')
    assert.deepEqual(events.at(-1),{event:'chosen',value:'PINE',selected:'PINE',clicks:1})
    console.log('PASS local search and inspection')
  }else await checkSteps()
}finally{await flow.stop();sample.kill()}

async function checkSteps(){
  await step()
  const field=view.controls.flatMap(n=>n.ocr??[]).find(t=>t.text==='Filter')
  const [x,y,w,h]=field.box
  if(suggest)assert.match(field.ref,/^@t\d+$/)
  const focus=suggest?{action:'click',ref:field.ref}:{action:'click',x:x+w/2,y:y+h/2}
  await step(focus)
  assert.ok(view.visualFocus)
  if(process.argv.includes('--blink')){
    let matched=false
    for(let i=0;i<6&&!matched;i++){
      const [cx,cy]=view.visualFocus.box
      const detail=await step({action:'moveMouse',x:cx+2+i,y:cy+6})
      assert.equal(detail.state,'dispatched')
      matched=detail.blink
      if(!matched)await sleep(100+i*75)
    }
    assert.ok(matched,'could not sample opposite phases')
    console.log('PASS pointer through opposite blink phases')
  }
  if(suggest)assert.ok(view.popup?.items.length)
  const text=suggest?'1':'52727'
  const typed=await step({action:'visualType',text})
  assert.equal(typed.state,'verified')
  assert.ok(typed.visualInput)
  const item=view.popup.items.find(n=>n.text==='PINE')
  assert.ok((await step({action:'click',ref:item.ref})).popupClick)
  const rows=log.trim().split('\n').map(s=>JSON.parse(s))
  assert.equal(rows.at(-1).value,text)
  assert.equal(rows.at(-1).selected,'PINE')
  assert.equal(rows.at(-1).clicks,1)
  console.log('PASS visual')
}
