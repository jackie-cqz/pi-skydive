import test from 'node:test'
import assert from 'node:assert/strict'
import {imagePolicy,projectMarker,guide,voiceDraft,checkBackground,inputProbe} from '../core/experience.mjs'
import {root} from './v2/world.mjs'
const shot={root,stateId:'s1',width:800,height:600,scale:2,screen:2,at:1,obscured:false,windowOnly:true,
  bounds:{x:-540,y:5,width:400,height:300},crop:{x:100,y:40,width:600,height:300},
  redacted:true,thumbnail:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII='}
const box={x:120,y:80,width:30,height:20}
test('P10 pointer test vectors require a fresh complete path inside one crop',()=>{
  const probe={mode:'drive',snapshot:shot,current:{...shot,front:true},now:20,boxes:[box]}
  for(const action of ['click','moveMouse'])assert.deepEqual(inputProbe({...probe,action}),{action,x:235,y:130})
  const drag={...probe,action:'drag',boxes:[box,{...box,x:200}]}
  assert.deepEqual(inputProbe(drag).path,[{x:235,y:130},{x:315,y:130}])
  for(const patch of [{mode:'background'},{now:600},{boxes:[box]},{boxes:[box,{...box,x:-1}]},
    {current:{...probe.current,front:false}},{current:{...probe.current,obscured:true}}])
    assert.throws(()=>inputProbe({...drag,...patch}))
})
test('P10 keyboard probe refuses implicit focus, held keys, shortcuts and wrong controls',()=>{
  const node={role:'document',focused:true,canSet:true,visible:true,ref:'@e3'}
  const probe={mode:'drive',snapshot:shot,current:{...shot,front:true,nodes:[node]},node,now:20}
  assert.deepEqual(inputProbe({...probe,action:'keypress',key:'left'}).keys,['left'])
  assert.equal(inputProbe({...probe,action:'typeText',text:'一\n二'}).text,'一\n二')
  for(const patch of [{action:'keypress',key:'cmd+v'},{action:'typeText',text:'\0'},
    {action:'hold'},{action:'selectRange'},{action:'keypress',key:'left',node:{...node}}])
    assert.throws(()=>inputProbe({...probe,...patch}))
})
test('P10 text-only model never receives images even with capture allowed',()=>{
  const options={mode:'visual',consent:{capture:true,send:true,ocr:true},
    capabilities:{windowOnly:true,cropped:true,redacted:true,localOCR:true}}
  assert.equal(imagePolicy().capture,false)
  assert.deepEqual(imagePolicy({...options,model:{input:['text']}}),{capture:true,ocr:true,send:false,retain:false})
  assert.equal(imagePolicy({...options,model:{input:['image']}}).send,true)
  assert.throws(()=>imagePolicy({...options,mode:'screenOnly'}))
  assert.throws(()=>imagePolicy({mode:'visual'}))
})
test('P10 crop to window pixels, local guide omits unavailable controls',()=>{
  assert.deepEqual(projectMarker(shot,shot,box,50),{x:235,y:130})
  const result=guide(shot,shot,[box,null],30)
  assert.deepEqual(result.missing,[2])
  assert.doesNotMatch(result.svg,/private-title/)
  for(const patch of [{scale:1},{stateId:'other'},{bounds:{...shot.bounds,x:60}},
    {screen:1},{obscured:true},{root:{...root,pid:448}}])
    assert.throws(()=>projectMarker(shot,{...shot,...patch},box,30))
  assert.throws(()=>projectMarker(shot,shot,box,800))
  assert.throws(()=>guide({...shot,redacted:false},shot,[box],30))
  assert.throws(()=>projectMarker(shot,shot,{...box,x:590},30))
})
test('P10 strict background rejects changes and implicit fallback',()=>{
  const sample={frontPID:22,focus:'text',selection:[0,0],cursor:3,pointer:[2,2],clipboardDigest:'A',editorDigest:'B'}
  const delivery={delivery:'ax',outcome:'worked'}
  assert.ok(checkBackground(sample,sample,delivery))
  for(const key of Object.keys(sample)) assert.throws(()=>checkBackground(sample,{...sample,[key]:1234},delivery))
  assert.throws(()=>checkBackground(sample,sample,{...delivery,backgroundAttempt:{}}))
})
test('P10 cancelling voice invalidates late transcription and confirmation',()=>{
  const v=voiceDraft()
  const start=()=>v.start({mic:true,transcription:true,root})
  assert.throws(()=>v.start({mic:false,transcription:true,root}))
  let token=start()
  v.release(token);v.cancel()
  assert.throws(()=>v.finish(token,'late'))
  token=start();v.release(token);v.finish(token,'hello')
  assert.throws(()=>v.confirm(token,{...root,pid:11},true))
  token=start();v.release(token);v.finish(token,'hello')
  assert.equal(v.confirm(token,root,true),'hello')
  assert.throws(()=>v.confirm(token,root,true))
})

import { text } from 'node:stream/consumers'
import { PassThrough } from 'node:stream'
import { EventEmitter } from 'node:events'
import { monitorPanel } from '../drivers/stop-panel.mjs'
import { taskFor } from '../core/policy.mjs'
test('V2 stop panel handles duplicate cancellation, EOF and host shutdown without GUI', async()=>{
  for(const state of ['stop','disconnect','abort','normal']) {
    const child=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),exitCode:0})
    const ac=new AbortController()
    let revoked=0
    const opening=monitorPanel(child,()=>revoked++,ac.signal)
    child.stdout.write('READY\n')
    const panel=await opening
    panel.mark({x:-100,y:20,width:10,height:50})
    panel.clear()
    if(state==='stop')child.stdout.write('STOP\nSTOP\n')
    if(state==='abort')ac.abort()
    if(state==='disconnect')child.emit('exit')
    panel.close();panel.close()
    assert.equal(revoked,state==='normal'?0:1)
    assert.match(await text(child.stdin),/MARK -100 20 10 50\nCLEAR\nCLOSE\n/)
  }
})
test('V1 proposed natural calculator prompt stays within arithmetic policy',()=>{
  assert.deepEqual(taskFor('只在计算器中计算 7 + 2，读回结果后停下'),taskFor('7+2'))
  assert.throws(()=>taskFor('只在计算器中计算 7 + 2，读回结果后停下并发送'))
})
import { draftFromJSON } from '../drivers/voice.mjs'
test('P10 speech drafts cannot become terminal commands or multiline submissions',()=>{
  assert.equal(draftFromJSON('{"text":"打开访达"}'),'打开访达')
  for(const text of ['/dive 7+2','！date','  !command','hello\nnew','\x1b[2J']) {
    assert.throws(()=>draftFromJSON(JSON.stringify({text})))
  }
})
