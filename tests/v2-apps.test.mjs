import test from 'node:test'
import assert from 'node:assert/strict'
import {compileTask} from '../core/task-v2.mjs'
import {applicationTarget,presentApp,listApps,openNamedApp} from '../drivers/applications.mjs'
import {preview} from '../scripts/preview-v2.mjs'
test('V2 text-only preview uses the offline command syntax and no runtime',()=>{
  assert.match(preview('请帮我打开我的程序坞里的「微信」。'),/com.tencent.xinWeChat/)
  assert.match(preview('打开我底下栏的计算器'),/com.apple.calculator/)
  assert.match(preview('把学习资料中的项目草稿改成项目文档','Chrome'),/保存一次/)
  assert.match(preview('在离线资料中搜索并选择春季项目','Finder'),/唯一结果/)
  assert.match(preview('找一下'),/提供明确/)
  assert.throws(()=>preview('打开微信','计算器'))
  assert.throws(()=>preview('打开底下栏的某一个应用'))
  assert.throws(()=>preview('打开微信然后发消息'))
})
const make=(appHint,goal,extra={})=>applicationTarget(compileTask({version:2,op:'open',appHint,goal,...extra}))
const target=make('微信','打开我的微信')
test('app routing uses only the structured selector, independent of wording and app profiles',()=>{
  for(const [hint,goal,id] of [
    ['微信','打开我的微信','com.tencent.xinWeChat'],
    ['WeChat','麻烦把 WeChat 调出来吧','com.tencent.xinWeChat'],
    ['Finder','我想看看我的访达','com.apple.finder'],
    ['计算器','能帮忙把它切到前面吗？','com.apple.calculator'],
    ['Example App','Bring my editor to the front please','Example App'],
    ['org.demo.Test','唤起测试应用','org.demo.Test']
  ])assert.equal(make(hint,goal).query,id)
  for(const hint of [undefined,'','/tmp/a','..','Terminal','x; echo','https://example.org','System Settings'])
    assert.throws(()=>make(hint,'打开应用'))
  for(const extra of [{steps:[]},{until:'已完成'},{constraints:['只读']},{op:'task'},{op:'other'},{localCommand:true}])
    assert.throws(()=>make('Finder','打开访达',extra))
})
test('ordinary model goals never turn into steps or launches from prose',()=>{
  for(const goal of ['打开微信','将负责人从小李改为小王','在「分类」填写「青组」，等待「代号」出现后填写「ZZ」']){
    const task=compileTask({version:2,op:'task',goal,appHint:'微信'})
    assert.equal(task.previewOnly,'missing_local_conditions')
    assert.deepEqual(task.rules,[])
  }
})
test('catalog is read-only, optionally filtered and independent of executable handles',async()=>{
  for(const appHint of [undefined,'Demo']){
    const t=make(appHint,'查找应用',{op:'apps'})
    const rows=await listApps(t,{signal:new AbortController().signal,call:async input=>{
      assert.deepEqual(input,{operation:'catalog',query:appHint??''})
      return [['Demo\nApp','org.example.demo']]
    }})
    assert.deepEqual(rows,['Demo App · org.example.demo'])
  }
})
async function run(start={},fault) {
  const ac=new AbortController(),ops=[]
  let item={name:'Example',path:'/Applications/Example.app',bundle:target.query,token:'signed',hidden:false,front:false,...start}
  const report=await presentApp(target,{signal:ac.signal,simulated:true,confirm:async title=>{
    if(title.includes('允许')&&fault==='stale')item={...item,token:'other'}
    if(title.includes('允许')&&fault==='abort')ac.abort()
    return !title.includes('允许')||fault!=='deny'
  },call:async req=>{
    if(fault==='protected')return [{...item,bundle:'com.apple.systempreferences'}]
    if(fault==='wrongBundle')return [{...item,bundle:'com.example.other'}]
    if(req.operation==='find')return fault==='duplicate'?[item,item]:[item]
    ops.push(req.operation)
    if(fault!=='ignored')item={...item,pid:34,hidden:false,front:req.operation==='activate'}
    return {accepted:true}
  }})
  return {report,ops}
}
for(const [name,props,expected] of [
  ['closed',{},['launch','activate']],['hidden',{pid:34,hidden:true},['show','activate']],
  ['running',{pid:34},['activate']],['front',{pid:34,front:true},[]]
])test('V2 application '+name,async()=>{
  const {report,ops}=await run(props)
  assert.equal(report.state,'simulation')
  assert.deepEqual(ops,expected)
  assert.doesNotMatch(JSON.stringify(report),/Example|signed/)
})
for(const fault of ['duplicate','stale','abort','deny','ignored','protected','wrongBundle'])test('V2 application refusal '+fault,async()=>{
  const {report,ops}=await run({},fault)
  assert.deepEqual(ops,fault==='ignored'?['launch']:[])
  assert.equal(report.unknown,fault==='ignored'?1:0)
  assert.notEqual(report.state,'simulation')
})

