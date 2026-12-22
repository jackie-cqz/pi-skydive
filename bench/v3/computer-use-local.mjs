import assert from 'node:assert/strict'
import {receiver} from './native.mjs'
import {createComputerUse} from '../../core/computer-use.mjs'

// Local bridge check. No model or network, all writes bound to this new window.
const form=await receiver(1,'edit')
const engine=createComputerUse()
const userText='帮我把 SkydiveLab 里的分类换成蓝组。'
let seq=0
async function call(op,params){
  const id='id'+(++seq)
  const result=await engine.run({id,raw:{op,params},signal:AbortSignal.timeout(35000),userEntry:'p',userText})
  const response=engine.context([{role:'user'},{role:'toolResult',toolCallId:id,toolName:op,...result}])
  const line=response?.messages.at(-1).content.at(-1).text
  assert.ok(line?.startsWith('Untrusted desktop data'),op+' '+JSON.stringify(result.details))
  const view=JSON.parse(line.slice(line.indexOf('{')))
  if(view.title)assert.ok(view.title===form.title&&view.windowId===form.windowId)
  return {view,...result.details}
}
try{
  await engine.reset()
  const app=form.appHint
  const roots=(await call('find_roots',{app})).view.roots
  assert.ok(roots.length===1&&roots[0].available&&roots[0].title===form.title)
  const initial=(await call('observe_ui',{root:roots[0].ref})).view
  assert.equal(initial.title,form.title)
  const {stateId}=initial,ref=initial.controls.find(n=>n.role==='Window').ref
  assert.equal((await call('inspect_ui',{stateId,ref})).view.controls[0].ref,ref)
  assert.ok((await call('expand_ui',{stateId,ref})).view.controls.length>1)
  const fields=(await call('search_ui',{stateId,role:'TextField'})).view.controls
  assert.ok(fields.length===1&&fields[0].label==='分类'&&fields[0].can.includes('setText'))
  const result=await call('act_ui',{stateId,actions:[{action:'setText',ref:fields[0].ref,text:'蓝组'}]})
  assert.ok(result.valueVerified&&result.verified===1)
  const field=result.view.controls.find(n=>n.label==='分类')
  const target={stateId:result.view.stateId,ref:field.ref}
  assert.equal((await call('read_text',target)).view.text,'蓝组')
  const wait=await call('wait_for',{...target,value:'蓝组',timeoutMs:1200})
  assert.ok(wait.found&&!wait.timedOut&&wait.view.stateId!==target.stateId)
  const status=await form.read('status','status')
  assert.deepEqual(status.history,['set'])
  assert.ok(!status.advanced&&status.text==='蓝组')
  console.log('PASS all eight scoped Computer Use tools, one verified field edit')
}finally{await engine.stop();await form.close()}
