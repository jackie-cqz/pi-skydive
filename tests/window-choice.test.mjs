import test from 'node:test'
import assert from 'node:assert/strict'
import {windowChoice} from '../core/window-choice.mjs'
import {createComputerUse} from '../core/computer-use.mjs'
import {runningDesktopApp} from '../drivers/applications.mjs'
import {observationHistory} from '../core/observation-history.mjs'

const app='Studio',bundleId='org.demo.studio',pid=80
const rows=()=>['Report.txt — Studio','Report.txt.bak — Studio'].map((title,i)=>({
  app,bundleId,pid,kind:'window',windowId:21+i,title,focused:i===1,available:true
}))
const choose=(s,r=rows(),front=true)=>windowChoice(r,s,()=>front)
test('whole document components and exact titles win independently of list order',()=>{
  assert.equal(choose('在 Studio 的 Report.txt 中查看记录',rows().reverse()).root.windowId,21)
  assert.equal(choose('Read Studio window titled “Report.txt.bak — Studio”').via,'title')
  for(const text of ['Edit OtherReport.txt','Read Report.txt.bak2','查看 Studio','不要在 Report.txt 中操作',
    'Read Report.txt and Report.txt.bak','current window Other.txt','Set title to “Report.txt”'])
    assert.equal(choose(text),undefined,text)
  const x=rows()
  x[0].available=false
  assert.equal(choose('Read Report.txt',x),undefined)
})
test('duplicate titles require explicit current-window intent and signed foreground evidence',async()=>{
  const x=rows()
  x[0].title=x[1].title
  assert.equal(choose('Read Report.txt.bak',x),undefined)
  assert.equal(choose('Read current window',x,false),undefined)
  assert.equal(choose('Read current window',x).root.windowId,22)
  x[0].focused=true
  assert.equal(choose('查看当前窗口',x),undefined)
  const p=await runningDesktopApp(app,AbortSignal.timeout(500),async()=>[
    {name:app,bundle:bundleId,pid,instance:'a'.repeat(64),front:true,hidden:false}])
  assert.equal(p.front,true)
  assert.ok(!JSON.stringify(p).includes('front'))
})

