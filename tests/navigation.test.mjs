import test from 'node:test'
import assert from 'node:assert/strict'
import {navigation,navigationEvidence,navigationLedger,transfer,transferValue} from '../core/navigation.mjs'
import {visualPlan} from '../core/visual-plan.mjs'
import {createFlow} from '../core/flow.mjs'
import {digest} from '../core/frame-id.mjs'
import {model} from '../bench/v3/fixture.mjs'

const node=(ref,role,label,props={})=>({ref,role,label,identifier:label,can:[],box:[10,20,40,15],ocr:[],value:'',...props})
const frame=(title='来源',id=1)=>({root:{windowId:id,title,app:'Editor',kind:'window',pid:3,
  bundleId:'test.editor',processStart:'123',documentKey:digest(title)},size:[600,500],nodes:[
    node('@e1','Window',''),node('@e2','TextField','内容',{can:['setText','typeText'],value:id===1?'Hello':''})]})
const ticket=f=>({visual:f.visual,app:'Editor',frame:f,refs:new Set([...f.nodes,...(f.popup?.rows??[])].map(x=>x.ref))})

test('source and destination require separate bindings, safe contents and the same process',()=>{
  const spec=transfer('在 Editor 中，把「来源」窗口的「内容」复制到「目标」窗口的「内容」','Editor')
  const a=frame(),b=frame('目标',2)
  assert.deepEqual(transferValue(a,frame(),b,spec),{action:'setText',text:'Hello',ref:'@e2'})
  for(const change of [f=>f.nodes[1].value='changed',f=>f.root.processStart='22',f=>f.root.windowId=2]){
    const c=frame();change(c)
    assert.throws(()=>transferValue(a,c,b,spec))
  }
})
test('cross-window flow re-reads source on a separate read-only connection and writes exactly once',async()=>{
  const text='在 Editor 中，把「来源」窗口的「内容」复制到「目标」窗口的「内容」'
  for(const swapped of [false,true]){
    const windows=[frame(),frame('目标',2)]
    const access=[],writes=[]
    const api={delay:0,runningApp:async()=>({bundleId:'test.editor',pid:3,processStart:'123'}),
      openDaily:async opts=>{
        access.push(opts.writes)
        let which
        return {close:async()=>{},async invoke(op,args){
          if(op==='find_roots'){
            which=windows.find(f=>f.root.title===args.text)
            return {result:{details:{windows:[{...which.root,windowTitle:which.root.title,windowRef:'@r1',isOnscreen:true}],returned:1,hasMore:false}}}
          }
          if(op==='act_ui'){
            assert.equal(opts.writes,true)
            writes.push(which.root.windowId)
            which.nodes[1].value=args.actions[0].text
          }
          return {frame:structuredClone(which)}
        }}
      }}
    const flow=createFlow(api)
    let i=0
    async function run(raw){
      const id=String(++i)
      const reply=await flow.run({id,userText:text,raw:{appHint:'Editor',version:3,...raw}})
      const msg=flow.context([{toolCallId:id,role:'toolResult',toolName:'dive_task',...reply}])
      const line=msg?.messages[0].content[1]?.text
      return line?JSON.parse(line.slice(line.indexOf('{'))):reply.details
    }
    try{
      assert.equal((await run({op:'observe',windowTitle:'来源'})).transfer,'observe_destination')
      const dest=await run({op:'observe',windowTitle:'目标'})
      assert.equal(dest.navigation[0].op,'transfer')
      if(swapped)windows[0].nodes[1].value='changed'
      const result=await run({op:'act',frame:dest.frame,action:{action:'navigate',choice:'n1'}})
      assert.equal(result.state,swapped?'paused':'verified',JSON.stringify(result))
      assert.deepEqual(writes,swapped?[]:[2])
      assert.deepEqual(access,swapped?[false,false,false]:[false,false,false,true])
    }finally{await flow.stop()}
  }
})

