import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compileLocalTask} from '../core/local-commands.mjs'
import {runDynamic} from '../core/dynamic.mjs'
import {executeV2} from '../core/session-v2.mjs'
import {setup} from './v2/world.mjs'
import {formTrial,namedGoal} from './p7/scope.mjs'
import {interpret,utterance} from './p7/understand.mjs'

const goal=namedGoal('蓝组','K-11')
const raw={version:2,op:'task',appHint:'SkydiveForm',goal}
const options={pid:351,marker:'P7-ab1234567890',goal,paid:false}
const sample=JSON.parse(readFileSync(new URL('../docs/verification/p7-live.json',import.meta.url),'utf8'))

test('P7 plain-language preview compiles two fields, barrier and one checked press',()=>{
  const task=compileLocalTask(raw)
  assert.deepEqual(task.rules.map(r=>r.intent.op),['set','wait','set','press'])
  assert.equal(task.writes,3)
  assert.deepEqual(task.rules[3].after,[0,1,2])
  assert.deepEqual(task.rules[3].receipt,{role:'text',label:'预览完成'})
  assert.ok(compileLocalTask({...raw,goal:goal.replace('点击「预览」','点击「其他」')}).previewOnly)
})
test('P7 ordinary sessions cannot opt into fixture writes just by naming the fixture',async()=>{
  const result=await executeV2({raw,enabled:true,signal:new AbortController().signal,
    ctx:{ui:{select:async(_,menu)=>{
      assert.deepEqual(menu,['只预览 · 不访问窗口','取消'])
      return menu[0]
    }}}})
  assert.equal(result.details.state,'preview')
  assert.equal(result.details.writes,0)
})
test('P7 stale planner cannot dispatch actions on controls missing from its view',async()=>{
  const x=await setup()
  const report=await runDynamic({...x,plan:async function*({view}){
    yield {type:'text_start',contentIndex:0}
    yield {type:'text_delta',contentIndex:0,delta:JSON.stringify(view[2].intent)+'\n'}
  }})
  assert.equal(report.reason,'refresh_required')
  assert.deepEqual(x.scene.writes,[])
})
test('P7 reject wrong PID, wrong title, ambiguous roots and early input',()=>{
  const w={pid:351,bundleId:'local.pi.skydive.form',windowTitle:'SkydiveForm '+options.marker,
    windowId:89,windowRef:'@r1',kind:'window',isOnscreen:true,isMinimized:false}
  for(const patch of [{pid:99},{windowTitle:'changed'},{bundleId:'other'},{isMinimized:true}]) {
    const scope=formTrial(options)
    scope.start(compileLocalTask(raw))
    assert.throws(()=>scope.before('act_ui',{}),/probe_scope/)
    assert.throws(()=>scope.before('find_roots',{}),/probe_query/)
    assert.throws(()=>scope.after('find_roots',{isError:false,result:{details:{tool:'find_roots',
      windows:[w,w],totalMatches:2,returned:2}}}),/probe_window/)
    assert.throws(()=>scope.after('find_roots',{isError:false,result:{details:{tool:'find_roots',
      windows:[{...w,...patch}],totalMatches:1,returned:1}}}),/probe_window/)
  }
  assert.throws(()=>formTrial({...options,goal:'other'}),/probe_goal/)
})
test('P7 interpretation accepts only values present in the synthetic request',async()=>{
  const answer={field:'分类',value:'绿组',waitFor:'代号',nextValue:'Q-27',button:'预览',receipt:'预览完成'}
  const registry={find:(provider,id)=>({provider,id,baseUrl:'https://api.deepseek.com'}),hasConfiguredAuth:()=>true,
    async *streamSimple(_model,ctx){
      assert.equal(ctx.messages.length,1)
      yield {type:'text_delta',delta:JSON.stringify(answer)}
      yield {type:'done',reason:'stop',message:{usage:{totalTokens:10}}}
    }}
  assert.equal((await interpret(utterance,registry)).goal,namedGoal('绿组','Q-27'))
  answer.value='蓝组'
  await assert.rejects(interpret(utterance,registry),/invalid_interpretation/)
  await assert.rejects(interpret('other',registry),/unknown_fixture/)
})
test('P7 live evidence checks the independent AppKit log, AX delivery and the model timing',()=>{
  assert.equal(sample.runs.length,6)
  let requests=0,tokens=0
  for(const {trace:t,native,case:name,passed,planner} of sample.runs){
    assert.ok(passed && t.ownWindow && t.outerCalls===1 && t.images===0)
    assert.equal(t.result.simulated,false)
    assert.ok(t.delivery.every(d=>d.delivery==='ax' && d.policy==='ax_only' && d.outcome==='worked'))
    assert.equal(t.sent.length,t.delivery.length)
    assert.deepEqual(t.views[0].present,[true,false,false,false])
    if(['normal','natural'].includes(name)){
      assert.deepEqual(native.map(e=>e.event),['ready','group','reveal','code','click'])
      assert.equal(native.at(-1).clicks,1)
      assert.equal(native.at(-1).receipt,'预览完成')
      assert.equal(t.delivery.at(-1).verification,'verified')
      assert.deepEqual(t.sent.map(s=>s.epoch),[1,2,2])
      assert.deepEqual(t.views[1].present,[true,true,true,true])
      assert.equal(t.result.state,'verified')
      if(planner!=='local'){
        requests+=t.result.modelRequests+(t.parsed?1:0)
        tokens+=t.result.usage.totalTokens+(t.interpretation?.totalTokens??0)
        assert.ok(t.sent[0].at<t.streamEnds[0])
      }
      if(name==='natural'){
        assert.ok(t.parsed)
        assert.equal(native.at(-1).first,'绿组')
        assert.equal(native.at(-1).second,'Q-27')
      }
    } else {
      assert.equal(t.result.reason,({duplicate:'ambiguous',changed:'prior_changed',cancel:'cancelled'})[name])
      assert.equal(t.sent.length,1)
      assert.ok(native.at(-1).revealed)
      assert.equal(native.at(-1).clicks,0)
      assert.equal(native.at(-1).second,'')
      if(name==='cancel')assert.equal(t.atCancel,t.sent.length)
    }
  }
  assert.deepEqual([requests,tokens],[7,2820])
})
