import assert from 'node:assert/strict'
import test from 'node:test'
import {editorAllowed,layerScope,popupRows,popupTarget,sameCaret,visualReceipt} from '../core/visual.mjs'
import {localPixels} from '../core/anchors.mjs'
import {page,prepare} from '../core/surface.mjs'
const root={pid:7,bundleId:'test.app',windowId:5,title:'A',kind:'window'}
const main={id:5,layer:0,box:[10,10,640,480]}
const layer={id:9,layer:3,box:[120,140,260,170]}
const focus={box:[110,101,3,18],phases:['on','off']}
const frame=()=>({root,visual:true,caret:focus,size:[640,480],partial:false,nodes:[
  {ref:'@e1',role:'Window',can:[],label:'A',identifier:'',value:'',box:[0,0,640,480],ocr:[]}]})
const type={action:'visualType',text:'52727'}

test('only a stable visual caret can receive single-line input, not a window or arbitrary point',()=>{
  assert.deepEqual(prepare(frame(),type),type)
  for(const changes of [{ref:'@e1'},{x:30},{text:'x\ny'},{text:'\t'},{text:''},{text:'a'.repeat(257)}])
    assert.throws(()=>prepare(frame(),{...type,...changes}))
  for(const changes of [{partial:true},{caret:null},{visual:false},{obstructed:true},{popup:{}}])
    assert.throws(()=>prepare({...frame(),...changes},type))
  const f=frame()
  f.nodes[0].ocr.push({text:'Password'})
  assert.equal(editorAllowed(f),false)
  assert.throws(()=>prepare(f,type))
  f.nodes[0].ocr=[]
  f.nodes[0].can=['typeText']
  assert.throws(()=>prepare(f,type))
  assert.throws(()=>prepare(frame(),{action:'typeText',ref:'@e1',text:'x'}))
})

test('alternate real phases admit only a proven blinking caret, not adjacent content changes',()=>{
  const view=(a,b)=>({frame:frame(),tiles:Array(80).fill('stable').with(11,a),alternate:Array(80).fill('stable').with(11,b)})
  const a=view('on','off'),b=view('off','on')
  const at={x:110,y:109}
  assert.equal(localPixels(a,b,at),true)
  for(const alter of [
    v=>v.frame.caret=null,v=>v.frame.caret={...focus,box:[114,101,3,18]},
    v=>v.frame.caret={...focus,phases:['on','other']},v=>v.alternate[11]='changed',
    v=>v.tiles[11]='replacement',v=>v.tiles[12]='adjacent',v=>v.alternate=undefined
  ]){
    const c=structuredClone(b)
    alter(c)
    assert.equal(localPixels(a,c,at),false)
  }
  assert.equal(sameCaret(a.frame,{...b.frame,root:{...root,pid:8}}),false)
  assert.doesNotMatch(JSON.stringify(page(a.frame)),/phases|alternate/)
})

test('popup is scoped to the front window, exact layer, geometry and unique observed label',()=>{
  const scope=layerScope([layer,main],root)
  assert.deepEqual(scope,{main,layer})
  assert.equal(layerScope([layer],root),undefined)
  assert.equal(layerScope([{...layer,box:[800,120,200,200]},main],root).layer,undefined)
  for(const overlays of [[layer,layer],[{...layer,layer:0}],[{...layer,box:main.box}]]){
    assert.equal(layerScope([...overlays,main],root).blocked,true)
  }
  const size=[520,340],words=[{text:'PINE',box:[20,20,70,22]},{text:'PINEAPPLE',box:[20,68,140,22]}]
  const a={...frame(),caret:undefined,popup:{scope,size,hash:'private',rows:popupRows(words,size)}}
  assert.equal(popupTarget(a,a,'@p1').text,'PINE')
  assert.deepEqual(prepare(a,{action:'click',ref:'@p1'}),{action:'click',ref:'@p1'})
  assert.throws(()=>prepare(a,{action:'click',ref:'@p4'}))
  assert.throws(()=>prepare(a,{action:'click',x:5,y:2}))
  assert.throws(()=>prepare(a,{action:'click',ref:'@p1',clickCount:2}))
  for(const change of [p=>p.scope.layer.id++,p=>p.hash='new',p=>p.rows[1].text='PINE',p=>p.rows[0].box[0]++,p=>p.rows.shift()]){
    const b=structuredClone(a)
    change(b.popup)
    assert.equal(popupTarget(a,b,'@p1'),undefined)
  }
  assert.equal(popupTarget(a,frame(),'@p1'),undefined)
  assert.doesNotMatch(JSON.stringify(page(a)),/private|scope/)
})

test('a newly read exact insertion at the caret is required, never a background or pre-existing match',()=>{
  const a=frame(),b=frame()
  const row={text:'52727',box:[111,103,66,17]}
  b.nodes[0].ocr=[row]
  assert.equal(visualReceipt(a,b,'52727'),true)
  for(const change of [v=>v.text+='52727',v=>v.box[1]+=80,v=>v.box[0]+=80]){
    const c=structuredClone(b)
    change(c.nodes[0].ocr[0])
    assert.equal(visualReceipt(a,c,'52727'),false)
  }
  assert.equal(visualReceipt(b,b,'52727'),false)
})

import {visualDispatch} from '../drivers/visual-session.mjs'
import {digest} from '../core/surface.mjs'
test('last-moment focus loss, changed patch and occlusion block before the first event',async()=>{
  const signal=new AbortController().signal
  const host={pid:7,windowId:5,bundleId:'test.app'}
  let foreground=host,calls=0,visible=false,patch='wrong',overlay=false
  const platform={
    getFrontmost:async()=>foreground,
    observe:async({target})=>{
      const [x,y,w,h]=overlay?layer.box:main.box
      return {window:{windowId:target.windowId,framePoints:{x,y,w,h}},lookId:'test',
        image:{width:w,height:h,jpegBase64:'YQ=='}}
    },
    act:async a=>{calls++;return {performed:{delivery:a.params.delivery}}}
  }
  const session={scope:{main},probe:async([op])=>op==='layers'?overlay?[layer,main]:[main]:
    op==='patch'?{value:patch}:{hit:visible}}
  const f=frame()
  const run=async a=>visualDispatch(platform,session,f,a,signal)
  assert.equal((await run(type)).blocked,'focus_changed')
  patch='on'
  foreground={...host,pid:90}
  assert.equal((await run(type)).blocked,'focus_changed')
  foreground=host
  overlay=true
  assert.equal((await run(type)).blocked,'overlay_changed')
  session.scope={main,layer}
  f.popup={scope:session.scope,rows:[{ref:'@p1',text:'item',box:[5,5,45,12]}],hash:digest('YQ==')}
  const click={action:'click',ref:'@p1'}
  assert.equal((await run(click)).blocked,'popup_obscured')
  assert.equal(calls,0)
  visible=true
  assert.equal((await run(click)).delivery,'hid')
  assert.equal(calls,1)
})