test('list scroll, exact row selection, ambiguity and target evidence',()=>{
  const a=frame(),ledger=navigationLedger(),user='在 Editor 中，在「收藏」列表中点击「手册」'
  a.visual=true
  a.nodes.push(node('@e3','List','收藏',{can:['scroll']}),node('@e4','Row','旧页',{parent:'@e3'}))
  const [scroll]=navigation(ticket(a),user,ledger)
  assert.equal(scroll.op,'scrollPage')
  assert.throws(()=>navigationEvidence(scroll,a,a,ledger))
  const b=structuredClone(a);b.nodes[3].label='手册'
  navigationEvidence(scroll,a,b,ledger)
  const [select]=navigation(ticket(b),user,ledger)
  assert.equal(select.op,'selectRow')
  assert.throws(()=>navigationEvidence(select,b,b,ledger))
  const after=structuredClone(b);after.nodes[3].selected=true
  navigationEvidence(select,b,after,ledger)
  b.nodes.push({...b.nodes[3],ref:'@e5'})
  assert.throws(()=>navigation(ticket(b),user,ledger))
})
test('menu requires initiating control, fresh child scope and a matching result on the parent',()=>{
  const ledger=navigationLedger(),user='在 Editor 中从「主题」菜单选择「深色」'
  const f=frame();f.visual=true
  f.nodes.push(node('@e3','PopUpButton','主题',{can:['press'],value:'浅色'}))
  const [open]=navigation(ticket(f),user,ledger)
  const b={...f,popup:{scope:{id:10},rows:[{ref:'@p1',text:'深色'}]}}
  assert.equal(navigation(ticket(b),user,ledger).length,0)
  navigationEvidence(open,f,b,ledger)
  const [pick]=navigation(ticket(b),user,ledger)
  assert.equal(pick.op,'pickMenu')
  assert.throws(()=>navigationEvidence(pick,b,f,ledger))
  const c=structuredClone(f);c.nodes[2].value='深色'
  navigationEvidence(pick,b,c,ledger)
})
test('visual ranking offers exact OCR matches, no implicit image sharing or unknown choices',async()=>{
  const f=frame();f.visual=true
  f.nodes[0].ocr=[{text:'筛选',box:[20,22,19,17]}]
  const t=ticket(f)
  t.navigation=navigation(t,'在 Editor 中点击「筛选」',navigationLedger())
  assert.equal(t.navigation[0].op,'focus')
  for(const id of ['n1','n9']){
    const {ctx,payloads}=model({chunks:()=>[JSON.stringify({op:'recommend',id})+'\n']})
    const promise=visualPlan({ticket:t,image:{data:'private'},images:false,mode:'image',ctx,trace:{mark(){}},
      signal:new AbortController().signal,active(){},stats:{}})
    if(id==='n1')assert.equal(await promise,id)
    else await assert.rejects(promise,/invalid_navigation/)
    assert.doesNotMatch(JSON.stringify(payloads),/private|Hello/)
  }
})

test('visual ranking follows user order without exposing the query or offsets',async()=>{
  const f=frame()
  f.visual=true
  f.nodes.push(node('@e3','SearchField','搜索',{can:['setText']}),
    node('@e4','DisclosureTriangle','目录',{can:['press'],expanded:false}))
  const t=ticket(f)
  for(const [request,ops] of [
    ['展开「目录」，然后搜索「隐私词」',['reveal','search']],
    ['搜索「隐私词」，然后展开「目录」',['search','reveal']]
  ]){
    t.navigation=navigation(t,'在 Editor 中'+request,navigationLedger())
    assert.deepEqual(t.navigation.map(n=>n.op),ops)
    const {ctx,payloads}=model({chunks:()=>['{"op":"pause"}\n']})
    assert.equal(await visualPlan({ticket:t,mode:'ocr',ctx,trace:{mark(){}},
      signal:new AbortController().signal,active(){},stats:{}}),'pause')
    const view=JSON.parse(payloads[0].messages[0].content)
    assert.deepEqual(view.untrustedUI.map(n=>n.op),ops)
    assert.doesNotMatch(JSON.stringify(view),/隐私词|offset|@e3/)
  }
})

test('a visual sequence changes choices as the editor gains focus and its popup appears',()=>{
  const f=frame(),ledger=navigationLedger()
  const user='在 Editor 中点击「Filter」，输入「52727」，然后在浮窗中点击「PINE」'
  f.visual=true
  f.nodes[0].ocr=[{text:'Filter',box:[55,80,40,24]}]
  const choices=()=>navigation(ticket(f),user,ledger)
  assert.deepEqual(choices().map(n=>n.op),['focus'])
  f.caret={box:[50,360,2,24]}
  assert.deepEqual(choices(),[])
  assert.deepEqual(navigation(ticket(f),'在 Editor 搜索「Green」，输入「Green」',ledger),[])
  f.caret={box:[50,80,2,24]}
  assert.deepEqual(choices().map(n=>n.op),['visualType'])
  f.popup={rows:[{text:'PINEAPPLE',ref:'@p1'},{text:'PINE',ref:'@p2'}]}
  const [selection]=choices()
  assert.equal(selection.action.ref,'@p2')
  for(const [text,ok] of [['Selected PINE',true],['Selected PINEAPPLE',false],['Not selected PINE',false]]){
    const next=structuredClone(f)
    delete next.popup
    next.nodes[0].ocr=[{text,box:[20,180,120,24]}]
    if(ok)navigationEvidence(selection,f,next,ledger)
    else assert.throws(()=>navigationEvidence(selection,f,next,ledger))
  }
})

