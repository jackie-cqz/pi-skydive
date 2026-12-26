import test from 'node:test'
import assert from 'node:assert/strict'
import {confirmedTransition,uiTransition} from '../core/ui-transition.mjs'
import {pointTarget,nativeEffects} from '../core/native-view.mjs'
import {createEffects} from '../core/effects.mjs'
import {extendProgress,slowProgress} from '../core/playback.mjs'
import {editorValue} from '../core/visual-run.mjs'
import {enrichControls} from '../drivers/control-state.mjs'

const root={kind:'window',windowId:12,pid:17,processStart:'A',bundleId:'example',title:'document'}
const node=(i,role,label,box,more={})=>({ref:'@e'+i,role,label,value:'',identifier:'',can:[],ocr:[],box,...more})
const action={action:'press',ref:'@e2'}
function frame(id,done=false){
  return {root:{...root},id,size:[500,400],nodes:[
    node(1,'Window','document',[0,0,500,400]),
    node(2,'Button','Reveal',[15,10,60,20],{can:['press'],parent:'@e1'}),
    node(3,'StaticText',done?'Result 89':'Waiting',[15,49,60,20],{parent:'@e1'}),
    node(4,'StaticText','Order 44',[0,130,200,20])]}
}
test('new UI result needs two independent observations of the same named target',()=>{
  const before=frame(1),first=frame(2,true)
  assert.equal(confirmedTransition(before,first,frame(3,true),action),'output_changed')
  assert.equal(confirmedTransition(before,first,first,action),undefined)
  for(const change of [f=>f.partial=true,f=>f.root.pid++,f=>f.popup={},f=>f.nodes[1].box[0]++,
    f=>f.nodes[2].label='Other',f=>f.nodes[3].label='Order 99',f=>f.nodes.push({...f.nodes[1],ref:'@e9'})]){
    const f=frame(3,true);change(f)
    assert.equal(confirmedTransition(before,first,f,action),undefined)
  }
  for(const f of [before,first])f.nodes[1].label='Submit'
  assert.equal(uiTransition(before,first,action),undefined)
})
test('UI evidence does not allow the same button to be repeated',()=>{
  const effects=nativeEffects(createEffects(),()=>{}),b=frame(1),a=frame(2,true),z=frame(3,true)
  const pending=effects.reserve(b,action)
  assert.ok(pending.settle(z,undefined,pending.corroborate(a,z)))
  assert.throws(()=>effects.reserve(b,action),/duplicate_effect/)
})
test('group switch permits a replaced panel but rejects unrelated identity changes',()=>{
  const before=frame(1),after=frame(2,true)
  for(const f of [before,after]){
    f.nodes[0].role='TabGroup'
    Object.assign(f.nodes[1],{role:'Tab',selected:f===after})
    f.nodes[2].label=f===before?'Panel A':'Panel B'
    f.nodes.push(node(5,'Tab','Other',[100,10,60,20],{parent:'@e1',selected:f===before}))
  }
  assert.equal(uiTransition(before,after,action),'selection_changed')
  after.nodes[3].label='Order 777'
  assert.equal(uiTransition(before,after,action),undefined)
})
test('non-pressable click promotes only a compatible, unique AX item to live pixels',()=>{
  const f=frame(1),ticket={frame:f,refs:new Set(['@e3'])}
  const a={action:'click',ref:'@e3'}
  const v={...frame(2),visual:true,size:[1000,800],pointSize:[500,400]}
  for(const n of v.nodes)n.box=n.box.map(x=>x*2)
  assert.equal(pointTarget(ticket,{frame:v},a).x,90)
  v.nodes[2].box[0]+=4
  assert.throws(()=>pointTarget(ticket,{frame:v},a),/target_changed|tree_changed/)
})
test('extra playback sample requires monotonic progress and stable text and glyph',()=>{
  const s=x=>({pause:[110,180,14,21],bars:[[150,3,x]],words:[{text:'track',box:[10,180,20,14]}]})
  assert.ok(slowProgress(s(12),s(13),400))
  assert.deepEqual(extendProgress(s(12),s(13),s(16),400),s(16))
  assert.equal(extendProgress(s(12),s(13),s(11),400),undefined)
  assert.equal(extendProgress(s(12),s(13),{...s(15),play:true},400),undefined)
  assert.deepEqual(extendProgress(s(12),{...s(13),words:[]},s(14),400).words,[])
})
test('AX value requires unique heading and focus, never a caret strip alone',()=>{
  const f=frame(1),user='打开示例，搜索“名字”，核对输入框是否只有数字 7，保留草稿'
  f.nodes[0].ocr=[{text:'名字',box:[120,80,38,18]}]
  f.nodes.push(node(5,'TextArea','Draft',[100,180,300,200],{focus:true,value:'7',can:['setText']}))
  assert.equal(editorValue(f,'名字',user)?.matches,true)
  f.caret={box:[40,160,1,16]}
  assert.equal(editorValue(f,'名字',user),undefined)
  f.nodes.pop()
  assert.equal(editorValue(f,'名字',user),undefined)
})
test('numeric web state needs a complete single area and an enabled unique AX selector',async()=>{
  const f=frame(1),signal=new AbortController().signal
  f.nodes.push(node(5,'WebArea','Page',[0,0,500,400]))
  f.nodes[1].role='CheckBox'
  await enrichControls(f,signal,async()=>[{enabled:true,value:'1'}],true)
  assert.equal(f.nodes[1].value,'1')
  f.nodes.push({...f.nodes[4],ref:'@e6'})
  await enrichControls(f,signal,async()=>assert.fail(),true)
})

import {assessmentRoute} from '../bench/v3/assessment-scope.mjs'
test('benchmark alternatives retain the fixture, target, action and identity restrictions',()=>{
  const spec={kind:'page',fixture:'sample.pdf',bundle:'org.reader',names:['Reader'],answers:[]}
  const view={stateId:'s',scoped:true,visual:true,size:[800,640],controls:[]}
  const a={action:'scroll',scrollY:400,x:140,y:210}
  const check=(input={},change={})=>assessmentRoute({spec,name:'act_ui',view,acted:0,x:{stateId:'s',actions:[a],...input},...change})
  assert.equal(check(),'document_scroll')
  assert.equal(check({pid:12,app:'Reader'},{name:'find_roots'}),'named_pid')
  assert.equal(check({pid:12,app:'Other'},{name:'find_roots'}),undefined)
  assert.equal(check({stateId:'t'}),undefined)
  assert.equal(check({actions:[{...a,y:1}]}),undefined)
  for(const change of [{ambiguous:true},{view:{...view,partial:true}},{spec:{...spec,fixture:null}},{spec:{...spec,kind:'control'}}])
    assert.equal(check({},change),undefined)
})
