import assert from 'node:assert/strict'
import {receiver} from './native.mjs'
import {createComputerUse} from '../../core/computer-use.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'
import {assertConsole} from '../../drivers/console.mjs'

// Only the two ephemeral windows from this process are eligible. The
// independent receiver checks what was written before it closes both.
assertConsole()
const form=await receiver(1,'pair')
const engine=createComputerUse({config:{reuse:'turn'}})
let seq=0,userText
const app=form.appHint
async function turn(text){
  await engine.reset()
  userText=text
}
async function call(op,params){
  const id='local-'+(++seq)
  const result=await engine.run({id,raw:{op,params},signal:AbortSignal.timeout(20000),userEntry:'fixture',userText})
  const msg={role:'toolResult',toolName:op,toolCallId:id,...result}
  const line=engine.context([{role:'user'},msg])?.messages[1].content[1]?.text
  return {...result.details,view:line&&JSON.parse(line.slice(line.indexOf('{')))}
}
try{
  await turn('查看 '+app+' 的窗口')
  const scope=await call('observe_ui',{app,mode:'semantic'})
  assert.equal(scope.reason,'ambiguous_window',JSON.stringify(scope.reason??scope.state))
  assert.equal(scope.view?.roots?.length,2)
  assert.ok(scope.view.roots.every(w=>w.available&&[form.title,form.sourceTitle].includes(w.title)))
  const chosen=scope.view.roots.find(w=>w.title===form.sourceTitle)
  const selected=await call('observe_ui',{root:chosen.ref,mode:'semantic'})
  assert.equal(selected.view?.windowId,form.secondary)
  await turn('读取 '+app+' 标题为「'+form.sourceTitle+'」的窗口')
  const read=()=>call('observe_ui',{app,mode:'semantic'})
  const first=await read(),second=await read()
  assert.equal(first.windowChoice,'title',first.reason)
  assert.equal(first.view?.windowId,form.secondary)
  assert.equal(second.view?.windowId,form.secondary)
  assert.equal(second.sameVisiblePage,true)
  assert.notEqual(first.view.stateId,second.view.stateId)
  assert.equal((await read()).halt,'no_progress')
  await turn('把 '+app+' 标题为「'+form.title+'」的窗口中的分类改成蓝组。')
  const target=await read()
  assert.equal(target.view?.windowId,form.windowId,target.reason)
  const field=target.view.controls.find(n=>n.label==='分类'&&n.can?.includes('setText'))
  assert.ok(field)
  const edit=await call('act_ui',{stateId:target.view.stateId,actions:[{action:'setText',ref:field.ref,text:'蓝组'}]})
  assert.ok(edit.valueVerified&&edit.attempts===1&&!edit.unknown,edit.reason)
  const status=await form.read('status','status')
  assert.deepEqual(status.values,['蓝组'])
  assert.equal(form.rows.filter(r=>r.event==='effect').length,1)
  assert.equal(status.count,0)
  console.log(JSON.stringify({build:fingerprint().slice(0,12),windows:2,listed:true,bound:true,repeatStop:true,edits:1}))
}finally{await engine.stop();await form.close()}
