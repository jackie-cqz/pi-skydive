import assert from 'node:assert/strict'
import test from 'node:test'
import {editorAllowed,layerScope,popupRows,popupTarget,sameCaret,visualReceipt} from '../core/visual.mjs'
import {localPixels} from '../core/anchors.mjs'
import {page,prepare,identity} from '../core/surface.mjs'
import {destinationPoint,popupReadback} from '../core/visual.mjs'
import {bind,clickCheck} from '../core/executor.mjs'
const root={pid:7,bundleId:'test.app',windowId:5,title:'A',kind:'window'}
const main={id:5,layer:0,box:[10,10,640,480]}
const layer={id:9,layer:3,box:[120,140,260,170]}
const focus={box:[110,101,3,18],phases:['on','off']}
const frame=()=>({root,visual:true,caret:focus,size:[640,480],partial:false,nodes:[
  {ref:'@e1',role:'Window',can:[],label:'A',identifier:'',value:'',box:[0,0,640,480],ocr:[]}]})
const type={action:'visualType',text:'52727'}

test('one search label can be distinguished from a separate focused editor',()=>{
  const f=frame()
  f.nodes[0].ocr=[{text:'Search',box:[110,15,50,20]}]
  assert.equal(page(f).searchFocus.position,'elsewhere')
  assert.equal(page(f).searchFocus.ref,'@t1')
  f.caret={...focus,box:[108,16,2,18]}
  assert.equal(page(f).searchFocus.position,'near')
  delete f.caret
  assert.equal(page(f).searchFocus.position,'unknown')
  f.nodes[0].ocr.push({text:'查找',box:[30,310,40,16]})
  assert.equal(page(f).searchFocus,undefined)
})

test('only a plain single click on one separate result under the query can reuse a destination',()=>{
  const title=[12,10,52,20],item=[360,120,52,20]
  const proof={sourceBox:[400,38,2,20],matches:[title,item],alignedAbove:title}
  const hit=(params={},changes={})=>destinationPoint({popupReadback:{...proof,...changes}},
    {action:'click',x:390,y:130,...params})
  assert.equal(hit(),true)
  for(const p of [{action:'drag'},{action:'press'},{button:'right'},{clickCount:2},{ref:'@e1'},{x:412},{y:119}])
    assert.equal(hit(p),false)
  for(const change of [{matches:[title,item,item]},{alignedAbove:undefined},{sourceBox:[410,130,2,20]},
    {sourceBox:[200,38,2,20]},{matches:[title]}])
    assert.equal(hit({},change),false)
})

test('popup evidence follows only a matching visible label and a distinct editor row',()=>{
  const before=frame(),after=frame()
  const word={text:'Catalog',box:[50,101,60,18]}
  before.popup={scope:{main,layer},rows:[{...word,ref:'@p1'}]}
  before.caret={...focus,line:[word],exposed:true}
  const previous={frame:before,visual:true,identity:identity(root)}
  after.nodes[0].ocr=[{...word,box:[205,12,60,18]}]
  const check=()=>popupReadback(previous,after,page(after),'@p1')
  assert.equal(check(),undefined)
  after.caret={...focus,box:[200,300,2,18]}
  const proof=check()
  assert.deepEqual(proof,{label:'Catalog',sourceBox:focus.box,matches:[[205,12,60,18]],closed:true,focusMoved:true,observations:1})
  const words=after.nodes[0].ocr
  words.push({...word,box:[155,10,60,18]})
  assert.deepEqual(check().alignedAbove,words[1].box)
  words.push({...word,box:[152,35,60,18]})
  assert.equal(check().alignedAbove,undefined)
  words.splice(1)
  const current={...previous,frame:structuredClone(after),popupReadback:proof}
  const again=()=>popupReadback(current,after,{...page(after),sameWindowPixels:true})
  assert.equal(popupReadback(current,after,page(after)),undefined)
  assert.equal(again().observations,2)
  after.caret.box[0]++
  assert.equal(again(),undefined)
  before.caret.line=[]
  assert.equal(check(),undefined)
  before.caret.line=[word]
  after.nodes[0].ocr[0].text='Catalog II'
  assert.equal(check(),undefined)
})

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
  assert.deepEqual(page(a).popup.items[0],{ref:'@p1',text:'PINE',action:'click'})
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

