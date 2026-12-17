import test from 'node:test'
import assert from 'node:assert/strict'
import {canUseDaily,dailyWindowAllowed,selectDailyWindow} from '../core/daily.mjs'
import {localCommand,compileLocalTask} from '../core/local-commands.mjs'
import {applicationTarget} from '../drivers/applications.mjs'
import {compileTask} from '../core/task-v2.mjs'
import {createSession,testedPi} from '../core/session.mjs'

test('explicit offline commands keep their syntax',()=>{
  for(const goal of ['打开微信','帮我打开底下栏的微信','打开我的程序坞里的「微信」']){
    const task=localCommand(goal)
    assert.equal(applicationTarget(compileTask(task)).query,'com.tencent.xinWeChat')
    assert.equal(compileTask(task).query.bundleId,'com.tencent.xinWeChat')
  }
  for(const text of ['帮我写一个页面','/dive form','7+2']){
    assert.equal(localCommand(text),undefined)
  }
  assert.throws(()=>localCommand('打开程序坞里的第三个应用'))
  assert.throws(()=>localCommand('打开微信然后发消息'))
  assert.equal(localCommand('打开「SkydiveCanvas」').appHint,'SkydiveCanvas')
})

test('local operations retain exact constraints, receipts and the dynamic wait barrier',()=>{
  const parse=s=>compileLocalTask(localCommand('在「SkydiveForm」中，'+s))
  assert.deepEqual(parse('在「分类」填写「蓝组」').rules[0].old,'')
  const edit=parse('把「负责人」从「小李」改成「小王」').rules[0]
  assert.deepEqual([edit.target.label,edit.old,edit.value],['负责人','小李','小王'])
  const toggle=parse('取消勾选「湿地」').rules[0]
  assert.deepEqual([toggle.old,toggle.value],['1','0'])
  const form=parse('在「分类」填写「蓝组」，等待「代号」出现后填写「K-11」，再点击「预览」，核对「预览完成」')
  assert.deepEqual(form.rules.map(r=>r.intent.op),['set','wait','set','press'])
  assert.equal(form.rules[3].receipt.label,'预览完成')
  assert.throws(()=>parse('点击「发送」，核对「完成」'))
  assert.throws(()=>parse('在「密码」填写「秘密」'))
  assert.equal(compileLocalTask(localCommand('等待「访达」中出现「项目」')).until,'项目')
  assert.equal(localCommand('观察「访达」的窗口').appHint,'访达')
  assert.equal(localCommand('识图 微信').op,'observe')
})

test('multiline values are limited to documents and cannot hide control codes',()=>{
  const input=value=>({version:2,op:'act',appHint:'TextEdit',goal:'更改正文',
    steps:[{op:'set',role:'document',label:'正文',old:'',value}]})
  assert.equal(compileTask(input('A\nB')).rules[0].value,'A\nB')
  const field=input('A\nB')
  field.steps[0].role='field'
  assert.throws(()=>compileTask(field))
  for(const value of ['A\0B','a\u202e','A\n密码','A\rB'])assert.throws(()=>compileTask(input(value)))
})

test('daily denies unavailable, protected and modal windows, invalid constraints and unsupported recipes',()=>{
  const w={app:'访达',kind:'window',bundleId:'com.apple.finder',available:true}
  assert.equal(dailyWindowAllowed(w),true)
  for(const patch of [{available:false},{kind:'dialog'},{app:'Terminal'},{bundleId:'com.apple.systempreferences'},
    {bundleId:'com.apple.KeychainAccess'},{app:'密码'}])assert.equal(dailyWindowAllowed({...w,...patch}),false)
  const task=compileLocalTask(localCommand('在「SkydiveForm」中，在「分类」填写「蓝组」'))
  assert.ok(canUseDaily(task,{ready:true}))
  assert.equal(canUseDaily(task,{ready:false}),false)
  assert.equal(canUseDaily({...task,previewOnly:'unsupported_constraint'},{ready:true}),false)
  assert.equal(canUseDaily({...task,recipe:{kind:'bookmark'}},{ready:true}),false)
})

test('unsupported hosts retain preview, no desktop worker or writes',async()=>{
  const raw=localCommand('在「SkydiveForm」中，在「分类」填写「蓝组」')
  const menu=[]
  const ctx={mode:'tui',hasUI:true,ui:{select:async(_,choices)=>{menu.push(choices);return choices[0]},
    confirm:async()=>assert.fail('cannot execute'),setStatus(){}}}
  const opts={ctx,raw,daily:{ready:true},enabled:true}
  assert.match((await createSession(testedPi).v2({...opts,ctx:{mode:'rpc',hasUI:true}})).content[0].text,/仅限/)
  assert.equal(menu.length,0)
  assert.equal((await createSession('other').v2(opts)).details.state,'preview')
  assert.deepEqual(menu,[['只预览 · 不访问窗口','取消']])
})

