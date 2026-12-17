import assert from 'node:assert/strict'
import test from 'node:test'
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
function fixture(){
  const f={writes:[],windows:[window],value:'',hash:'pixels',opens:0,closed:0}
  const read=()=>{
    const frame=surface(data([node(2,'TextField',{title:'内容',value:f.value,canSetValue:!f.typeOnly,focused:true,isTextInput:true}),
      node(3,'Button',{title:'发送',canPress:true}),node(4,'Row',{title:'小号',rect:{x:0,y:2,w:40,h:16}})]),root)
    frame.visual=true
    return {frame,visualHash:f.hash,image:{type:'image',mimeType:'image/jpeg',data:'image-marker'}}
  }
  const flow=createFlow({
    runningApp:async()=>({bundleId:q.bundleId}),
    openDaily:async({drive})=>{
      f.opens++
      return {close:async()=>f.closed++,async invoke(name,args){
        if(name==='find_roots')return {result:{details:roots(f.windows)}}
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
  })
  let i=0
  const signal=new AbortController().signal
  const invoke=async(raw,images=false)=>{
    const id='call-'+(++i)
    const r=await flow.run({id,raw:{version:3,appHint:'Example',...raw},signal,images})
    const m={role:'toolResult',toolName:'dive_task',toolCallId:id,...r}
    const content=flow.context([m])?.messages[0].content
    const line=content?.[1]?.text
    assert.equal(f.opens,f.closed)
    return {...r.details,raw:r,content,data:line?JSON.parse(line.slice(line.indexOf('{'))):null,m}
  }
  return {f,flow,invoke,observe:options=>invoke({op:'observe',...options}),
    act:(v,action,params)=>invoke({op:'act',frame:v.data.frame,action,...params})}
}
const send={action:'press',ref:'@e3'}

test('only active model context sees controls, action arguments are rebuilt, frame is single use',async()=>{
  const {flow,f,observe,act}=fixture()
  const view=await observe()
  assert.equal(view.data.controls[2].label,'发送')
  assert.doesNotMatch(JSON.stringify(view.raw),/发送|小号|image-marker/)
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
  const view=await observe({windowId:22,query:'小号'})
  assert.equal(view.data.controls.length,1)
  assert.equal((await act(view,send)).reason,'unseen_target')
  const fresh=await observe({windowId:22})
  f.windows.shift()
  assert.equal((await act(fresh,send)).reason,'target_changed')
  assert.equal(f.writes.length,0)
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
    for(const op of ['open','task']){
      await flow.run({id:op,raw:{version:3,op,appHint,goal:'打开应用查找并发送'},signal:new AbortController().signal})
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
  const action={action:'typeText',ref:'@e2',text:'xiaohao'}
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
  const input={action:'typeText',ref:'@e2',text:'xiaohao'}
  assert.equal((await act(await observe(),input)).state,'verified')
  assert.equal(f.drive,false)
  assert.equal(f.writes[0].action,'setText')
  assert.equal((await act(await observe(),input)).reason,'already_typed')
  assert.equal(f.value,'xiaohao')
  assert.equal(f.writes.length,1)
})

test('uncertain or duplicated input prevents retries, alternate spelling and cleanup until new turn',async()=>{
  for(const copies of [0,1,2]){
    const {f,flow,observe,act}=fixture()
    f.typeOnly=true
    f.copies=copies
    f.lost=copies===1
    const input={action:'typeText',ref:'@e2',text:'小号'}
    const failed=await act(await observe(),input)
    assert.equal(failed.state,'unverified')
    assert.equal(failed.unknown,1)
    assert.equal(flow.readOnly,true)
    for(const a of [input,{...input,text:'xiaohao'},{action:'keypress',ref:'@e2',keys:['delete']},send]){
      const fresh=await observe()
      assert.equal(fresh.state,'observed')
      assert.equal((await act(fresh,a)).reason,'previous_action_unverified')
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