import {createVisualOCR,detectBlink,visualDispatch,sampleBurst} from '../drivers/visual-session.mjs'
import {digest} from '../core/surface.mjs'
test('visual OCR reuses one identical surface only within a lease and keeps observations independent',async()=>{
  const ocr=createVisualOCR(),controller=new AbortController(),calls=[]
  const probe=async args=>{calls.push(args);return [{text:'Filter',box:[1,2,3,4]}]}
  const read=(data='YQ==',detail=true,scope={main},target=root)=>
    ocr.read(probe,controller.signal,target,scope,{data},digest(data),detail)
  const first=await read()
  first[0].box[0]=90
  assert.equal((await read())[0].box[0],1)
  await read('YQ==',false)
  await read()
  assert.deepEqual(calls,[['ocr','detail'],['ocr']])
  await read('Yg==')
  await read('Yg==',true,{main,layer})
  await read('Yg==',true,{main,layer},{...root,pid:8})
  ocr.clear()
  await read('Yg==',true,{main,layer},{...root,pid:8})
  assert.equal(calls.length,6)
  controller.abort()
  await assert.rejects(read('Yg==',true,{main,layer},{...root,pid:8}),{name:'AbortError'})
})

test('blink detection skips only impossible bursts and retains the full timeline on extension',async()=>{
  const calls=[]
  const probe=(args,data)=>{calls.push([args,JSON.parse(data)]);return {alternate:5}}
  const samples=Array.from('AAAAAA',data=>({data}))
  assert.deepEqual(await detectBlink(samples,probe),{})
  samples[5]={data:'B'}
  assert.deepEqual(await detectBlink(samples,probe),{})
  assert.deepEqual(await detectBlink(Array.from('AAABBB',data=>({data})),probe),{})
  assert.equal(calls.length,0)
  samples.push({data:'B'},{data:'A'})
  assert.equal((await detectBlink(samples,probe,[10,20,2,18])).alternate,5)
  assert.deepEqual(calls,[[['blink','detail','10','20','2','18'],[...'AAAAABBA']]])
  await detectBlink(Array.from('ABBC',data=>({data})),probe)
  assert.deepEqual(calls[1],[['blink','detail'],[...'ABBC']])
})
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
  f.popup={scope:session.scope,size:[520,340],rows:[{ref:'@p1',text:'item',box:[5,5,45,12]}],hash:digest('YQ==')}
  const click={action:'click',ref:'@p1'}
  assert.equal((await run(click)).blocked,'overlay_changed')
  f.popup.size=[260,170]
  assert.equal((await run(click)).blocked,'popup_obscured')
  assert.equal(calls,0)
  visible=true
  assert.equal((await run(click)).delivery,'hid')
  assert.equal(calls,1)
})

import {exposedCaret,mergeWords} from '../core/visual.mjs'
test('a suggestion panel must leave the entire scaled caret exposed and remain identical',()=>{
  const a=frame()
  a.size=[1280,960]
  a.caret={...focus,box:[230,218,4,20],exposed:true}
  a.popup={scope:{main,layer},hash:'panel',rows:[]}
  assert.deepEqual(exposedCaret(a.caret.box,a.size,a.popup.scope),[126,124])
  assert.deepEqual(prepare(a,type),type)
  assert.equal(sameCaret(a,structuredClone(a)),true)
  for(const change of [f=>f.caret.exposed=false,f=>f.popup.scope.blocked=true,
    f=>f.popup.scope.layer.box[1]=128,f=>f.popup.rows.push({text:'password'}),
    f=>f.caret.box[0]=-1]){
    const b=structuredClone(a)
    change(b)
    assert.throws(()=>prepare(b,type))
  }
  for(const change of [f=>delete f.popup,f=>f.popup.hash='other',f=>f.popup.scope.layer.id++]){
    const b=structuredClone(a);change(b)
    assert.equal(sameCaret(a,b),false)
  }
  assert.throws(()=>prepare(a,{action:'click',x:126,y:124}))
})

test('magnified OCR merges overlapping samples but preserves disjoint identical labels',()=>{
  const word={text:'Find',box:[23,40,32,16]}
  assert.deepEqual(mergeWords([word],[{text:'Find',box:[24,40,31,16]}]),[])
  assert.deepEqual(mergeWords([{...word,text:'Find All'}],[word]),[])
  assert.deepEqual(mergeWords([word],[{...word,box:[24,90,32,16]}]).length,1)
  const labels=[-32,31,64,1020,2100,9000].map(y=>({...word,box:[24,y,31,22]}))
  const inner=labels.map(({box:[x,y]})=>({...word,box:[x+1,y+7,30,12]}))
  assert.deepEqual(mergeWords([],labels.concat(inner)),labels)
  assert.deepEqual(mergeWords([{...word,box:[0,-1e8,80,2e8]}],inner),[])
  assert.deepEqual(mergeWords(inner,labels),[])
})