function setup(t,userText){
  const b={front:true,partial:false,windows:rows(),reads:0,lists:0,writes:0,generation:'a'}
  const engine=createComputerUse({config:{reuse:'turn'},api:{
    runningApp:async()=>({bundleId,pid,processStart:b.generation,front:b.front}),
    openDaily:async()=>({close:async()=>{},invoke:async(op,args)=>{
      if(op==='find_roots'){
        b.lists++
        return {result:{details:{returned:b.windows.length,hasMore:b.partial,windows:b.windows.map(w=>({
          ...w,windowTitle:w.title,windowRef:'@r'+w.windowId,isFocused:w.focused,isOnscreen:w.available
        }))}}}
      }
      if(op==='act_ui'){b.writes++;throw Error('unexpected delivery')}
      const w=b.windows.find(w=>'@r'+w.windowId===args.root)
      const frame={id:'f'+(++b.reads),nodes:[
        {role:'Window',ref:'@e1',label:w.title,value:'',identifier:'',can:[],ocr:[]},
        {role:'Button',ref:'@e2',label:'More',value:'',identifier:'',can:['press'],ocr:[],box:[10,10,80,24]}],
        size:[400,200],root:{...w,ref:args.root},hash:'tree',visual:false}
      return {frame}
    }})
  }})
  t.after(()=>engine.stop())
  let i=0
  async function call(params,op='observe_ui'){
    const id=String(++i)
    const result=await engine.run({id,raw:{op,params},userEntry:'u',userText,signal:AbortSignal.timeout(3000)})
    const message={role:'toolResult',toolName:op,toolCallId:id,...result}
    const view=engine.context([{role:'user'},message])?.messages[1].content[1]?.text
    return {...result.details,terminate:result.terminate,message,view:view&&JSON.parse(view.slice(view.indexOf('{')))}
  }
  const read=(args={})=>call({app,mode:'semantic',...args})
  const press=view=>call({stateId:view.stateId,actions:[{action:'press',ref:'@e2'}]},'act_ui')
  return {engine,b,read,press}
}
test('ambiguous discovery provides current refs in one round trip and pins a chosen window',async t=>{
  const {engine,b,read}=setup(t,'查看 Studio')
  await engine.reset()
  const x=await read()
  assert.equal(x.reason,'ambiguous_window')
  assert.equal(b.reads,0)
  assert.equal(b.lists,1)
  assert.equal(x.view.roots.length,2)
  assert.ok(!JSON.stringify(x.message).includes('Report'))
  const root=x.view.roots[0].ref
  assert.equal((await read({root})).view.windowId,21)
  assert.equal((await read()).view.windowId,21)
  assert.equal(b.lists,2)
  await engine.reset()
  assert.equal((await read({root})).reason,'invalid_root')
  b.partial=true
  assert.equal((await read()).view,undefined)
})
test('automatic binding cannot follow a title to another window, process or duplicate before write',async t=>{
  for(const damage of [b=>b.windows[0].windowId+=10,b=>b.generation='new',b=>b.windows[1].title=b.windows[0].title]){
    const {b,engine,read,press}=setup(t,'Press More in Report.txt')
    await engine.reset()
    const x=await read()
    assert.equal(x.windowChoice,'title')
    damage(b)
    assert.equal((await press(x.view)).reason,'target_changed')
    assert.equal(b.writes,0)
  }
})
test('focus chosen from the original request is rechecked before dispatch',async t=>{
  for(const damage of [b=>b.front=false,b=>b.windows.reverse().forEach(w=>w.focused=!w.focused)]){
    const {b,engine,read,press}=setup(t,'Press More in the current window')
    await engine.reset()
    const x=await read()
    assert.equal(x.windowChoice,'focus')
    damage(b)
    assert.equal((await press(x.view)).reason,'focus_changed')
    assert.equal(b.writes,0)
  }
})
test('interleaving page queries cannot hide a repeated page, and all reads are live',async t=>{
  const {b,engine,read}=setup(t,'Read Report.txt')
  await engine.reset()
  const a=await read(),other=await read({query:'More'}),repeat=await read({app:bundleId})
  assert.equal(other.state,"observed",other.reason)
  assert.equal(repeat.sameVisiblePage,true)
  const history=engine.context([{role:'user'},a.message,other.message,repeat.message])
  assert.deepEqual(history.messages.slice(1).map(m=>m.content.length),[1,2,2])
  assert.notEqual(a.view.stateId,repeat.view.stateId)
  const stop=await read()
  assert.equal(stop.halt,'no_progress')
  assert.equal(stop.terminate,true)
  assert.equal(b.reads,4)
  assert.equal(b.lists,1)
  assert.equal((await read()).reason,'already_attempted')
})
test('exploration, delivery and explicit waits have independent evidence',()=>{
  const h=observationHistory(),ticket={token:'state',pageKey:'one'}
  const read=(offset=0,text='a')=>h.record('read_text',{offset},{data:{stateId:'state',text}},ticket)
  assert.ok(!read().repeat)
  assert.ok(!read(5).repeat)
  assert.ok(!read(0,'b').repeat)
  assert.ok(read().repeat)
  h.record('wait_for',{}, {},ticket)
  assert.ok(!read().repeat)
  h.record('act_ui',{}, {},ticket)
  assert.ok(!read().repeat)
})

test('quoted values and unrelated current state cannot select a window',()=>{
  assert.equal(choose('查看当前播放的内容'),undefined)
  assert.equal(choose('在备注中输入标题为「Report.txt — Studio」'),undefined)
})
test('a single remaining window or conflicting explicit ref cannot override the named title',async t=>{
  const {b,engine,read}=setup(t,'查看窗口标题为「Report.txt — Studio」的窗口')
  b.windows.shift()
  await engine.reset()
  const first=await read()
  assert.equal(first.reason,'ambiguous_window')
  assert.equal((await read({root:first.view.roots[0].ref})).reason,'target_changed')
  assert.equal(b.reads,0)
})

test('cosmetic changes to queries and rejected actions do not buy new observations',async t=>{
  const {engine,read}=setup(t,'Read Report.txt')
  await engine.reset()
  await read({query:'More'})
  assert.equal((await read({query:'more'})).repeatObservation,true)
  assert.equal((await read({query:'MORE'})).halt,'no_progress')
  const h=observationHistory(),ticket={pageKey:'page'}
  const observe=()=>h.record('observe_ui',{}, {state:'observed',data:{}},ticket)
  observe()
  h.record('act_ui',{}, {state:'paused'},ticket)
  assert.ok(observe().repeat)
})
