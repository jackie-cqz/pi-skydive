import assert from 'node:assert/strict'
import test from 'node:test'
import {createComputerUse} from '../core/computer-use.mjs'
import {createFlow,exactInsertion} from '../core/flow.mjs'
import {prepare,flowRoots,surface,page} from '../core/surface.mjs'
const window={kind:'window',windowId:22,windowRef:'@r1',nativeWindowRef:'w',windowTitle:'New',
  bundleId:'org.example.app',app:'Example',pid:42,isOnscreen:true,isMinimized:false}
const roots=windows=>({windows,returned:windows.length,hasMore:false})
const q={kind:'window',bundleId:window.bundleId}
const root=flowRoots(roots([window]),q)[0]
function node(ref,role,extra={}){
  return {ref:'@e'+ref,role:'AX'+role,subrole:'',title:'',description:'',value:'',identifier:'',children:[],...extra}
}
function data(children){
  return {status:'ok',view:'full',capture:{stateId:'A',width:640,height:480},target:window,
    outline:{root:node(1,'Window',{children})}}
}
function fixture(userText='执行示例操作'){
  const f={writes:[],windows:[window],value:'',hash:'pixels',opens:0,closed:0}
  const read=()=>{
    const tree=data([node(2,'TextField',{title:'内容',value:f.value,canSetValue:!f.typeOnly,focused:true,isTextInput:true}),
      node(3,'Button',{title:'发送',canPress:true}),node(4,'Row',{title:'蓝星',rect:{x:0,y:2,w:40,h:16}})])
    f.mutate?.(tree.outline.root.children,tree)
    const frame=surface(tree,root)
    frame.visual=true
    f.decorate?.(frame)
    return {frame,tiles:f.tiles,visualHash:f.hash,image:{type:'image',mimeType:'image/jpeg',data:f.image??'image-marker'}}
  }
  const api={
    openNamedApp:async()=>{f.activations=(f.activations??0)+1;return {state:'app_active'}},
    runningApp:async()=>({bundleId:q.bundleId,...f.process}),
    openDaily:async({drive})=>{
      f.opens++
      return {close:async()=>f.closed++,async invoke(name,args){
        if(name==='find_roots')return {result:{details:roots(f.windows)}}
        if(name==='observe_ui')f.observations?.push(args)
        if(name==='act_ui'){
          const action=args.actions[0]
          f.writes.push(action)
          f.drive=drive
          if(action.action==='typeText')f.value+=action.text.repeat(f.copies??1)
          if(f.lost)throw Error('payload')
          if(action.action==='setText')f.value=action.text
        }
        return read()
      }}
    }
  }
  const flow=createFlow(api)
  let i=0
  const signal=new AbortController().signal
  const invoke=async(raw,images=false)=>{
    const id='call-'+(++i)
    const r=await flow.run({id,raw:{version:3,appHint:'Example',...raw},signal,images,userText})
    const m={role:'toolResult',toolName:'dive_task',toolCallId:id,...r}
    const content=flow.context([m])?.messages[0].content
    const line=content?.[1]?.text
    assert.equal(f.opens,f.closed)
    return {...r.details,raw:r,content,data:line?JSON.parse(line.slice(line.indexOf('{'))):null,m}
  }
  return {f,api,flow,invoke,observe:options=>invoke({op:'observe',...options}),
    act:(v,action,params)=>invoke({op:'act',frame:v.data.frame,action,...params})}
}
const send={action:'press',ref:'@e3'}

test('a visible send button cannot override a draft restriction',async()=>{
  const {f,act,observe,flow}=fixture('在 Example 中内容填成「草稿」，不要发送')
  try{
    const result=await act(await observe(),send)
    assert.equal(result.reason,'user_restricted')
    assert.equal(result.attempts,0)
    assert.deepEqual(f.writes,[])
  }finally{await flow.stop()}
})

async function openedCatalog(userText){
  const {f,act,observe,flow}=fixture(userText)
  f.observations=[]
  f.mutate=nodes=>nodes.splice(0)
  f.decorate=frame=>{
    const text='Catalog'
    if(f.writes.length===1){
      frame.caret={box:[99,15,2,18],exposed:true,line:[{text,box:[40,15,60,18]}]}
      frame.popup={scope:{main:{box:[0,0,640,480]},layer:{box:[20,48,140,110]}},
        hash:'panel',size:[140,110],rows:[{text,ref:'@p1',box:[4,6,60,18]}]}
    }else{
      frame.caret={box:[208,300,2,18],phases:['on','off'],line:[],uniformBox:[195,300,180,18]}
      frame.nodes[0].ocr=[{text,box:[200,10,60,18]},{text,box:[40,70,60,18]},{text:'Search',box:[40,15,60,18]}]
    }
  }
  const view=()=>observe({vision:true})
  const opened=await act(await view(),{action:'click',x:45,y:20})
  assert.equal(opened.data.queryMatch,'@p1')
  const clicked=await act(opened,{action:'click',ref:'@p1'})
  assert.equal(clicked.data.popupClosed,true)
  assert.deepEqual(clicked.data.popupReadback.alignedAbove,[200,10,60,18])
  assert.doesNotMatch(JSON.stringify(clicked.raw),/Catalog/)
  const again=await view()
  assert.equal(again.data.popupReadback.observations,2)
  return {again,act,f,flow}
}

test('a terminal check can only switch its own single result to an answer',async()=>{
  const {again,flow,f}=await openedCatalog('搜索「Catalog」，检查编辑器是否有内容，禁止修改。')
  // Search focus can skip an unrelated caret. The result click must
  // re-establish the query, and both readbacks need full evidence.
  assert.deepEqual(f.observations.map(o=>!!o.checkClick),[false,true,false,false,false,false])
  const id=again.m.toolCallId,call={id,function:{name:'dive_task'}}
  const tool={role:'tool',tool_call_id:id},request={role:'assistant',tool_calls:[call]}
  const payload={messages:[request,tool],tools:[{type:'function',function:{name:'dive_task'}}]}
  assert.equal(flow.answerRequest(payload).tool_choice,'none')
  assert.equal(payload.tools.length,1)
  assert.equal(payload.tool_choice,undefined)
  for(const messages of [[request,{...tool,tool_call_id:'other'}],[{...request,tool_calls:[call,call]},tool],
    [...payload.messages,{role:'user'}]])assert.equal(flow.answerRequest({...payload,messages}),undefined)
  await flow.reset()
  assert.equal(flow.answerRequest(payload),undefined)
})

test('rechecking an alternate result entry samples the same destination without a second click',async()=>{
  const {again,act,f}=await openedCatalog()
  f.observations=[]
  const recheck=await act(again,{action:'click',x:70,y:79})
  assert.equal(recheck.state,'observed')
  assert.equal(recheck.routeRechecked,true)
  assert.equal(recheck.attempts,0)
  assert.equal(recheck.data.popupReadback.observations,3)
  assert.deepEqual(f.observations.map(a=>!!a.checkClick),[false])
  const blocked=await act(recheck,{action:'click',x:75,y:120})
  assert.equal(blocked.reason,'duplicate_effect')
  assert.equal(blocked.attempts,0)
  assert.equal(f.writes.length,2)
})

