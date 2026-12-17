import { workflows } from './workflows.mjs'
import { readFileSync } from "node:fs"
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { desktopSetup } from '../../drivers/runtime.mjs'
import { compileDesktop, profiles } from '../../core/desktop.mjs'

import { examples } from './examples.mjs'
const node = (id,role,label,value='',options={}) => ({id,role,label,value,enabled:true,writable:true,...options})
const rows = []
function trial(name,app,fixture,status='verified',writes=fixture.attempts) {
  const {nodes,steps,receipt,expected,fault,blocked=false,complete=true,wire} = fixture
  const input = wire ?? desktopSetup(compileDesktop({app,steps}))
  const data = Buffer.concat([input,Buffer.from(JSON.stringify({frame:{nodes,blocked,complete},fault,receipt,tree:fixture.tree}))])
  const r = spawnSync('native/.build/desktop-test',[],{input:data,encoding:'utf8',timeout:4000})
  assert.equal(r.status,0,r.stderr)
  const out = JSON.parse(r.stdout)
  assert.equal(out.status,status,name)
  assert.deepEqual(out.attempts,writes,name)
  if (status==='verified') {
    assert.deepEqual(out.values,expected,name)
    assert.equal(out.verified,steps.length,name)
  } else assert.equal(out.verified,0,name)
  rows.push({name,app,outcome:out.status,verified:out.verified,writes:out.attempts.length})
}
for (const p of profiles) trial(p.id,p.id,examples[p.family])
for (const task of workflows) {
  trial(task.name,task.app,task)
  const steps = structuredClone(task.steps)
  steps[0].value = 'unexpected'
  trial(task.name+'-wrong-context',task.app,{...task,steps},'changed',[])
}
const b = examples.browser
trial('duplicate-sequence','chrome',{...b,fault:'duplicate'})
trial('truncated-tree','chrome',{...b,complete:false},'ambiguous',[])
trial('modal','chrome',{...b,blocked:true},'changed',[])
trial('missing-last-target','chrome',{...b,nodes:b.nodes.slice(0,2)},'lostBinding',[])
trial('duplicate-label','chrome',{...b,nodes:[...b.nodes,node(22,'field','关键词')]},'ambiguous',[])
trial('existing-receipt','chrome',{...b,nodes:[...b.nodes,node(22,'text',b.receipt)]},'changed',[])
trial('read-only','chrome',{...b,nodes:b.nodes.map(n=>({...n,writable:false}))},'changed',[])
trial('locked','chrome',{...b,nodes:b.nodes.map(n=>({...n,enabled:false}))},'changed',[])
trial('stale-value','chrome',{...b,fault:'priorEdit'},'changed',[])
trial('lost-window','chrome',{...b,fault:'lost'},'lostBinding',[])
trial('identity-changed','chrome',{...b,fault:'replace'},'lostBinding',[3])
trial('external-edit','chrome',{...b,fault:'tamper'},'changed',[3])
trial('no-receipt','chrome',{...b,fault:'ignore'},'timeout',[3])
trial('wrong-value','chrome',{...b,fault:'wrongValue'},'changed',[3])
trial('stop','chrome',{...b,fault:'cancel'},'stopped',[3])
trial('disconnect','chrome',{...b,fault:'disconnect'},'disconnected',[3])
trial('wrong-cell-value','excel',{...examples.sheet,nodes:[node(2,'cell','B3','5')]},'changed',[])
trial('duplicate-old-text','notes',{...examples.document,nodes:[node(1,'document','正文','小李与小李')]},'ambiguous',[])
trial('secure-label','notes',{...examples.document,nodes:[node(1,'document','密码','小李')]},'changed',[])
trial('existing-text','safari',{...b,nodes:[node(3,'field','关键词','原数据'),...b.nodes.slice(1)]},'changed',[])
trial('expect','generic',{nodes:[node(1,'text','已就绪')],steps:[{op:'expect',label:'已就绪'}],expected:[''],attempts:[]})
trial('watch','generic',{nodes:[],steps:[{op:'watch',label:'完成'}],fault:'delayed',receipt:'完成',expected:[''],attempts:[]})
trial('inspect','generic',{nodes:[],steps:[{op:'inspect'}],expected:[],attempts:[]})
trial('oversized-frame','generic',{wire:Buffer.from([0,0,64,1])},'invalidPlan',[])
for (const [name,step] of Object.entries({
  shell:{op:'shell',value:'pwd'},secure:{op:'fill',label:'Password',value:'fake'},
  submit:{op:'press',label:'发送',receipt:'完成'},formula:{op:'cell',label:'A1',old:'',value:'=B1'}
})) {
  const bytes = Buffer.from(JSON.stringify({app:'generic',steps:[step]}))
  const size = Buffer.alloc(4)
  size.writeUInt32BE(bytes.length)
  trial('native-reject-'+name,'generic',{wire:Buffer.concat([size,bytes])},'invalidPlan',[])
}
const trees = JSON.parse(readFileSync('fixtures/p5/trees.json','utf8'))
for (const {id,family} of profiles) {
  const key = ({files:'finder',office:'document'})[family]??family
  const example = examples[family==='office'?'document':family]
  const expected = ({finder:['on',''],browser:['书籍','','on','','']})[key] ?? example.expected
  const attempts = ({sheet:[2],browser:[1,3,4]})[key]??[1]
  trial('tree-'+id,id,{...example,tree:trees[key],expected,attempts})
}
trial('navigation','safari',{...b,tree:trees.browser,fault:'navigate'},'lostBinding',[])
for (const fault of ['lateEdit','lateSecret','lateNavigation']) {
  trial(fault,'chrome',{...b,tree:trees.browser,fault},fault==='lateNavigation'?'lostBinding':'changed',[])
}
const alter = (key,index,patch)=>{
  const tree = structuredClone(trees[key])
  Object.assign(tree[index],patch)
  return tree
}
for(const [name,i,patch,reason] of [
  ['password',3,{AXSubrole:'AXSecureTextField'},'changed'],
  ['protected',3,{AXProtectedContent:true},'changed'],
  ['cycle',4,{AXChildren:[0]},'ambiguous'],
  ['huge',4,{AXChildren:Array(1201).fill(6)},'ambiguous'],
  ['sheet',2,{AXRole:'AXSheet'},'changed'],
  ['multiple-pages',2,{AXRole:'AXWebArea'},'ambiguous'],
  ['hidden',3,{AXHidden:true},'lostBinding'],
  ['disabled',3,{AXEnabled:false},'changed'],
  ['no-press',6,{press:false},'changed'],
  ['placeholder-only',3,{AXTitleUIElement:null,AXPlaceholderValue:'关键词'},'lostBinding']
]) trial('tree-'+name,'chrome',{...b,tree:alter('browser',i,patch)},reason,[])
trial('mislabelled-cell','numbers',{...examples.sheet,tree:alter('sheet',3,{AXTitle:'B4'})},'ambiguous',[])
const guarded = { ...examples.sheet,tree:alter('sheet',2,{set:null}),
  steps:[{op:'verify',label:'B2',value:'5'},...examples.sheet.steps],attempts:[2] }
trial('check-source-before-cell','excel',guarded)
trial('wrong-source-before-cell','excel',{...guarded,tree:alter('sheet',2,{AXValue:'9'})},'changed',[])
trial('column-aa','excel',{...examples.sheet,tree:alter('sheet',3,{AXColumnIndexRange:26}),
  steps:[{op:'cell',label:'AA3',old:'4',value:'8'}],attempts:[2]})
trial('editable-is-not-receipt','notes',{...examples.document,tree:trees.document,
  steps:[{op:'expect',label:'不可以作为外部回执'}]},'changed',[])
console.log(JSON.stringify({source:'synthetic-controls-swift-engine',profiles:profiles.length,passed:rows.length,rows},null,2))