test('local receipts require fresh text, independent changed pixels and plausible same-line movement',()=>{
  const a=frame(),b=frame()
  const glyph={text:'7',box:[112,102,8,16]}
  b.caret={box:[120,101,2,18],line:[glyph],origin:focus.box,oldPhases:['new','changed']}
  assert.equal(visualReceipt(a,b,'7'),true)
  assert.deepEqual(page(b).visualFocus.line,[glyph])
  assert.doesNotMatch(JSON.stringify(page(b)),/oldPhases|origin|changed/)
  for(const change of [f=>f.caret.line=[],f=>f.caret.line[0].text='77',f=>f.caret.line[0].text='1',
    f=>f.caret.box[0]=110,f=>f.caret.box[1]+=20,f=>f.caret.box[0]+=55,f=>f.caret.oldPhases[0]='off',
    f=>f.caret.origin[0]++,f=>f.caret.line.push(glyph),f=>f.caret.line[0].box[1]+=40,
    f=>f.nodes[0].ocr.push({...glyph,text:'77'}),f=>f.partial=true,f=>f.obstructed=true]){
    const c=structuredClone(b);change(c)
    assert.equal(visualReceipt(a,c,'7'),false,String(change))
  }
  assert.equal(visualReceipt({...a,caret:{...focus,line:[glyph]}},b,'7'),false)
})

test('dispatch checks the panel hash and real main window hit before sending once',async()=>{
  const f=frame(),signal=new AbortController().signal
  const scope={main,layer:{...layer,box:[120,180,260,170]}}
  f.caret={...focus,exposed:true}
  f.popup={scope,size:[260,170],hash:digest('YQ=='),rows:[]}
  let hit=false,hash='Yg==',sent=0
  const platform={getFrontmost:async()=>root,observe:async({target})=>{
    const host=target.windowId===main.id
    const [x,y,w,h]=(host?main:scope.layer).box
    return {window:{windowId:target.windowId,framePoints:{x,y,w,h}},lookId:target.windowId,
      image:{width:w,height:h,jpegBase64:host?'YQ==':hash}}
  },act:async request=>{
    assert.equal(request.lookId,main.id)
    assert.equal(request.params.text,type.text)
    sent++
    return {performed:{delivery:'pid'}}
  }}
  const probe=async([op,id])=>{
    if(op==='layers')return [scope.layer,main]
    if(op==='patch')return {value:'on'}
    assert.equal(id,String(root.windowId))
    return {hit}
  }
  const run=()=>visualDispatch(platform,{scope,probe},f,type,signal)
  assert.equal((await run()).blocked,'overlay_changed')
  hash='YQ=='
  assert.equal((await run()).blocked,'focus_obscured')
  assert.equal(sent,0)
  hit=true
  assert.equal((await run()).delivery,'pid')
  assert.equal(sent,1)
})

test('an exact draft at the insertion point is protected even in a fresh session',()=>{
  const existing={text:'7',box:[100,102,9,16]}
  const write={action:'visualType',text:'7'}
  const f=frame()
  f.caret={...focus,line:[existing]}
  assert.throws(()=>prepare(f,write),/already_typed/)
  delete f.caret.line
  f.nodes[0].ocr=[existing]
  assert.throws(()=>prepare(f,write),/already_typed/)
  f.nodes[0].ocr=[{...existing,box:[100,180,9,16]}]
  assert.deepEqual(prepare(f,write),write)
})

test('OCR centres stay inside the original screenshot box even for one-pixel runs',()=>{
  const f=frame()
  f.nodes[0].ocr=[{text:'Tools',box:[60,13,21,12]},{text:'I',box:[230,48,1,1]},{text:'unknown'}]
  assert.deepEqual(page(f).controls[0].ocr.map(t=>t.center),[{x:70,y:19},{x:230,y:48},undefined])
})

test('the fast click check excludes typing, AX refs and nearby cursor tiles',()=>{
  const old={visual:true,frame:frame()}
  const click={action:'click',x:460,y:36}
  assert.ok(clickCheck(old,click))
  assert.ok(clickCheck(old,{action:'click',ref:'@p3'}))
  for(const action of [type,{action:'click',ref:'@e1'},{...click,x:128},{...click,action:'drag'}])
    assert.equal(clickCheck(old,action),false)
})