test('returning to the original query after a matched result rechecks the active editor',async()=>{
  const {again,act,f}=await openedCatalog()
  assert.equal(again.data.searchFocus.ref,'@t1')
  const result=await act(again,{action:'click',ref:'@t1'})
  assert.equal(result.routeRechecked,true)
  assert.equal(result.attempts,0)
  assert.equal(f.writes.length,2)
})

test('stale destination evidence never authorizes a click or a successful recheck',async()=>{
  const {again,act,f}=await openedCatalog()
  const decorate=f.decorate
  f.decorate=frame=>{decorate(frame);frame.caret.box[0]++}
  const changed=await act(again,{action:'click',x:70,y:79})
  assert.equal(changed.state,'changed')
  assert.equal(changed.routeRechecked,undefined)
  assert.equal(f.writes.length,2)
})

test('a read refresh inherits the bound window, rotates the token and has no write authority',async()=>{
  const {f,observe,act}=fixture()
  f.observations=[]
  const a=await observe({vision:true})
  const b=await observe({frame:a.data.frame})
  assert.equal(b.state,'observed')
  assert.notEqual(a.data.frame,b.data.frame)
  assert.equal(b.data.visual,true)
  assert.deepEqual(f.observations.map(x=>x.mode),['visual','visual'])
  const c=await observe({frame:b.data.frame,vision:false})
  assert.equal(c.data.visual,false)
  assert.equal((await observe({frame:c.data.frame,windowId:99})).reason,'target_changed')
  assert.equal((await act(c,send)).reason,'stale_frame')
  assert.equal((await observe({frame:a.data.frame})).reason,'stale_frame')
  assert.equal(f.writes.length,0)
})

test('visual press resolves once before drive selection, with no alternate delivery',async()=>{
  const {f,act,observe}=fixture()
  f.mutate=nodes=>{nodes[2].text=[{string:'Filter',rect:{x:30,y:30,w:50,h:22}}]}
  const press={action:'press',ref:'@t1'}
  const view=()=>observe({vision:true})
  assert.equal((await act(await view(),{...press,x:3})).reason,'invalid_action')
  assert.equal((await act(await view(),{...press,ref:'@p1'})).reason,'unseen_target')
  assert.equal((await act(await view(),press)).state,'dispatched')
  assert.equal(f.drive,true)
  assert.deepEqual(f.writes,[{action:'click',x:55,y:41,button:'left',clickCount:1}])
})

test('a visual label click is page scoped, rechecks geometry and samples the full readback',async()=>{
  const {f,act,observe}=fixture()
  const word={string:'Catalog',rect:{x:110,y:18,w:77,h:21}}
  f.observations=[]
  f.mutate=nodes=>{nodes[2].text=[word]}
  let v=await observe({vision:true,query:'内容'})
  assert.equal((await act(v,{action:'click',ref:'@t1'})).reason,'unseen_target')
  v=await observe({vision:true})
  const ref=v.data.controls.at(-1).ocr[0].ref
  assert.equal(ref,'@t1')
  word.rect.x++
  assert.equal((await act(v,{action:'click',ref})).reason,'target_changed')
  assert.equal(f.writes.length,0)
  assert.equal(f.observations.at(-1).checkClick,undefined)
  v=await observe({vision:true})
  f.observations.length=0
  const result=await act(v,{action:'click',ref})
  assert.equal(result.state,'dispatched')
  assert.deepEqual(f.writes,[{action:'click',x:149,y:28,button:'left',clickCount:1}])
  assert.deepEqual(f.observations.map(r=>!!r.checkClick),[true,false])
})

test('only active model context sees controls, action arguments are rebuilt, frame is single use',async()=>{
  const {flow,f,observe,act}=fixture()
  const view=await observe()
  assert.equal(view.data.controls[2].label,'发送')
  assert.doesNotMatch(JSON.stringify(view.raw),/发送|蓝星|image-marker/)
  assert.equal(view.content.length,2)
  const next=await act(view,{action:'setText',ref:'@e2',text:'1',stateId:'ignored',shell:'ignored'})
  assert.equal(next.state,'verified')
  assert.equal(next.data.controls[1].value,'1')
  const result=await act(next,send)
  assert.equal(result.state,'dispatched')
  assert.equal(result.verified,0)
  assert.deepEqual(f.writes,[{action:'setText',ref:'@e2',text:'1'},send])
  assert.equal((await act(next,send)).reason,'stale_frame')
  assert.equal(f.writes.length,2)
  assert.equal(flow.context([view.m,{role:'user'}]).messages[0].content.length,1)
  flow.reset()
  assert.equal(flow.context([view.m]),undefined)
})

test('new content invalidates the action and provides fresh evidence',async()=>{
  const {f,observe,act}=fixture()
  const view=await observe()
  f.value='changed'
  const next=await act(view,send)
  assert.equal(next.state,'changed')
  assert.equal(next.data.controls[1].value,'changed')
  assert.equal(f.writes.length,0)
})

test('no guessed window, stale target or unobserved reference',async()=>{
  const {f,observe,act}=fixture()
  f.windows.push({...window,windowRef:'@r2',windowId:23})
  const choices=await observe()
  assert.equal(choices.state,'select_window')
  assert.equal(choices.data.windows.length,2)
  const view=await observe({windowId:22,query:'蓝星'})
  assert.equal(view.data.controls.length,1)
  assert.equal((await act(view,send)).reason,'unseen_target')
  const fresh=await observe({windowId:22})
  f.windows.shift()
  assert.equal((await act(fresh,send)).reason,'target_changed')
  assert.equal(f.writes.length,0)
})

test('repeated screenshot bytes share only the latest image in the current context',async()=>{
  const {f,flow,invoke}=fixture()
  f.observations=[]
  const look=async()=> (await invoke({op:'observe',vision:true},true)).m
  const a=await look(),b=await look()
  const sizes=(...messages)=>flow.context(messages).messages.map(m=>m.content.length)
  assert.deepEqual(sizes(a,b),[2,3])
  assert.deepEqual(sizes(a),[3])
  assert.deepEqual(flow.context([a,{role:'user'},b]).messages[0],a)
  f.hash='different'
  const c=await look()
  f.image='different bytes'
  const d=await look()
  assert.deepEqual(sizes(a,b,c,d),[2,3,3,3])
  assert.equal(f.observations.length,4)
  assert.equal(a.content.length,1)
})

test('visual payload is opt-in, changed pixels stop click even if AX is unchanged',async()=>{
  const {f,invoke,act}=fixture()
  const view=await invoke({op:'observe',vision:true},true)
  assert.equal(view.content[2].data,'image-marker')
  assert.doesNotMatch(JSON.stringify(view.raw),/image-marker/)
  f.hash='pixels changed'
  assert.equal((await act(view,{action:'click',ref:'@e4'})).reason,'pixels_changed')
  assert.equal(f.writes.length,0)
})