test('bind one eligible window without UI and stop on ambiguity, unavailable or mismatched titles',()=>{
  const w={app:'Example',kind:'window',bundleId:'org.example.test',available:true,title:'sample',pid:123,windowId:55}
  const protectedWindow={...w,bundleId:'com.apple.terminal'}
  const second={...w,title:'sample 2',windowId:56}
  assert.equal(selectDailyWindow([w,protectedWindow]),w)
  assert.equal(selectDailyWindow([w,{...second,available:false}]),w)
  assert.equal(selectDailyWindow([w,second],'sample 2'),second)
  assert.throws(()=>selectDailyWindow([w,second]),/ambiguous_window/)
  assert.throws(()=>selectDailyWindow([w,{...second,title:w.title}],w.title),/ambiguous_window/)
  assert.throws(()=>selectDailyWindow([w],'sam'),/window_not_found/)
  assert.throws(()=>selectDailyWindow([protectedWindow]),/unavailable_window/)
  assert.throws(()=>selectDailyWindow([]),/no_window/)
})
test('exact window filters are scoped to content requests, including local OCR',()=>{
  for(const command of ['观察 Example','识图 Example','在「Example」中，在「分类」填写「蓝组」']){
    const raw=localCommand('窗口「Example 2」 '+command)
    assert.equal(compileLocalTask(raw).windowTitle,'Example 2')
    assert.equal(raw.goal,command)
  }
  const raw=localCommand('观察 Example')
  for(const windowTitle of ['',null,'title\nnext'])assert.throws(()=>compileTask({...raw,windowTitle}))
  for(const op of ['apps','open','windows'])assert.throws(()=>compileTask({...raw,op,windowTitle:'Example 2'}))
  assert.throws(()=>localCommand('窗口「Example 2」 打开微信'))
})

test('installed Pi daily TUI exercises the public entry and exposes no desktop primitives',async()=>{
  const {readFile}=await import('node:fs/promises')
  const data=JSON.parse(await readFile(new URL('../docs/verification/daily.json',import.meta.url)))
  assert.equal(data.provider,'offline')
  assert.equal(data.pi,testedPi)
  assert.deepEqual(data.results.map(r=>r.mode),['read','preview','natural','tool','duplicate','changed','ambiguous','targeted','disconnect','launch','vision'])
  for(const r of data.results){
    assert.ok(r.passed)
    assert.deepEqual(r.registry,{entry:1,exposed:0})
    assert.equal(r.confirmations,0)
    assert.equal(r.stopPanelDetected,false)
    if('clicks' in r)assert.equal(r.clicks,Number(['natural','tool','targeted'].includes(r.mode)))
    if(['targeted','ambiguous'].includes(r.mode))assert.equal(r.otherUntouched,true)
    if(r.mode==='disconnect')assert.equal(r.interruptedAfterFirst,true)
  }
})

test('explicit previews and incomplete tasks do not ask questions or touch the desktop',async()=>{
  const session=createSession(testedPi)
  const notices=[]
  const ctx={mode:'tui',hasUI:true,ui:{notify:s=>notices.push(s),setStatus(){}}}
  const run=(raw,userText)=>session.v2({ctx,raw,userText,enabled:true,daily:{ready:true,applications:true}})
  const plan={version:2,op:'open',appHint:'Example App',goal:'调用示例程序',preview:true}
  for(const op of ['open','apps','windows','observe']){
    const r=await run({...plan,op},'请打开我的示例程序\u001b吧')
    assert.deepEqual(r.details,{version:2,op,state:'preview',attempts:0,reads:0,writes:0})
    assert.doesNotMatch(JSON.stringify(r),/示例|Example/)
  }
  assert.match(notices[0],/原始请求 · 请打开我的示例程序 吧\nExample App · 启动或切到前台 · 调用示例程序/)
  const missing=await run({...plan,preview:false,op:'task',goal:'打开我的示例程序'})
  assert.equal(missing.details.reason,'missing_local_conditions')
  assert.equal((await run({...plan,localCommand:true})).details.state,'paused')
  assert.equal((await run({...plan,preview:'no'})).details.state,'paused')
})

test('archived 0.4.0 model evidence counts previous blocking prompts and checked app state',async()=>{
  const {readFile}=await import('node:fs/promises')
  const {cases,pi}=JSON.parse(await readFile(new URL('../docs/verification/quiet-daily.json',import.meta.url)))
  assert.equal(pi,testedPi)
  assert.equal(cases.wechat.request,'打开我的微信')
  for(const key of ['wechat','calculator','canvas','catalog','windows','form']){
    const row=cases[key]
    assert.ok(row.passed&&row.call.ok&&!row.result.leaked)
    assert.equal(row.stopPanelDetected,false)
    assert.deepEqual(row.prompts,key==='form'?['confirm']:[])
    if(row.call.op==='open'){
      assert.equal(row.result.state,'app_active')
      assert.deepEqual(row.after,{running:true,front:true,hidden:false})
    }
  }
  assert.equal(cases.form.clicks,1)
  assert.ok(cases.form.fieldsVerified)
})

test('real Pi observation, text wait and dynamic edits complete without blocking prompts',async()=>{
  const {readFile}=await import('node:fs/promises')
  const {cases,pi}=JSON.parse(await readFile(new URL('../docs/verification/direct-window.json',import.meta.url)))
  assert.equal(pi,testedPi)
  for(const [name,op] of [['observe','observe'],['watch','watch'],['form','act']]){
    const row=cases[name]
    assert.equal(row.call.op,op)
    assert.ok(row.passed&&row.call.ok&&!row.result.leaked)
    assert.equal(row.stopPanelDetected,false)
    assert.deepEqual(row.prompts,[])
    assert.equal(row.result.unknown,0)
    assert.equal(row.result.attempts,name==='form'?3:0)
    assert.equal(row.clicks,name==='form'?1:0)
  }
  assert.ok(cases.form.fieldsVerified)
  assert.deepEqual(cases.form.call.steps,['set','wait','set','press'])
})