test('OCR refs reject changed pixels, conflicts, unsupported actions and occlusion',()=>{
  const f=frame(),word={text:'Tools',box:[450,28,60,18]}
  f.nodes[0].ocr.push(word)
  const t=page(f).controls[0].ocr[0]
  const old={visual:true,frame:f,words:new Map([[t.ref,t]]),visualHash:'a'}
  const click={action:'click',ref:t.ref}
  assert.ok(clickCheck(old,click))
  for(const extra of [{action:'press'},{x:100,y:120},{clickCount:2},{button:'right'}])
    assert.throws(()=>bind(old,old,{...click,...extra}),/invalid_action/)
  assert.throws(()=>bind(old,{...old,visualHash:'b'},click),/pixels_changed/)
  for(const change of [b=>b.popup={rows:[]},b=>b.obstructed=true,b=>b.partial=true,
    b=>b.nodes[0].ocr.push({...word,box:[320,185,60,18]})]){
    const b=structuredClone(f)
    change(b)
    assert.equal(page(b).controls[0].ocr[0].ref,undefined)
    assert.throws(()=>bind(old,{...old,frame:b},click),/target_changed/)
  }
})

test('a visual burst absorbs capture latency and never overlaps two looks',async()=>{
  for(const latency of [90,260]){
    const samples=[{data:'A'}],starts=[]
    let now=0,busy=false
    const wait=async ms=>{now+=ms}
    const next=async()=>{
      assert.equal(busy,false)
      starts.push(now)
      busy=true
      await Promise.resolve()
      now+=latency
      busy=false
      return {data:'A'}
    }
    await sampleBurst(samples,next,new AbortController().signal,6,()=>now,wait)
    assert.equal(samples.length,6)
    assert.deepEqual(starts,[0,1,2,3,4].map(n=>n*Math.max(latency,195)))
  }
})

test('early blink hints require a return, with an intact fallback and cancellable sampling',async()=>{
  const signal=new AbortController().signal
  for(const [series,length] of [['ABAAAAAA',4],['AABBAAAA',5],['AABBBBBB',6],['AAAAAAAA',6]]){
    const samples=[{data:series[0]}],next=async()=>({data:series[samples.length]})
    const fill=n=>sampleBurst(samples,next,signal,n,()=>0,async()=>{})
    await fill(6)
    assert.equal(samples.length,length)
    if(length<6)await fill(6)
    assert.equal(samples.length,6)
    await fill(8)
    assert.equal(samples.map(v=>v.data).join(''),series)
  }
  const controller=new AbortController(),samples=[{data:'A'}]
  await assert.rejects(sampleBurst(samples,async()=>{controller.abort();return {data:'B'}},controller.signal),{name:'AbortError'})
  assert.equal(samples.length,1)
})

import {exactEcho} from '../core/visual.mjs'
import {resultRef} from '../core/visual-run.mjs'
test('an echo is anchored to the search line and cannot grant typing or select an unrelated category',()=>{
  const f=frame()
  delete f.caret
  const origin=[40,50,2,18]
  f.nodes[0].ocr=[{text:'PINE',box:[41,50,45,18]}]
  f.popup={scope:{main,layer},rows:[{text:'Contacts',ref:'@p1'},{text:'PINE',ref:'@p2',box:[25,50,45,18]}]}
  const user='Open Example, find contact "PINE", select it from search results, check if editor is empty, do not submit'
  assert.equal(exactEcho(f,[41,80,2,18],'PINE'),undefined)
  f.queryEcho=exactEcho(f,origin,'PINE')
  assert.equal(resultRef(f,'PINE',user),'@p2')
  assert.throws(()=>prepare(f,type),/need_visual_focus/)
  f.popup.rows[0].text='Files'
  assert.equal(resultRef(f,'PINE',user),undefined)
  f.popup.rows[0].text='Contacts'
  f.nodes[0].ocr[0].text='PINEAPPLE'
  assert.equal(resultRef(f,'PINE',user),undefined)
})
test('incremental OCR reuses only unchanged tiles and rejects missing regions',async()=>{
  const cache=createVisualOCR(),signal=new AbortController().signal,calls=[]
  const probe=async args=>{
    calls.push(args)
    return {words:[],regions:[{key:'A',...(!args[1]?{words:[{text:'Filter'}]}:{})},
      {key:'B',words:[{text:'New'}]}]}
  }
  const read=hash=>cache.read(probe,signal,root,{main},{data:'YQ=='},hash,true,[480,96])
  await read('a')
  assert.deepEqual(await read('b'),[{text:'Filter'},{text:'New'}])
  assert.deepEqual(calls,[['regions'],['regions','A','B']])
  cache.clear()
  await read('c')
  assert.deepEqual(calls.at(-1),['regions'])
  await assert.rejects(cache.read(async()=>({words:[],regions:[{key:'X'},{key:'B'}]}),
    signal,root,{main},{data:'YQ=='},'d',true,[480,96]),/visual_ocr_failed/)
})