test('preview never starts worker and stop blocks the rest of the agent turn',async()=>{
  const {flow,f,observe,act}=fixture()
  assert.equal((await observe({preview:true})).state,'preview')
  assert.equal(f.opens,0)
  const view=await observe()
  flow.stop()
  assert.equal((await act(view,send)).state,'cancelled')
  assert.equal((await observe()).state,'cancelled')
  assert.equal(f.opens,1)
  flow.reset()
  assert.equal((await observe()).state,'observed')
})

test('loss after dispatch reports uncertainty and no replay',async()=>{
  const {f,observe,act}=fixture()
  const view=await observe()
  f.lost=true
  const result=await act(view,send)
  assert.equal(result.state,'unverified')
  assert.equal(result.unknown,1)
  assert.doesNotMatch(JSON.stringify(result),/payload/)
  assert.equal((await act(view,send)).reason,'previous_action_unverified')
  const fresh=await observe()
  assert.equal((await act(fresh,send)).reason,'previous_action_unverified')
  assert.equal(f.writes.length,1)
})

test('filter and page OCR and AX controls, omit hidden descendants, block secure fields',()=>{
  const tree=data([node(2,'Group',{offscreen:true,children:[node(3,'StaticText',{value:'secret'})]}),
    node(4,'Image',{text:[{string:'ORANGE 27'}]}),node(5,'Button',{title:'保存'})])
  const frame=surface(tree,root)
  assert.equal(page(frame,{query:'ORANGE'}).controls[0].ref,'@e4')
  assert.equal(page(frame,{offset:2}).controls[0].label,'保存')
  assert.doesNotMatch(JSON.stringify(page(frame)),/secret/)
  assert.throws(()=>surface(data([node(2,'TextField',{subrole:'AXSecureTextField'})]),root),/protected_control/)
  assert.throws(()=>surface({...tree,target:{...window,pid:90}},root),/target_changed/)
})

test('validate key, pointer, scroll, type and drag geometry including out-of-bounds paths',()=>{
  const frame=surface(data([node(2,'TextField',{isTextInput:true,focused:true,rect:{x:10,y:10,w:20,h:30}})]),root)
  const ref='@e2'
  assert.throws(()=>prepare(frame,{action:'click',ref}),/need_visual_point/)
  frame.visual=true
  assert.deepEqual(prepare(frame,{action:'click',ref}),{action:'click',x:20,y:25,button:'left',clickCount:1})
  for(const a of [{action:'moveMouse',x:2,y:2},{action:'keypress',ref,keys:['return']},
    {action:'typeText',ref,text:'hi'},{action:'scroll',ref,scrollX:0,scrollY:60},
    {action:'drag',path:[{x:50,y:50},{x:80,y:90}]}])assert.deepEqual(prepare(frame,a),a)
  for(const a of [{action:'click',x:640,y:0},{action:'drag',path:[{x:50,y:50},{x:80,y:-9}]},
    {action:'setText',ref,text:'abc'},{action:'execute'},{action:'scroll',ref,scrollY:0},
    {action:'keypress',ref,keys:[]}])assert.throws(()=>prepare(frame,a))
})

test('activation and reading use the same canonical app even with a duplicate helper display name',async()=>{
  const lookups=[]
  const flow=createFlow({
    openNamedApp:async target=>{lookups.push(target.query);return {state:'app_active'}},
    runningApp:async query=>{lookups.push(query);throw Error('no desktop for this test')}
  })
  for(const [appHint,expected] of [['微信','com.tencent.xinWeChat'],['访达','com.apple.finder'],
    ['计算器','com.apple.calculator'],['Daily Editor','Daily Editor']]){
    flow.reset() // each app is an independent request
    for(const op of ['open','task']){
      await flow.run({id:op,userText:'打开应用',raw:{version:3,op,appHint,goal:'打开应用查找并发送'},signal:new AbortController().signal})
      assert.equal(lookups.at(-1),expected)
    }
  }
})

test('read long values in pages and retain ordinary labels mentioning credentials',()=>{
  const s='a'.repeat(2048)+'第三段'
  const frame=surface(data([node(2,'StaticText',{title:'修改密码说明',value:s})]),root)
  const [row]=page(frame,{query:'说明'}).controls
  assert.equal(row.nextText,2048)
  assert.equal(page(frame,{query:row.ref,textOffset:row.nextText}).controls[0].value,'第三段')
})

test('typing needs one focused text editor, never a window, picture, list row or ambiguous focus',()=>{
  const field=node(2,'TextField',{focused:true,isTextInput:true})
  const action={action:'typeText',ref:'@e2',text:'lanxing'}
  for(const nodes of [[{...field,focused:false}],[{...field,pictureOnly:true}],[{...field,isTextInput:false,role:'AXRow'}],
    [field,{...field,ref:'@e3'}],[{...field,truncated:true}]]){
    assert.throws(()=>prepare(surface(data(nodes),root),action))
  }
  const frame=surface(data([field]),root)
  assert.throws(()=>prepare(frame,{...action,ref:'@e1'}),/need_focused_editor/)
  for(const keys of [['return'],['delete'],['cmd','a'],['cmd','v'],['cmd','return']]){
    assert.throws(()=>prepare(frame,{action:'keypress',ref:'@e1',keys}),/need_focused_control/)
  }
  assert.deepEqual(prepare(frame,action),action)
  assert.equal(prepare(frame,{action:'keypress',ref:'@e1',keys:['cmd','f']}).ref,'@e1')
})

test('one verified insertion, no foreground retry or replay after refreshing',async()=>{
  const {f,observe,act}=fixture()
  const input={action:'typeText',ref:'@e2',text:'lanxing'}
  assert.equal((await act(await observe(),input)).state,'verified')
  assert.equal(f.drive,false)
  assert.equal(f.writes[0].action,'setText')
  assert.equal((await act(await observe(),input)).reason,'already_typed')
  assert.equal(f.value,'lanxing')
  assert.equal(f.writes.length,1)
})

test('uncertain or duplicated input prevents retries, alternate spelling and cleanup until new turn',async()=>{
  for(const copies of [0,1,2]){
    const {f,flow,observe,act}=fixture()
    f.typeOnly=true
    f.copies=copies
    f.lost=copies===1
    const input={action:'typeText',ref:'@e2',text:'蓝星'}
    const failed=await act(await observe(),input)
    assert.equal(failed.state,'unverified')
    assert.equal(failed.unknown,1)
    assert.equal(flow.readOnly,true)
    for(const a of [input,{...input,text:'lanxing'},{action:'keypress',ref:'@e2',keys:['delete']},send]){
      const fresh=await observe()
      if(flow.halted){
        assert.equal(fresh.reason,'no_progress')
        assert.equal(fresh.raw.terminate,true)
      }else{
        assert.equal(fresh.state,'observed')
        assert.equal((await act(fresh,a)).reason,'previous_action_unverified')
      }
    }
    assert.equal(f.writes.length,1)
    flow.reset()
    assert.equal(flow.readOnly,false)
  }
})

test('verify exact insertion even inside repeated text, reject replacements and duplicates',()=>{
  for(const [before,after,text] of [['aaaa','aaaaaa','aa'],['abc','ababc','ab'],['a文','a中中国文','中中国']])
    assert.equal(exactInsertion(before,after,text),true)
  for(const [before,after,text] of [['','xxx','x'],['ab','aba','b'],['','', 'x'],['abc','xxabc','xy']])
    assert.equal(exactInsertion(before,after,text),false)
})