test('translated names and contextual requests never invoke a confirmation callback',async()=>{
  for(const [hint,goal] of [['NetEaseMusic','打开网易云音乐'],['Calculator','切换到它'],['org.example.demo','把上一个调出来']]){
    const resolved=make(hint,goal)
    let app={name:hint,bundle:resolved.bundleId??'com.netease.163music',path:'/Applications/Demo.app',token:'signed',front:false,hidden:false}
    let count=0
    const actions=[]
    const result=await openNamedApp(resolved,{signal:new AbortController().signal,userText:goal,checkConsole(){},
      confirm:async()=>{count++;return false},
      call:async q=>{
        if(q.operation==='find')return [app]
        actions.push(q.operation)
        app={...app,pid:777,token:'launched',front:q.operation==='activate'}
        return {accepted:true}
      }})
    assert.equal(result.state,'app_active')
    assert.equal(count,0)
    assert.deepEqual(actions,['launch','activate'])
    assert.equal(result.unknown,0)
  }
})
test('unresolved, protected and duplicate applications stop without UI or actions',async()=>{
  const app={name:'WeChat',path:'/Applications/WeChat.app',bundle:target.query,token:'signed',front:false,hidden:false}
  for(const [rows,reason] of [[[],'app_missing'],[[app,app],'ambiguous_app'],[[{...app,bundle:'com.apple.terminal'}],'protected_app']]){
    const result=await openNamedApp(target,{signal:new AbortController().signal,checkConsole(){},
      call:async q=>{assert.equal(q.operation,'find');return rows}})
    assert.equal(result.reason,reason)
    assert.equal(result.attempts,0)
  }
})
test('prompt-free path stops when app identity changes before dispatch',async()=>{
  let reads=0
  const result=await openNamedApp(target,{userText:'打开微信',signal:new AbortController().signal,
    checkConsole(){},call:async q=>{
      assert.equal(q.operation,'find')
      return [{name:'WeChat',bundle:target.query,path:'/Applications/WeChat.app',token:String(++reads),hidden:false,front:false}]
    }})
  assert.equal(result.reason,'app_changed')
  assert.equal(result.attempts,0)
})

test('V3 explicit open reopens a windowless running app once per process, even via aliases',async()=>{
  const app={name:'Example',bundle:'org.test.app',path:'/Applications/Example.app',
    token:'signed',pid:42,hidden:false,front:true,visibleWindow:false}
  const operations=[]
  const reopenTokens=new Set()
  const options={signal:new AbortController().signal,checkConsole(){},reopenTokens,
    call:async q=>{
      if(q.operation==='find')return [{...app}]
      operations.push(q.operation)
      return {accepted:true}
    }}
  for(const query of ['Example','org.test.app']){
    const result=await openNamedApp({query},options)
    assert.equal(result.state,'app_active')
    assert.equal(result.visibleWindow,false)
    assert.equal(result.reopened,query==='Example')
  }
  assert.deepEqual(operations,['reopen'])
  app.visibleWindow=true
  reopenTokens.clear()
  assert.equal((await openNamedApp({query:'Example'},options)).visibleWindow,true)
  assert.equal(operations.length,1)
})

test('no reopen after concurrent replacement, automatic restoration, or on legacy open',async()=>{
  const app={name:'Sample',bundle:'org.test.app',path:'/Applications/Example.app',
    token:'signed',pid:42,hidden:false,front:true,visibleWindow:false}
  for(const mode of ['replacement','restored','legacy']){
    let reads=0
    const result=await openNamedApp({query:'Sample'},{signal:new AbortController().signal,checkConsole(){},
      reopenTokens:mode==='legacy'?undefined:new Set(),
      call:async q=>{
        assert.equal(q.operation,'find')
        return [++reads===1?app:{...app,...(mode==='replacement'?{token:'other',pid:43}:{visibleWindow:true})}]
      }})
    assert.equal(result.attempts,0)
    assert.equal(result.state,mode==='replacement'?'paused':'app_active')
    if(mode==='restored')assert.equal(result.visibleWindow,true)
    if(mode==='legacy')assert.equal(reads,1)
  }
})

test('a delayed background window returns after activation without a second open',async()=>{
  const app={path:'/Applications/Player.app',name:'Player',bundle:'org.test.player',
    token:'session',pid:12,front:false,hidden:false,visibleWindow:false}
  let polls=0
  const operations=[]
  const result=await openNamedApp({query:'Player'},{signal:AbortSignal.timeout(3000),
    checkConsole(){},reopenTokens:new Set(),call:async({operation})=>{
      if(operation==='find')return [{...app,visibleWindow:app.front&&++polls===2}]
      operations.push(operation)
      app.front=true
      return {accepted:true}
    }})
  assert.deepEqual(operations,['activate'])
  assert.equal(result.visibleWindow,true)
  assert.equal(result.reopened,false)
})

test('an explicit background open restores a signed windowless instance atomically',async()=>{
  for(const replace of [false,true]){
    const app={path:'/Applications/Sample.app',name:'Sample',bundle:'org.test.sample',
      token:'original',pid:42,front:false,hidden:false,visibleWindow:false,canRestore:true}
    const ops=[],reopenTokens=new Set()
    const result=await openNamedApp({query:'Sample'},{signal:AbortSignal.timeout(2000),checkConsole(){},reopenTokens,
      call:async({operation,token})=>{
        if(operation==='find')return [{...app}]
        ops.push(operation)
        assert.equal(token,'original')
        app.front=app.visibleWindow=true
        if(replace)app.token='replacement'
        return {accepted:true}
      }})
    assert.deepEqual(ops,['restore'])
    assert.ok(reopenTokens.has('original'))
    assert.equal(result.state,replace?'unverified':'app_active')
    assert.equal(result.unknown,replace?1:0)
  }
})