test('native OCR reuses distinct full-width strips and toolbar detail only inside the current scope',async()=>{
  const cache=createVisualOCR(),signal=new AbortController().signal,calls=[]
  const probe=async args=>{
    calls.push(args)
    const update=args.length>2
    return {words:[],regions:[
      update?{key:'top'}:{key:'top',words:[{text:'Header'}]},
      {key:update?'bottom2':'bottom',words:[{text:update?'After':'Before'}]},
      update?{key:'tools'}:{key:'tools',words:[{text:'Search'}]}]}
  }
  const read=(hash,scope={main})=>cache.read(probe,signal,root,scope,{data:'YQ=='},hash,true,[256,600],true)
  const first=await read('one')
  first[0].text='mutated'
  assert.deepEqual((await read('two')).map(w=>w.text),['Header','After','Search'])
  await read('two')
  assert.deepEqual(calls,[['regions','bands'],['regions','bands','top','bottom','tools']])
  await read('two',{main,layer:{id:55}})
  assert.deepEqual(calls.at(-1),['regions','bands'])
  cache.clear()
  await read('two')
  assert.deepEqual(calls.at(-1),['regions','bands'])
})

test('a legacy regions response falls back to full OCR instead of merging incompatible rows',async()=>{
  const cache=createVisualOCR(),signal=new AbortController().signal,calls=[]
  const probe=async args=>{
    calls.push(args)
    if(args[0]==='regions')return {words:[],regions:[{key:'onlyToolbar',words:[{text:'Partial'}]}]}
    return [{text:'Full'}]
  }
  const result=await cache.read(probe,signal,root,{main},{data:'YQ=='},'h',true,[256,600],true)
  assert.deepEqual(result,[{text:'Full'}])
  assert.deepEqual(calls,[['regions','bands'],['ocr','detail']])
})

test('adaptive motion samples wait for evidence, extend slow ticks and reject conflicting glyphs',async()=>{
  const {sampleTransport}=await import('../drivers/visual-session.mjs')
  const frame={at:0,visual:true,size:[640,480]}
  const glyph=(x,name='pause')=>({bars:[[400,3,x]],[name]:[310,420,16,20]})
  const run=async(first,...sequence)=>{
    let now=100
    const times=[]
    const last=await sampleTransport(frame,first,async()=>{
      times.push(now)
      now+=40
      return sequence.shift()
    },new AbortController().signal,()=>now,async ms=>{now+=ms})
    return {times,last}
  }
  assert.deepEqual((await run(glyph(40),glyph(44))).times,[280])
  assert.deepEqual((await run(glyph(40),glyph(41),glyph(43))).times,[280,710])
  assert.deepEqual((await run(glyph(40,'play'),glyph(40,'play'))).times,[710])
  const changed=await run(glyph(40),glyph(40,'play'),glyph(43))
  assert.deepEqual(changed.times,[280])
  assert.ok(changed.last.play)
  assert.deepEqual((await run(glyph(40),glyph(39))).times,[280])
  const controller=new AbortController()
  let captures=0
  await assert.rejects(sampleTransport(frame,glyph(40),async()=>captures++,controller.signal,
    ()=>100,async()=>controller.abort()),{name:'AbortError'})
  assert.equal(captures,0)
})

test('an existing query needs matching lens, local crop, full OCR and live caret',async()=>{
  const {existingSearch,searchSuggestions}=await import('../core/visual.mjs')
  const word={text:'Meadow',box:[101,32,48,17]}
  const frame={visual:true,size:[820,510],nodes:[{can:[],ocr:[word]}],
    caret:{lensStart:100,line:[{...word}],phases:['a','b'],box:[150,30,1,20]}}
  assert.ok(existingSearch(frame,'Meadow'))
  assert.ok(searchSuggestions(frame,'Meadow'))
  for(const edit of [f=>delete f.caret.lensStart,f=>f.caret.line=[],f=>f.nodes[0].ocr=[],
    f=>f.caret.line[0].text='Meadows',f=>f.caret.box[0]+=15,f=>f.nodes[0].ocr.push({...word,text:'Meadow 2'}),
    f=>f.partial=true,f=>f.caret.phases=['a','a'],f=>f.caret.searchStart=true]){
    const f=structuredClone(frame)
    edit(f)
    assert.equal(existingSearch(f,'Meadow'),false)
    assert.equal(searchSuggestions(f,'Meadow'),false)
  }
})