test('a changing clock and recycled ref rebind to the unique fresh target, including after typing',async()=>{
  const {f,observe,act}=fixture()
  const view=await observe()
  f.mutate=nodes=>{
    nodes[0].ref=f.writes.length?'@e12':'@e7'
    nodes.unshift(node(2,'StaticText',{value:String(performance.now())}))
  }
  const next=await act(view,{action:'setText',ref:'@e2',text:'sample'})
  assert.equal(next.state,'verified')
  assert.equal(next.rebound,true)
  assert.equal(f.writes[0].ref,'@e7')
  assert.equal(next.data.controls.find(n=>n.ref==='@e12').value,'sample')
})

test('changed target context, ambiguous name, partial view or moved geometry never dispatch',async()=>{
  for(const mutate of [
    nodes=>nodes.push(node(7,'Button',{title:'发送',canPress:true,rect:{x:10,y:10,w:50,h:40}})),
    nodes=>nodes.push(node(7,'Dialog')),
    nodes=>nodes.push(node(7,'Row',{title:'Other',selected:true})),
    nodes=>nodes[0].focused=false,
    nodes=>nodes[1].title='删除',
    nodes=>nodes[1].rect={x:10,y:20,w:40,h:20},
    nodes=>nodes[1].truncated=true,
    nodes=>nodes[1].canPress=false,
    nodes=>nodes.push(node(7,'Group',{title:'Other',children:nodes.splice(1,1)})),
    (_,tree)=>tree.capture.width++
  ]){
    const {f,observe,act}=fixture()
    const view=await observe()
    f.mutate=mutate
    const rejected=await act(view,send)
    assert.equal(rejected.state,'changed')
    assert.ok(rejected.data.frame)
    assert.equal(f.writes.length,0)
  }
})

test('local pixel comparison rejects a changed target or drag path and accepts a distant change',async()=>{
  for(const [index,action,ok] of [[79,'click',true],[0,'click',false],[1,'click',false],[33,'drag',false]]){
    const {f,observe,act}=fixture()
    f.tiles=Array(80).fill('tile')
    const view=await observe({vision:true})
    f.tiles=f.tiles.with(index,'other')
    f.hash='updated'
    const result=await act(view,action==='click'?{action,x:50,y:50}:{action,path:[{x:50,y:50},{x:350,y:350}]})
    assert.equal(result.state,ok?'dispatched':'changed')
    assert.equal(result.attempts,ok?1:0)
    assert.doesNotMatch(JSON.stringify(result),/tile/)
  }
})

test('stale arguments have a separate budget while three real failures still halt until a new turn',async()=>{
  const {flow,f,observe,act}=fixture()
  const old=await observe()
  await observe()
  assert.equal((await act(old,send)).reason,'stale_frame')
  const v=await observe()
  f.value='external'
  assert.equal((await act(v,send)).state,'changed')
  const bad=await act(await observe(),{action:'typeText',ref:'@e1',text:'example'})
  assert.equal(bad.reason,'need_focused_editor')
  assert.equal(bad.halt,undefined)
  const stopped=await act(await observe(),{action:'typeText',ref:'@e1',text:'example'})
  assert.equal(stopped.halt,'no_progress')
  assert.equal(stopped.raw.terminate,true)
  const opens=f.opens
  assert.equal((await observe()).reason,'no_progress')
  assert.equal(f.opens,opens)
  assert.equal(f.writes.length,0)
  flow.reset()
  assert.equal((await observe()).state,'observed')
})

test('repeated reads and rotating no-op requests are bounded, verified work can continue',async()=>{
  const {flow,observe,act}=fixture()
  for(let i=1;i<=5;i++)assert.equal((await observe()).raw.terminate,i===5?true:undefined)
  flow.reset()
  for(let i=1;i<=12;i++)assert.equal((await observe({offset:i})).raw.terminate,i===12?true:undefined)
  flow.reset()
  let v=await observe()
  for(let i=1;i<=13;i++){
    v=await act(v,{action:'setText',ref:'@e2',text:String(i)})
    assert.equal(v.state,'verified')
    assert.equal(v.raw.terminate,undefined)
  }
})

test('distinct pointer actions may alternate with visual reads while repeated no-op actions stop',async()=>{
  const {flow,observe,act}=fixture()
  for(let x=5;x<10;x++){
    const v=await observe({vision:true})
    assert.equal(v.raw.terminate,undefined)
    assert.equal((await act(v,{action:'moveMouse',x,y:10})).state,'dispatched')
  }
  flow.reset()
  for(let i=1;i<=3;i++){
    const v=await observe({vision:true})
    const out=await act(v,{action:'click',x:20,y:30})
    assert.equal(out.raw.terminate,i===3?true:undefined)
  }
})

test('unavailable windows keep their reason and never receive actions',async()=>{
  for(const [delta,reason] of [[{isOnscreen:false},'window_offscreen'],[{isMinimized:true},'window_minimized'],
    [{pairing:{confidence:'low'}},'window_uncertain'],[{sheetCount:1},'sheet_present']]){
    const {invoke,f,observe}=fixture()
    f.windows=[{...window,...delta}]
    const list=await invoke({op:'windows'})
    assert.equal(list.matches,1)
    assert.equal(list.available,0)
    assert.equal(list.data.windows[0].reason,reason)
    const miss=await observe({windowId:22})
    assert.equal(miss.reason,reason)
    assert.equal(miss.attempts,0)
    assert.equal(f.writes.length,0)
  }
})

test('app list success does not obscure the last window failure on call twelve',async()=>{
  const flow=createFlow({
    listApps:async()=>Array(219).fill('synthetic'),
    openNamedApp:async()=>({state:'app_active'}),
    runningApp:async()=>({bundleId:q.bundleId}),
    openDaily:async()=>({close:async()=>{},invoke:async()=>({result:{details:roots([{...window,isOnscreen:false}])}})})
  })
  const plan=['open','windows','observe','apps','open','windows','open','windows','observe','windows','windows','apps']
  let out
  for(const [i,op] of plan.entries()){
    out=await flow.run({id:String(i),userText:'打开应用',signal:new AbortController().signal,
      raw:{op,version:3,appHint:op==='apps'?undefined:'Sample'+(i%3),...(op==='observe'?{windowId:22}:{})}})
    assert.equal(!!out.terminate,i===11)
  }
  assert.equal(out.details.matches,219)
  assert.equal(out.details.lastFailure,'window_offscreen')
  assert.match(out.content[0].text,/窗口不在当前屏幕/)
  assert.doesNotMatch(out.content[0].text,/已找到|已在本机列出/)
})

