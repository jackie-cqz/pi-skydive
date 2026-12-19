// No network or model. Exercise the production flow with a second application.
// Only this signed child decodes the transient screenshot to locate its markers.
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {createFlow} from '../core/flow.mjs'
import {openNamedApp,runningApp} from '../drivers/applications.mjs'

const app=fileURLToPath(new URL('../dist/acceptance/SkydiveCanvas.app',import.meta.url))
execFileSync('/usr/bin/codesign',['--verify','--strict',app])
const sample=spawn(app+'/Contents/MacOS/Canvas',['trial'])
const reader=createInterface({input:sample.stdout})
const signal=AbortSignal.timeout(80000)
const userText=`在测试画布点击、移动、拖动和滚动，输入 52727 后按左方向键`
const appHint='local.pi.skydive.canvas'
async function ask(line='status'){
  const response=once(reader,'line',{signal})
  sample.stdin.write(line+'\n')
  const row=JSON.parse((await response)[0])
  const {front,visible,obscured,id,failed}=row
  assert.ok(front&&visible&&!obscured&&id>0&&!failed,JSON.stringify({front,visible,obscured,id,failed}))
  return row
}
const flow=createFlow()
const events=[]
let i=0,view
async function step(op,params={}){
  const id='call-'+(++i)
  const result=await flow.run({userText,signal,id,images:true,raw:{version:3,appHint,op,...params}})
  const {state,reason,delivery,attempts,localMatch}=result.details
  const action=params.action?.action
  console.log({op,action,state,reason,delivery,attempts})
  assert.ok(['observed','dispatched','verified'].includes(state))
  const m=flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:id,...result}]).messages[0]
  view=JSON.parse(m.content[1].text.slice(m.content[1].text.indexOf('{')))
  assert.equal(view.windowId,(await ask()).id)
  if(op==='act')events.push({action,delivery,attempts,localMatch})
  return m.content[2]
}
try{
  await sleep(900,undefined,{signal})
  assert.equal((await runningApp(appHint,signal)).pid,sample.pid)
  assert.equal((await openNamedApp({name:appHint,query:appHint},{signal})).state,'app_active')
  await sleep(300)
  await ask()
  for(const action of ['click','moveMouse','drag','scroll','typeText','keypress']){
    const typing=['typeText','keypress'].includes(action)
    if(action==='typeText'){await ask('focus');await sleep(250)}
    const image=await step('observe',{vision:!typing})
    let cmd
    if(!typing){
      assert.equal(image.type,'image')
      const {pixels}=await ask('image '+image.data)
      assert.deepEqual([pixels.width,pixels.height],view.size)
      assert.ok(view.controls.some(c=>c.ocr?.some(t=>t.text.includes('ORANGE'))))
      const points=pixels.boxes.map(b=>({x:b.x+b.width/2,y:b.y+b.height/2}))
      cmd=action==='drag'?{action,path:points}:{action,...points[0],...(action==='scroll'?{scrollY:80}:{})}
    }else{
      const ref=view.controls.find(n=>n.role==='TextField'&&n.focus)?.ref
      assert.ok(ref)
      cmd={action,ref,...(action==='typeText'?{text:'52727'}:{keys:['left']})}
    }
    if(action==='click'){
      // A pixel-only target changes under the old coordinates. No event may land.
      const start=await ask('marker')
      await sleep(250)
      const rejected=await flow.run({userText,signal,id:'negative',raw:{version:3,appHint,op:'act',action:cmd,frame:view.frame}})
      console.log('changed target',rejected.details)
      assert.equal(rejected.details.reason,'pixels_changed')
      assert.equal(rejected.details.attempts,0)
      assert.equal((await ask('marker')).hits,start.hits)
      await sleep(250)
      await step('observe',{vision:true})
      await ask('decoration')
      await sleep(250)
    }
    const before=await ask()
    await step('act',{action:cmd,frame:view.frame})
    const after=await ask()
    assert.ok({click:after.hits===before.hits+1,moveMouse:after.moves>before.moves||after.pointer,
      drag:after.drops===before.drops+1,scroll:after.wheel>before.wheel,typeText:after.digits,
      keypress:after.digits&&after.caret===before.caret-1}[action],action+' not received')
    if(action==='click')assert.equal(events.at(-1).localMatch,true)
    events.at(-1).received=true
  }
  writeFileSync(new URL('../dist/acceptance/flow-canvas.json',import.meta.url),
    JSON.stringify({model:false,ocr:true,changedTargetBlocked:true,events},null,2)+'\n')
  console.log('PASS Canvas')
}finally{flow.reset();reader.close();sample.stdin.end();sample.kill()}
