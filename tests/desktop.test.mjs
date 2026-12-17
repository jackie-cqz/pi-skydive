import test from 'node:test'
import assert from 'node:assert/strict'
import { compileDesktop, parseDesktop, describeDesktop, profiles } from '../core/desktop.mjs'
import { desktopSetup } from '../drivers/runtime.mjs'
import { createSession,testedPi } from '../core/session.mjs'
import { Fault } from '../core/policy.mjs'

const example = {app:'chrome',steps:[
  {op:'fill',label:'关键词',value:'local-only'},
  {op:'toggle',label:'仅本周',value:'on'},
  {op:'press',label:'筛选',receipt:'找到三项'}
]}
test('all desktop profiles resolve by alias and bundle with explicit generic fallback',()=>{
  assert.equal(new Set(profiles.map(p=>p.id)).size,16)
  for (const profile of profiles) {
    for (const key of [profile.id,profile.name,profile.bundle].filter(Boolean)) {
      const task = parseDesktop(key)
      assert.equal(task.profile.id,profile.id)
      assert.equal(task.writes,0)
      assert.deepEqual(task.spec.steps,[{op:'inspect'}])
    }
  }
  assert.throws(()=>parseDesktop('com.some.unknown'),/unknown_profile/)
})
test('shortcuts, unicode text, quoted data and JSON have the same rules',()=>{
  assert.deepEqual(parseDesktop('访达 选择 "项目 草稿"').spec,
    {app:'finder',steps:[{op:'select',label:'项目 草稿'}]})
  const append = parseDesktop('notes 追加 "@document" "line\\n新行"')
  assert.equal(append.spec.steps[0].value,'line\n新行')
  assert.ok(!describeDesktop(append).includes('line\n新行'))
  assert.deepEqual(parseDesktop(JSON.stringify(example)),compileDesktop(example))
  assert.equal(parseDesktop('Excel 单元格 "B3" "4" "8"').writes,1)
})
test('bootstrap contains the exact immutable plan and commands have no window text',()=>{
  const input = structuredClone(example)
  const task = compileDesktop(input)
  input.steps[0].value='late'
  const buf = desktopSetup(task)
  assert.equal(buf.readUInt32BE(0),buf.length-4)
  assert.deepEqual(JSON.parse(buf.subarray(4)),example)
  assert.deepEqual(task.steps,[1,2,3].map(i=>({op:'desktop',ref:'d'+i})))
})
for (const [why,raw] of Object.entries({
  duplicateKey:'{"app":"notes","app":"chrome","steps":[{"op":"inspect"}]}',
  invalidAlias:'chrome fill "@button" "x"', shell:'generic shell "pwd"',
  unquoted:'notes append "@document" abc', extra:'finder 选择 "a" then "b"',
  sensitive:'safari fill "Ｐａｓｓｗｏｒｄ" "x"', unknownButton:'chrome press "Go" "done"',
  send:'chrome 点击 "发送" "完成"', formula:'excel cell "Z9" "5" " =foo"',
  wrongApp:'finder fill "名称" "new"', invisible:'chrome fill "l\u200dogin" "x"',
  staleApproval:JSON.stringify({...example,approved:true}),
  duplicatedTarget:JSON.stringify({app:'notes',steps:[{op:'fill',label:'Body',value:'1'},{op:'append',label:'body',value:'2'}]}),
  missingReceipt:JSON.stringify({app:'chrome',steps:[{op:'press',label:'筛选'}]}),
  repeatedPress:JSON.stringify({app:'chrome',steps:[...example.steps,{op:'inspect'}]}),
  overBudget:JSON.stringify({app:'notes',steps:Array(13).fill({op:'expect',label:'A'})})
})) test('desktop rejects '+why,()=>assert.throws(()=>parseDesktop(raw),Fault))

function setup(choice=0,version=testedPi) {
  const traces = {opens:0,requests:0,ops:[],seen:[]}
  const ctx = {mode:'tui',hasUI:true,
    modelRegistry:{streamSimple(){ traces.requests++; throw Error('unexpected provider') }},
    ui:{select:async(_,choices)=>choices[choice],confirm:async()=>true,setStatus(_,v){traces.seen.push(v)}}}
  const services = {async openDesktop(task) {
    traces.opens++
    let n=0,stopped=false
    return {
      subscribe(){return ()=>{}},stop(){stopped=true},async close(){},
      async snapshot(epoch){return {epoch,verified:n}},
      async apply(action,epoch) {
        assert.equal(stopped,false)
        traces.ops.push(action)
        assert.equal(action.ref,task.steps[n].ref)
        return {epoch,verified:++n}
      },
      async finish(epoch){return {epoch,verified:n,goal:n===task.steps.length}}
    }
  }}
  return {ctx,traces,services,session:createSession(version,services)}
}
test('preview, refusal, version mismatch and non-TUI never launch a helper',async()=>{
  for(const [choice,version,mode,agree] of [[0,testedPi,'tui',true],[1,'0','tui',true],
      [1,testedPi,'tui',false],[1,testedPi,'rpc',true],[2,testedPi,'tui',true]]) {
    const {ctx,traces,session}=setup(choice,version)
    ctx.mode=mode
    ctx.ui.confirm=async()=>agree
    const out=await session.desktop(example,ctx)
    if(choice===0) assert.equal(out.details.state,'preview')
    assert.equal(traces.opens,0)
    assert.equal(traces.requests,0)
    assert.doesNotMatch(JSON.stringify(out),/local-only/)
  }
})
test('P5 session uses only approved references over two generations and redacts progress',async()=>{
  const {ctx,session,traces}=setup(1)
  const input = {app:'generic',steps:Array.from({length:12},(_,i)=>({op:'fill',label:'field'+i,value:'local-only'}))}
  const out = await session.desktop(input,ctx,undefined,p=>traces.seen.push(p))
  assert.equal(out.details.verified,12)
  assert.equal(out.details.state,'verified')
  assert.equal(out.details.epoch,2)
  assert.equal(traces.requests,0)
  assert.deepEqual(traces.ops.map(x=>x.seq),Array.from({length:12},(_,i)=>i+1))
  assert.doesNotMatch(JSON.stringify([traces,out]),/local-only|field11/)
})
test('existing stop, single-task guard and shutdown also cover desktop consent',async()=>{
  const {ctx,traces,session}=setup(1)
  const ready = Promise.withResolvers()
  ctx.ui.confirm = async()=>ready.promise
  const pending = session.desktop(example,ctx)
  await Promise.resolve()
  assert.match((await session.execute('7+2',ctx)).content[0].text,/已有任务/)
  session.shutdown()
  ready.resolve(true)
  assert.equal((await pending).details.reason,'cancelled')
  assert.equal(traces.opens,0)
})
test('missing final receipt never becomes success and no raw error is exported',async()=>{
  const {ctx,services,session}=setup(1)
  const open = services.openDesktop
  services.openDesktop=async task=>({...await open(task),async finish(){throw Error('local-only')}})
  const out = await session.desktop(example,ctx)
  assert.equal(out.details.state,'paused')
  assert.equal(out.details.verified,3)
  assert.doesNotMatch(JSON.stringify(out),/local-only/)
})