test('low score requires independent proof on one unfiltered standard main window',async()=>{
  const {singleMain,verifyMain}=await import('../core/surface.mjs')
  const w={...window,role:'AXWindow',subrole:'AXStandardWindow',isMain:true,isModal:false,
    sheetCount:0,pairing:{confidence:'low',score:10},framePoints:{x:0,y:33,w:1470,h:830}}
  const args={...q,pid:w.pid}
  const d={...roots([w]),totalMatches:1}
  assert.equal(singleMain(d,args),w)
  assert.equal(flowRoots(d,args)[0].available,false)
  const main={id:w.windowId,layer:0,box:[0,33,1470,830]}
  const probe=async ([op])=>op==='layers'?[main]:{hit:true}
  const mainVerified=await verifyMain(w,async()=>w,probe)
  assert.equal(flowRoots({...d,mainVerified},args)[0].available,true)
  for(const change of [{hasMore:true},{totalMatches:2},{windows:[w,w]}])
    assert.equal(singleMain({...d,...change},args),undefined)
  for(const change of [{text:'New'},{pid:43},{bundleId:'com.example.other'}])
    assert.equal(singleMain(d,{...args,...change}),undefined)
  for(const change of [{isMain:false},{isModal:true},{isMinimized:true},{isOnscreen:false},
     {sheetCount:1},{pairing:{confidence:'low',score:9}}]){
    assert.equal(flowRoots({...d,mainVerified,windows:[{...w,...change}]},args)[0].available,false)
  }
  for(const rows of [[],[main,main],[{...main,id:23}],[{...main,box:[1,33,1470,830]}]])
    assert.equal(await verifyMain(w,async()=>w,async()=>rows),false)
  assert.equal(await verifyMain(w,async()=>w,async ([op])=>op==='layers'?[main]:{hit:false}),false)
  let first=true
  assert.equal(await verifyMain(w,async()=>{if(first){first=false;return w}return {...w,pid:43}},probe),false)
})

test('static subject and order changes invalidate both preflight and readback',async()=>{
  for(const when of ['before','after']){
    const {f,observe,act}=fixture()
    let person='甲'
    f.mutate=nodes=>nodes.push(node(5,'StaticText',{value:person}),
      node(6,'StaticText',{title:'订单编号',value:f.writes.length?'002':'001'}))
    const start=await observe()
    if(when==='before')person='乙'
    const out=await act(start,{action:'setText',ref:'@e2',text:'one'})
    assert.equal(out.reason,'subject_changed')
    assert.equal(out.state,when==='before'?'changed':'unverified')
    assert.equal(f.writes.length,when==='before'?0:1)
  }
})

test('unknown submission stays fenced across a new request, ref, key, click or press',async()=>{
  const {f,flow,observe,act}=fixture()
  f.lost=true
  assert.equal((await act(await observe(),send)).unknown,1)
  f.lost=false
  f.mutate=nodes=>{nodes[1].ref='@e19'}
  for(const a of [{action:'keypress',keys:['return'],ref:'@e2'},{action:'click',x:40,y:70},{action:'press',ref:'@e19'}]){
    flow.reset()
    const blocked=await act(await observe({vision:true}),a)
    assert.equal(blocked.reason,'duplicate_effect')
    assert.match(blocked.content[0].text,/派发前拦截/)
  }
  assert.equal(f.writes.length,1)
})

test('unquoted compound command never becomes a replacement value',async()=>{
  const {localCommand,compileLocalTask}=await import('../core/local-commands.mjs')
  const parse=value=>compileLocalTask(localCommand('在 Sample 中把标题从草稿改成'+value))
  assert.ok(parse('终稿，然后点预览').previewOnly)
  for(const q of ['「终稿，然后点预览」','“终稿，然后点预览”','"终稿，然后点预览"'])
    assert.equal(parse(q).rules[0].value,'终稿，然后点预览')
})

test('repeat visual reads report unchanged pixels only after an actual fresh observation',async()=>{
  const {f,observe}=fixture()
  const view=()=>observe({vision:true})
  assert.equal((await view()).data.sameWindowPixels,undefined)
  const duplicate=await view()
  assert.equal(duplicate.data.sameWindowPixels,true)
  assert.equal(duplicate.data.repeatRead,2)
  assert.match(duplicate.content[0].text,/窗口画面与上次相同/)
  f.hash='new pixels'
  assert.equal((await view()).data.sameWindowPixels,undefined)
  assert.equal(f.opens,3)
})

test('visual readback counts matching pages, never a different filter, changed AX value or previous turn',async()=>{
  const {f,observe,act,flow}=fixture()
  const view=(query)=>observe({vision:true,query})
  const result=await act(await view(),{action:'click',x:80,y:70})
  assert.equal(result.state,'dispatched')
  assert.equal(result.data.repeatRead,undefined)
  assert.equal((await view()).data.repeatRead,2)
  assert.equal((await view()).data.repeatRead,3)
  f.value='different'
  assert.equal((await view()).data.repeatRead,undefined)
  assert.equal((await view('内容')).data.repeatRead,undefined)
  assert.equal((await view('内容')).data.repeatRead,2)
  await flow.reset()
  assert.equal((await view('内容')).data.repeatRead,undefined)
})

const inspection='打开Example，用搜索框查找文档「Catalog」，从搜索结果中选择该文档，核对编辑器是否有内容。保留当前内容，禁止重复输入，不要提交。'
function lookupFixture(){
  const trial=fixture(inspection)
  const {f}=trial
  f.mutate=nodes=>nodes.splice(0)
  f.decorate=frame=>{
    if(f.writes.length===3){
      frame.nodes[0].ocr=[{text:'Catalog',box:[200,10,60,18]},{text:'Search',box:[40,15,60,18]}]
      frame.caret={box:[208,300,2,18],phases:['on','off'],line:[],uniformBox:[195,300,180,18]}
      return
    }
    const results=f.writes.length===2
    const text=results?'Catalog':'Search'
    const line=[{text,box:[40,15,60,18]}]
    frame.nodes[0].ocr=f.writes.length===1?[{text,box:[36,15,66,18]}]:line
    frame.caret={box:[results?100:40,15,2,18],phases:['on','off'],exposed:true,line}
    if(results)frame.popup={scope:{main:{box:[0,0,640,480]},layer:{box:[20,48,140,110]}},
      hash:'panel',size:[140,110],rows:[{text,ref:'@p1',box:[4,6,60,18]}]}
  }
  return trial
}
test('a preserved destination permits one search and its exact result only',async()=>{
  const {observe,act,f,flow,invoke}=lookupFixture()
  try{
    assert.equal((await invoke({op:'open',appHint:'Other'})).reason,'user_restricted')
    const focus={action:'click',x:45,y:20}
    const focused=await act(await observe({vision:true}),focus)
    const typed=await act(focused,{action:'visualType',text:'Catalog'})
    assert.equal(typed.state,'verified',JSON.stringify(typed.raw.details))
    const selected=await act(typed,{action:'click',ref:'@p1'})
    assert.equal(selected.raw.terminate,true)
    assert.equal(selected.inspection,'no_visible_text_near_caret')
    assert.match(selected.raw.content[0].text,/光标附近未见文字，无法确认/)
    assert.doesNotMatch(JSON.stringify(selected.raw),/Catalog/)
    assert.equal((await act(await observe({vision:true}),focus)).reason,'user_restricted')
    assert.equal(f.writes.length,3)
  }finally{await flow.stop()}
})
test('no typing with an unbound caret, wrong text, or changed focus',async()=>{
  for(const failure of ['unbound','text','caret']){
    const {observe,act,f,flow}=lookupFixture()
    try{
      let v=await observe({vision:true})
      if(failure!=='unbound')v=await act(v,{action:'click',x:45,y:20})
      if(failure==='caret'){
        const decorate=f.decorate
        f.decorate=frame=>{decorate(frame);frame.caret.box=[45,200,2,18]}
        v=await observe({vision:true})
      }
      const result=await act(v,{action:'visualType',text:failure==='text'?'other':'Catalog'})
      assert.equal(result.reason,'user_restricted')
      assert.ok(f.writes.every(a=>a.action==='click'))
    }finally{await flow.stop()}
  }
})