test('an exposed editor retains a typing choice beside suggestions, never for a later draft',()=>{
  const f=frame()
  f.nodes.length=1
  f.visual=true
  f.caret={box:[120,40,2,20],exposed:true,line:[]}
  f.popup={scope:{main:{box:[100,100,600,500]},layer:{box:[180,165,280,200]}},
    rows:[{text:'Orange',ref:'@p1'}]}
  const choices=text=>navigation(ticket(f),text,navigationLedger())
  const query='在 Editor 输入「Green」'
  assert.deepEqual(choices(query).map(n=>n.op),['visualType'])
  assert.deepEqual(choices('在 Editor 搜索「Green」，输入「其他」'),[])
  f.caret.line=[{text:'Green',box:[64,41,54,18]}]
  assert.deepEqual(choices(query),[])
  f.caret.line=[]
  f.popup.scope.layer.box[1]=145
  assert.deepEqual(choices(query),[])
})

test('live flow rebinds a caret and popup by semantic identity even without OCR target boxes',async()=>{
  const f=frame(),writes=[],reads=[]
  f.visual=true
  f.nodes.length=1
  f.caret={box:[90,80,2,24],phases:['on','off']}
  const api={delay:0,runningApp:async()=>({bundleId:f.root.bundleId,pid:3,processStart:'123'}),
    openDaily:async opts=>({close:async()=>{},async invoke(op,args){
      if(op==='observe_ui')reads.push(!!args.checkClick)
      if(op==='find_roots')return {result:{details:{windows:[{...f.root,windowTitle:f.root.title,
        windowRef:'@r1',isOnscreen:true}],returned:1,hasMore:false}}}
      if(op==='act_ui'){
        assert.ok(opts.writes)
        const a=args.actions[0]
        writes.push(a)
        if(a.action==='visualType'){
          delete f.caret
          f.nodes[0].ocr=[{text:a.text,box:[90,80,80,24]}]
          f.popup={scope:{id:5},size:[230,100],hash:'stable',rows:[
            {text:'PINEAPPLE',ref:'@p1',box:[10,5,100,24]},{text:'PINE',ref:'@p2',box:[10,45,90,24]}]}
        }else{
          delete f.popup
          f.nodes[0].ocr.push({text:'Selected PINE',box:[80,190,144,24]})
        }
      }
      return {frame:structuredClone(f)}
    }})}
  const flow=createFlow(api,{config:{plan:'auto',reuse:'turn'}})
  const userText='在 Editor 中点击「Filter」，输入「52727」，然后在浮窗中点击「PINE」'
  try{
    let raw={version:3,appHint:'Editor',op:'observe',vision:true}
    for(let i=0;i<3;i++){
      const id='v'+i
      const reply=await flow.run({id,userText,raw})
      assert.equal(reply.details.state,i?'verified':'observed',JSON.stringify(reply.details))
      const line=flow.context([{toolCallId:id,role:'toolResult',toolName:'dive_task',...reply}]).messages[0].content[1].text
      raw=JSON.parse(line.slice(line.indexOf('{'))).nextNavigation
    }
    assert.deepEqual(writes,[{action:'visualType',text:'52727'},{action:'click',ref:'@p2'}])
    assert.deepEqual(reads,[false,false,false,true,false])
    assert.equal(raw,undefined)
  }finally{await flow.stop()}
})

test('a deep list caption matches its row, while matching both a row and a nested cell is ambiguous',()=>{
  const f=frame(),ledger=navigationLedger(),text='在 Editor 中，在「收藏」列表中点击「手册」'
  f.visual=true
  f.nodes.push(node('@e3','List','收藏'),node('@e4','Row','',{parent:'@e3'}),
    node('@e5','Group','',{parent:'@e4'}),node('@e6','StaticText','手册',{parent:'@e5'}),
    node('@e7','StaticText','手册',{parent:'@e1'}))
  assert.equal(navigation(ticket(f),text,ledger)[0].op,'selectRow')
  f.nodes.find(n=>n.ref==='@e5').role='Cell'
  assert.throws(()=>navigation(ticket(f),text,ledger),/ambiguous_target/)
})
