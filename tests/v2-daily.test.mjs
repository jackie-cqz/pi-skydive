import test from 'node:test'
import assert from 'node:assert/strict'
import {dailyChoice,dailyWindowAllowed} from '../core/daily.mjs'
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
  assert.ok(dailyChoice(task,{ready:true}))
  assert.equal(dailyChoice(task,{ready:false}),undefined)
  assert.equal(dailyChoice({...task,previewOnly:'unsupported_constraint'},{ready:true}),undefined)
  assert.equal(dailyChoice({...task,recipe:{kind:'bookmark'}},{ready:true}),undefined)
})

test('public session requires TUI, supported Pi version, local selection and consent before worker startup',async()=>{
  const raw=localCommand('在「SkydiveForm」中，在「分类」填写「蓝组」')
  const menu=[]
  const ctx={mode:'tui',hasUI:true,ui:{select:async(_,choices)=>{menu.push(choices);return choices[1]},
    confirm:async()=>false,setStatus(){}}}
  const opts={ctx,raw,daily:{ready:true},enabled:true}
  const session=createSession(testedPi)
  assert.match((await session.v2({...opts,ctx:{mode:'rpc',hasUI:true}})).content[0].text,/仅限/)
  assert.equal(menu.length,0)
  assert.equal((await session.v2(opts)).details.state,'cancelled')
  assert.deepEqual(menu[0],['只预览 · 不访问窗口','选择窗口 · 核对后执行','取消'])
  await createSession('other').v2(opts)
  assert.deepEqual(menu[1],['只预览 · 不访问窗口','取消'])
})

test('installed Pi daily TUI exercises the public entry and exposes no desktop primitives',async()=>{
  const {readFile}=await import('node:fs/promises')
  const data=JSON.parse(await readFile(new URL('../docs/verification/daily.json',import.meta.url)))
  assert.equal(data.provider,'offline')
  assert.equal(data.pi,testedPi)
  assert.deepEqual(data.results.map(r=>r.mode),['read','deny','natural','tool','duplicate','changed','disconnect','launch','vision'])
  for(const r of data.results){
    assert.ok(r.passed)
    assert.deepEqual(r.registry,{entry:1,exposed:0})
    if('clicks' in r)assert.equal(r.clicks,Number(['natural','tool'].includes(r.mode)))
  }
})

test('model routing displays both local request and actual proposal before any app access',async()=>{
  const session=createSession(testedPi)
  let menus=[]
  const ctx={mode:'tui',hasUI:true,ui:{
    select:async(summary,choices)=>{menus.push({summary,choices});return choices[0]},
    confirm:async()=>assert.fail('preview must not prompt for access'),setStatus(){}
  }}
  const run=(raw,userText)=>session.v2({ctx,raw,userText,enabled:true,daily:{ready:true,applications:true}})
  const plan={version:2,op:'open',appHint:'Example App',goal:'调用示例程序'}
  const r=await run(plan,'请打开我的示例程序\u001b吧')
  assert.deepEqual(r.details,{version:2,op:'open',state:'preview',attempts:0})
  assert.match(menus[0].summary,/原始请求 · 请打开我的示例程序 吧\nExample App · 启动或切到前台 · 调用示例程序/)
  assert.doesNotMatch(JSON.stringify(r),/示例|Example/)
  assert.deepEqual(menus[0].choices,['只预览 · 不访问应用','查找应用并逐项确认','取消'])
  await run({version:2,op:'apps',goal:'列出已安装的应用'})
  assert.equal(menus[1].choices[1],'仅在本机列出应用')
  await run({...plan,op:'windows'})
  assert.equal(menus[2].choices[1],'仅在本机列出窗口')
  const missing=await run({...plan,op:'task',goal:'打开我的示例程序'})
  assert.equal(missing.details.reason,'missing_local_conditions')
  assert.deepEqual(menus[3].choices,['只预览 · 不访问窗口','取消'])
  assert.equal((await run({...plan,localCommand:true})).details.state,'paused')
  assert.equal(menus.length,4)
})