test('one local lookup uses one worker, three effects and no editor input',async()=>{
  const {invoke,f,flow}=lookupFixture()
  f.process={pid:42,processStart:'now'}
  f.observations=[]
  try{
    const result=await invoke({op:'lookup',query:'Catalog'},true)
    assert.equal(result.state,'verified',JSON.stringify(result.raw))
    assert.equal(result.verified,3)
    assert.equal(result.unknown,0)
    assert.equal(result.raw.terminate,true)
    assert.equal(result.inspection,'no_visible_text_near_caret')
    assert.equal(f.activations,1)
    assert.equal(f.opens,1)
    assert.equal(f.observations.length,4)
    assert.equal(f.observations[0].sequence,true)
    assert.deepEqual(f.writes.map(a=>a.action),['click','visualType','click'])
    assert.equal(f.writes[1].text,'Catalog')
    assert.equal(f.writes[2].ref,'@p1')
    assert.doesNotMatch(JSON.stringify(result.raw),/Catalog|image-marker/)
    await invoke({op:'lookup',query:'Catalog'})
    assert.equal(f.activations,1)
  }finally{await flow.stop()}
})

test('lookup narrows only the explicit provider turn and rejects expanded operands before launch',async()=>{
  const tool={type:'function',function:{name:'dive_task',parameters:{type:'object'}}}
  const payload={tools:[tool,{}],messages:[{role:'user',content:inspection}]}
  for(const change of [{appHint:'Elsewhere'},{query:'Other'},{vision:true},{windowId:22},{goal:'rewrite'},{query:undefined}]){
    const {invoke,f,flow}=lookupFixture()
    try{
      const plan=flow.answerRequest(payload)
      assert.deepEqual(plan.tools[0].function.parameters.properties.query.enum,['Catalog'])
      assert.equal(plan.tools[1],payload.tools[1])
      assert.equal(flow.answerRequest({...payload,messages:[{role:'user',content:inspection+' 不要搜索。'}]}),undefined)
      assert.equal((await invoke({op:'lookup',query:'Catalog',...change})).reason,'user_restricted')
      assert.equal(f.opens,0)
      assert.equal(f.activations,undefined)
    }finally{await flow.stop()}
  }
})

test('local lookups stop on drift, ambiguous rows and missing proof without repeating input',async()=>{
  for(const [failure,count] of [['focus',1],['duplicate',2],['title',3],['lost',1],['multi',0]]){
    const {f,flow,invoke}=lookupFixture()
    f.process={pid:42,processStart:'now'}
    if(failure==='multi')f.windows.push({...window,windowId:32,windowRef:'@r2'})
    if(failure==='lost')f.lost=true
    const decorate=f.decorate
    f.decorate=frame=>{
      decorate(frame)
      if(failure==='focus'&&f.writes.length===1)frame.caret.box[1]=350
      if(failure==='duplicate'&&frame.popup)frame.popup.rows.push({...frame.popup.rows[0],ref:'@p2'})
      if(failure==='title'&&f.writes.length===3)frame.nodes[0].ocr=[]
    }
    try{
      const res=await invoke({op:'lookup',query:'Catalog'})
      assert.notEqual(res.state,'verified')
      assert.equal(res.raw.terminate,true)
      assert.equal(f.writes.length,count,failure)
      assert.equal(res.data,null)
      assert.ok(f.writes.filter(a=>a.action==='visualType').length<=1)
      assert.equal(flow.readOnly,true)
    }finally{await flow.stop()}
  }
})

test('visible destination text stays local and is not treated as whole editor contents',async()=>{
  const {invoke,f,flow}=lookupFixture()
  f.process={pid:42,processStart:'now'}
  const decorate=f.decorate
  f.decorate=frame=>{
    decorate(frame)
    if(f.writes.length===3)frame.caret.line=[{text:'private draft',box:[160,300,48,18]}]
  }
  try{
    const result=await invoke({op:'lookup',query:'Catalog'},true)
    assert.equal(result.inspection,'visible_text_near_caret')
    assert.equal(result.data,null)
    assert.equal(result.raw.terminate,true)
    assert.doesNotMatch(JSON.stringify(result.raw),/private draft|Catalog|image-marker/)
  }finally{await flow.stop()}
})

test('only terminal search inspections expose lookup across provider formats',async()=>{
  const {flow}=fixture()
  const branch={properties:{op:{anyOf:[{const:'open'},{const:'lookup'},{const:'observe'}]}}}
  const other={type:'function',function:{name:'other',parameters:branch}}
  try{
    for(const api of ['chat','responses','messages']){
      const schema=api==='messages'?branch:{anyOf:[branch,{properties:{op:{const:'run'}}}]}
      const tool=api==='chat'?{type:'function',function:{name:'dive_task',parameters:schema}}:
        api==='messages'?{name:'dive_task',input_schema:schema}:{type:'function',name:'dive_task',parameters:schema}
      const request=text=>({tools:[other,tool],[api==='responses'?'input':'messages']:[{role:'user',
        content:api==='chat'?text:[{type:api==='responses'?'input_text':'text',text}]}]})
      for(const text of ['打开我的音乐应用并搜索蓝色并播放','Open Example and search for "Catalog"','仅查看内容']){
        const result=flow.answerRequest(request(text))
        assert.equal(result.tools[0],other)
        assert.doesNotMatch(JSON.stringify(result.tools[1]),/lookup/)
        assert.match(JSON.stringify(result.tools[1]),/observe/)
        assert.match(JSON.stringify(tool),/lookup/)
      }
      const allowed=flow.answerRequest(request(inspection)).tools[1]
      const spec=allowed.input_schema??allowed.parameters??allowed.function.parameters
      assert.deepEqual(spec.properties.op.enum,['lookup'])
      assert.deepEqual(spec.properties.query.enum,['Catalog'])
    }
  }finally{await flow.stop()}
})

test('an inappropriate search plan can be corrected before dispatch without overriding restrictions',async()=>{
  const raw={op:'lookup',query:'Blue'}
  const {invoke,f,flow}=fixture('打开Example并搜索Blue并播放')
  try{
    const res=await invoke(raw)
    assert.equal(res.reason,'lookup_not_applicable')
    assert.equal(res.attempts,0)
    assert.equal(f.activations,undefined)
    assert.equal(f.opens,0)
    assert.equal(flow.readOnly,false)
    assert.ok(!res.raw.terminate)
    assert.equal((await invoke({op:'open'})).state,'app_active')
    assert.equal(f.activations,1)
  }finally{await flow.stop()}
  const denied=fixture('不要搜索，保持只读')
  try{
    assert.equal((await denied.invoke(raw)).reason,'user_restricted')
    assert.equal(denied.flow.readOnly,true)
    assert.equal(denied.f.activations,undefined)
    assert.equal(denied.f.opens,0)
  }finally{await denied.flow.stop()}
})

