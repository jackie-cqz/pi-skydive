import test from 'node:test'
import assert from 'node:assert/strict'
import {settings} from '../core/trace.mjs'
import {taskScope,taskLimits} from '../core/task-scope.mjs'
import {fixture,model,request,form} from '../bench/v3/fixture.mjs'
import {generalDecoder} from '../core/general-plan.mjs'
import {replay} from '../bench/v3/general-native.mjs'
import {createFlow} from '../core/flow.mjs'

const config={plan:'auto',general:'batch',reuse:'turn'}
const command={version:3,op:'execute',appHint:form.appHint,mode:'auto'}
async function attempt({raw=command,userText=request(2),entry='one',policy=config,script=replay}={}){
  const {api,state}=fixture(2)
  const access=[],open=api.openDaily
  api.openDaily=opts=>{access.push(opts.writes);return open(opts)}
  const flow=createFlow(api,{config:policy})
  const {ctx,payloads}=model({chunks:(_,view)=>script(view)})
  const run=raw=>flow.run({id:'test',raw,userText,userEntry:entry,ctx})
  try{
    const response=await run(raw)
    const again=await run(command)
    return {response,again,state,payloads,access}
  }finally{await flow.stop()}
}

test('scope is bound to the original entry, shadow cannot use the direct shortcut',async()=>{
  const policy=settings({PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_GENERAL:'shadow'})
  const {state,access,response,payloads,again}=await attempt({policy})
  assert.ok(access.length&&access.every(w=>!w))
  assert.equal(payloads.length,1)
  assert.equal(response.details.reason,'shadow_only')
  assert.equal(again.details.reason,'previous_action_unverified')
  assert.equal(state.writes.length,0)
  assert.doesNotMatch(JSON.stringify(payloads),/VAL-1|订单 A|@e\d|processStart|SkydiveBench/)
})
test('legacy task is observation only and valid direct assignment takes zero inner calls',async()=>{
  const old=await attempt({raw:{version:3,op:'task',appHint:form.appHint},policy:{...config,general:'off'}})
  assert.equal(old.response.details.state,'observed')
  assert.deepEqual(old.state.writes,[])
  const {response,payloads,state}=await attempt()
  assert.equal(response.details.route,'direct',JSON.stringify(response))
  assert.equal(response.details.state,'verified')
  assert.equal(payloads.length,0)
  assert.deepEqual(state.values,['VAL-1','VAL-2'])
})
test('execute rejects fabricated grants, stale windows, invalid budgets and widened subjects',async()=>{
  for(const opts of [
    ...[{appHint:'Other'},{windowId:42},{goal:'act'},{limits:{writes:99}},{mode:'stream'},{preview:false}].map(extra=>({raw:{...command,...extra}})),
    {userText:'在 SkydiveBench 中，不要执行任何操作'},{entry:null},{userText:'请在 SkydiveBench 中，删除其他文件'},
    {policy:{plan:'step',general:'stream'}},{policy:{plan:'auto'}}]){
    const {state,response,access}=await attempt(opts)
    assert.notEqual(response.details.state,'verified')
    assert.ok(access.every(w=>!w))
    assert.equal(state.writes.length,0)
  }
})
test('only an explicit selection can narrow a no-open constraint',()=>{
  const user='在资料库里选中工作目录中的「报告」，读取日期，别打开文件'
  assert.equal(taskScope(user,'资料库').notOpen,true)
  for(const s of [user+'，不要选中',user.replace('选中','打开'),user.replace('选中','只查看')]){
    try{assert.ok(taskScope(s,'资料库').readOnly)}catch(e){assert.equal(e.message,'user_restricted')}
  }
  assert.throws(()=>taskScope(user,'报告'))
  assert.throws(()=>taskLimits({limits:{rounds:4}}))
  assert.equal(taskLimits({limits:{rounds:4}},1,true).rounds,4)
})
test('strict aliases do not accept UI text, future refs, skipped dependencies or extra parameters',()=>{
  const projection={aliases:new Map([['e1_1',{op:'set',goal:'g1'}],['e1_2',{op:'advance',goal:'g2'}]]),
    view:{goal:[{id:'g1',after:[]},{id:'g2',after:['g1']}]}}
  const good={at:'e1_1',goal:'g1',op:'set',valueRef:'v1'}
  for(const invalid of [{at:'e1_2',goal:'g2',op:'advance'},{op:'finish'}, {...good,at:'e2_1'},
    {...good,text:'other'},{...good,valueRef:'v2'},{...good,op:'click'},{...good,goal:'g2'}])
    assert.throws(()=>generalDecoder(projection)(invalid))
  const decode=generalDecoder(projection)
  decode(good)
  assert.throws(()=>decode(good))
})