test('window find works from filtered views and repairs legacy press without AXPress',async()=>{
  for(const a of [{action:'keypress',keys:['cmd','f']},{action:'press',ref:'@e1',keys:['Command','F']}]){
    const {flow,observe,act,f}=fixture()
    try{
      const v=await observe(a.ref?{}:{query:'no matches',vision:true})
      if(!a.ref)assert.equal(v.data.controls.length,0)
      const result=await act(v,a)
      assert.equal(result.attempts,1)
      assert.equal(result.unknown,undefined)
      assert.deepEqual(f.writes,[{action:'keypress',ref:'@e1',keys:['cmd','f']}])
      assert.equal((await act(v,a)).reason,'stale_frame')
    }finally{await flow.stop()}
  }
})
test('corrections retain the original frame only before dispatch and still rebind',async()=>{
  const {flow,observe,act,f}=fixture()
  try{
    const v=await observe()
    for(const a of [{action:'press',ref:'@e3',keys:['return']},{action:'keypress',keys:['cmd','s']},
      {action:'press',ref:'@e1'},{action:'press',ref:'@e88'}]){
      const out=await act(v,a)
      assert.equal(out.state,'correctable',out.reason)
      assert.equal(out.raw.terminate,undefined)
      assert.equal(out.data.frame,v.data.frame)
      assert.equal(out.attempts,0)
    }
    assert.equal(f.writes.length,0)
    f.value='changed'
    assert.equal((await act(v,send)).state,'changed')
    assert.equal(f.writes.length,0)
  }finally{await flow.stop()}
})
test('repeated and rotating syntax failures cannot keep a frame alive forever',async()=>{
  for(const repeated of [true,false]){
    const {flow,observe,act,f}=fixture()
    const v=await observe()
    const attempts=repeated?3:6
    for(let i=1;i<=attempts;i++){
      const a=repeated?{action:'press',ref:'@e1'}:
        {action:['press','click','moveMouse','scroll','drag','visualType'][i-1],keys:['return']}
      const out=await act(v,a)
      assert.equal(!!out.raw.terminate,i===attempts)
    }
    assert.equal(f.writes.length,0)
    await flow.stop()
  }
})
test('implicit Find never crosses an overlay or a read-only grant',async()=>{
  for(const mode of ['read','partial','multiple','popup']){
    const {flow,observe,act,f}=fixture(mode==='read'?'只读查看':'执行查找')
    f.decorate=frame=>{
      if(mode==='partial')frame.partial=true
      if(mode==='multiple')frame.nodes.push({...frame.nodes[0],ref:'@e9'})
      if(mode==='popup')frame.obstructed=true
    }
    try{
      const r=await act(await observe(),{action:'keypress',keys:['cmd','f']})
      assert.equal(r.attempts,0)
      assert.equal(f.writes.length,0)
    }finally{await flow.stop()}
  }
})

test('Find is offered once on custom search surfaces and confirmed queries are not retyped',async()=>{
  const {flow,invoke,observe,act,f}=fixture('打开Example并搜索Blue并播放')
  f.process={pid:42,processStart:'now'}
  f.mutate=nodes=>nodes.splice(0)
  f.decorate=frame=>{
    if(f.writes.length===1){
      frame.caret={box:[153,30,2,22],phases:['on','off'],line:[]}
      frame.nodes[0].ocr=[{text:'Blue',box:[110,30,43,20]},
        {text:'Q Blue Sky',box:[99,100,100,20]},{text:'Q Blue Sea',box:[99,140,100,20]}]
    }
  }
  try{
    const view=await observe({vision:true})
    assert.equal(view.data.navigation[0].op,'find')
    const found=await invoke(view.data.nextNavigation)
    assert.equal(found.findDispatched,true)
    assert.equal(found.data.navigation[0].op,'confirmSearch')
    const confirmed=await invoke(found.data.nextNavigation)
    assert.equal(confirmed.searchDispatched,true)
    assert.equal(confirmed.data.nextNavigation,undefined)
    assert.deepEqual(f.writes,[{action:'keypress',ref:'@e1',keys:['cmd','f']},{action:'confirmSearch',text:'Blue'}])
    assert.equal((await act(confirmed,{action:'confirmSearch',text:'Blue'})).attempts,0)
  }finally{await flow.stop()}
})

test('a match in a normal editor never grants Return, even with unrelated suggestions',async()=>{
  const {flow,observe,act,f}=fixture('打开Example并搜索Blue并播放')
  f.process={pid:42,processStart:'now'}
  f.decorate=frame=>{
    frame.caret={box:[153,30,2,22],phases:['on','off'],line:[]}
    frame.nodes[0].ocr=[{text:'Blue',box:[110,30,43,20]},
      {text:'Q Other',box:[99,100,100,20]},{text:'Q Another',box:[99,140,100,20]}]
  }
  try{
    const v=await observe({vision:true})
    assert.equal(v.data.nextNavigation,undefined)
    assert.equal((await act(v,{action:'keypress',keys:['return']})).attempts,0)
  }finally{await flow.stop()}
})

test('playback requires two matched titles and moving progress, with no click retry',async()=>{
  for(const mode of ['moving','stuck','wrong','existing']){
    const {flow,f,observe,act}=fixture('Open Example, search for "Blue" and play it')
    f.mutate=nodes=>nodes.splice(0)
    const sample=end=>({words:[{text:'Blue',box:[35,420,42,20]}],bars:[[400,3,end]]})
    f.decorate=frame=>{
      frame.nodes[0].ocr=[{text:'Blue',box:[25,40,42,20]},{text:'Blue',box:[80,180,42,20]}]
      if(mode==='existing'||f.writes.length){
        frame.footer=[sample(102),sample(mode==='stuck'?102:107)]
        if(mode==='wrong')frame.footer[1].words[0].text='Blue Live'
      }
    }
    try{
      const v=await observe({vision:true})
      const out=mode==='existing'?v:await act(v,{action:'click',x:98,y:190,clickCount:2})
      assert.equal(f.writes.length,mode==='existing'?0:1)
      if(['moving','existing'].includes(mode)){
        assert.equal(out.state,'verified',JSON.stringify(out.raw))
        assert.equal(out.raw.terminate,true)
        assert.equal(out.playback.end,107)
      }else{
        assert.equal(out.state,'unverified')
        assert.equal(out.reason,'playback_unconfirmed')
      }
    }finally{await flow.stop()}
  }
})

test('one full custom-window session finds, types once, confirms and double-clicks once',async()=>{
  const {flow,f,invoke,observe,act}=fixture('打开我的Example并搜索蓝天并播放')
  f.process={pid:42,processStart:'now'}
  f.mutate=nodes=>nodes.splice(0)
  let paints=0
  f.decorate=frame=>{
    const n=f.writes.length
    if(n===1||n===2)frame.caret={box:[n===1?110:153,30,2,22],phases:['on','off'],line:[]}
    if(n>=2)frame.nodes[0].ocr=[{text:'蓝天',box:[110,30,43,20]}]
    if(n===2)frame.nodes[0].ocr.push({text:'Q 蓝天 Live',box:[99,100,100,20]},{text:'Q蓝天伴奏',box:[99,140,100,20]})
    if(n>=3)frame.nodes[0].ocr.push({text:'蓝天',box:[80,185,55,20]})
    if(n===4&&++paints===2)frame.footer=[12,16].map(end=>({words:[{text:'蓝天',box:[33,422,48,18]}],bars:[[405,3,end]]}))
  }
  try{
    await invoke({op:'open'})
    const empty=await observe({vision:true})
    const focused=await invoke(empty.data.nextNavigation)
    const typed=await act(focused,{action:'visualType',text:'蓝天'})
    assert.equal(typed.state,'verified',JSON.stringify(typed.raw.details))
    const results=await invoke(typed.data.nextNavigation)
    assert.equal(results.data.nextNavigation,undefined)
    const play=await act(results,{action:'click',x:100,y:195,clickCount:2})
    assert.equal(play.state,'verified',JSON.stringify(play.raw.details))
    assert.equal(play.raw.terminate,true)
    assert.equal(play.playback.end,16)
    assert.equal(paints,2)
    assert.deepEqual(f.writes.map(a=>a.action),['keypress','visualType','confirmSearch','click'])
  }finally{await flow.stop()}
})

test('provider offers only canonical key syntax while the decoder still handles old calls',async()=>{
  const {flow}=fixture()
  const click={properties:{action:{const:'press'},ref:{type:'string'}}}
  const keypress={properties:{action:{const:'keypress'},keys:{type:'array'}}}
  const bad={properties:{...click.properties,keys:{type:'array'}}}
  const action={anyOf:[click,keypress,bad]}
  const tool={type:'function',function:{name:'dive_task',parameters:{anyOf:[{properties:{action}}]}}}
  try{
    const result=flow.answerRequest({tools:[tool],messages:[{role:'user',content:'Open Example'}]})
    assert.deepEqual(result.tools[0].function.parameters.anyOf[0].properties.action.anyOf,[click,keypress])
    assert.equal(action.anyOf.length,3)
  }finally{await flow.stop()}
})

test('native search inspection executes the bound search only once, without destination input',async t=>{
  const {api,f}=lookupFixture()
  f.process={pid:42,processStart:'now'}
  const computer=createComputerUse({api,config:{plan:'auto',general:'batch'}})
  t.after(()=>computer.stop())
  const params={app:'Example',search:'inspect'}
  const call=(params,userText=inspection)=>computer.run({raw:{op:'open_app',params},id:'native',userEntry:'a',userText,signal:AbortSignal.timeout(5000)})
  for(const wrong of [{...params,app:'Other'},{...params,search:'play'},{...params,query:'other'}]){
    await computer.reset()
    assert.equal((await call(wrong)).details.reason,'user_restricted')
  }
  for(const user of ['打开Example，不要操作',inspection+' 然后发送','只读查看 Example']){
    await computer.reset()
    assert.equal((await call(params,user)).details.reason,'user_restricted')
  }
  assert.equal(f.activations,undefined)
  await computer.reset()
  assert.deepEqual(computer.searchOffer(inspection),params)
  const out=await call(params)
  assert.equal(out.details.inspection,'no_visible_text_near_caret',JSON.stringify(out))
  assert.equal(out.details.verified,3)
  assert.equal(out.terminate,true)
  assert.equal((await call(params)).details.reason,'already_attempted')
  assert.equal(f.activations,1)
  assert.deepEqual(f.writes.map(a=>a.action),['click','visualType','click'])
  assert.equal(f.writes[1].text,'Catalog')
  assert.doesNotMatch(JSON.stringify(out),/Catalog|image-marker/)
})

test('native inspection pins the restored process and stops on replacement before search',async t=>{
  const {api,f}=lookupFixture()
  f.process={pid:42,processStart:'replacement'}
  api.openNamedApp=async()=>({state:'app_active',visibleWindow:true,
    process:{bundleId:q.bundleId,pid:42,processStart:'original'}})
  const computer=createComputerUse({api,config:{plan:'auto',general:'batch'}})
  t.after(()=>computer.stop())
  await computer.reset()
  const out=await computer.run({raw:{op:'open_app',params:{app:'Example',search:'inspect'}},
    id:'restored',userEntry:'a',userText:inspection,signal:AbortSignal.timeout(3000)})
  assert.equal(out.details.reason,'target_changed')
  assert.equal(out.details.attempts,0)
  assert.deepEqual(f.writes,[])
  assert.equal(f.opens,f.closed)
})

test('a late destination needs fresh aligned evidence in the same window, never a second click',async()=>{
  for(const mode of ['blink','heading','blank','moved','partial']){
    const {invoke,f,flow}=lookupFixture()
    f.process={pid:42,processStart:'now'}
    const decorate=f.decorate
    let paints=0
    f.decorate=frame=>{
      decorate(frame)
      if(f.writes.length!==3)return
      // The first frame accompanies delivery and is not an independent read.
      if(++paints===2){
        if(mode==='blink')delete frame.caret
        else if(mode==='blank')delete frame.caret.uniformBox
        else frame.nodes[0].ocr=[]
        if(mode==='partial')frame.partial=true
      }else if(paints===3&&mode==='moved')frame.root.windowId++
    }
    try{
      const r=await invoke({op:'lookup',query:'Catalog'})
      assert.equal(r.state==='verified',!['moved','partial'].includes(mode),JSON.stringify(r.raw))
      assert.equal(paints,mode==='partial'?2:3)
      assert.deepEqual(f.writes.map(a=>a.action),['click','visualType','click'])
    }finally{await flow.stop()}
  }
})

test('full editor comparison needs two matching AX values and never discloses the contents',async()=>{
  for(const mode of ['same','other','change']){
    const {invoke,f,flow}=lookupFixture()
    f.process={pid:42,processStart:'now'}
    const decorate=f.decorate
    let paints=0
    f.decorate=frame=>{
      decorate(frame)
      if(f.writes.length!==3)return
      delete frame.caret
      paints++
      frame.nodes.push({role:'TextArea',focus:true,identifier:'draft',can:['typeText'],box:[180,270,300,120],
        ocr:[],label:'',value:mode==='other'||mode==='change'&&paints===3?'private editor value':'1'})
    }
    try{
      const raw={version:3,op:'lookup',appHint:'Example',query:'Catalog'}
      const result=await flow.run({id:'read',raw,userText:inspection.replace('是否有内容','是否只有数字 1'),signal:AbortSignal.timeout(3000)})
      assert.equal(result.details.inspection,mode==='same'?'editor_matches':mode==='other'?'editor_differs':undefined,JSON.stringify(result))
      assert.equal(paints,3)
      assert.doesNotMatch(JSON.stringify(result),/private editor value/)
      assert.deepEqual(f.writes.map(a=>a.action),['click','visualType','click'])
    }finally{await flow.stop()}
  }
})
