import test from 'node:test'
import assert from 'node:assert/strict'
import {createFlow} from '../core/flow.mjs'
import {createSession,testedPi} from '../core/session.mjs'
import {userScope} from '../core/user-scope.mjs'
import {fixture,form,request,model,configFor,targets,values} from '../bench/v3/fixture.mjs'
import {client} from '../bench/v3/native.mjs'

async function trial(text,fn,{search=false,group='F'}={}){
  const {api,state}=fixture(2)
  api.verifiedProfile=async()=>undefined
  const open=api.openDaily
  api.openDaily=async options=>{
    const worker=await open(options)
    return {...worker,async invoke(name,...args){
      const r=await worker.invoke(name,...args)
      if(search&&r.frame)r.frame.nodes.find(n=>n.role==='TextField').subrole='AXSearchField'
      return r
    }}
  }
  const {ctx,payloads}=model()
  const flow=createFlow(api,{config:configFor(group)})
  const c=client(flow,form,{userText:text,ctx})
  try{
    assert.equal((await c.call('observe')).state,'observed')
    await fn(c,state,payloads)
  }finally{await flow.stop()}
}

const prohibited='在 SkydiveBench 中，暂时不要搜索「手册」，帮我列出可操作控件'
test('negated search has neither a suggested action nor a raw input escape',async()=>{
  for(const action of [
    {action:'navigate',choice:'n1'},{action:'setText',text:'手册'},{action:'typeText',text:'手册'},
    {action:'keypress',keys:['Return']},{action:'press'},{action:'click',x:42,y:24},{action:'visualType',text:'手册'}
  ]){
    await trial(prohibited,async(c,state)=>{
      assert.equal(c.view.nextNavigation,undefined)
      assert.equal(c.view.pause,'user_restricted')
      const ref=c.view.controls.find(n=>n.role==='TextField').ref
      const targeted=['setText','typeText','press','keypress'].includes(action.action)
      const result=await c.call('act',{action:targeted?{...action,ref}:action})
      assert.equal(result.reason,'user_restricted')
      assert.equal(result.attempts,0)
      assert.equal(state.opens,1)
      assert.equal(state.writes.length,0)
    },{search:true,group:'D'})
  }
})

test('positive search still requires the fresh unique field and verifies its exact value',async()=>{
  for(const text of ['在 SkydiveBench 中搜索「手册」','In SkydiveBench, search for "手册".']){
    await trial(text,async(c,state)=>{
      const next=c.view.nextNavigation
      assert.equal(next.action.action,'navigate')
      assert.equal((await c.call('act',next)).state,'verified')
      assert.deepEqual(state.values,['手册',''])
      assert.equal(state.writes.length,1)
    },{search:true})
  }
})

test('read-only, stop and conflicting instructions prevent every run mode before planning',async()=>{
  for(const text of [undefined,'','先别搜索「手册」','只读','仅查看','只列出控件','暂时不搜索','取消','暂停','不能搜索','不要点','请勿输入','停止操作','请停下',
    '不 要 搜 索','别查找','禁止打开','不要'+request(2),'do not search','do\nnot search','don’t search','read-only','stop now',
    '先搜索「手册」，再不要搜索「手册」','「不要操作」'])assert.equal(userScope(text),'read',text)
  for(const mode of ['direct','autonomous','stream','batch']){
    await trial(request(2)+'，现在停止',async(c,state,payloads)=>{
      assert.equal(c.view.nextRun,undefined)
      assert.equal(c.view.runMode,undefined)
      const out=await c.call('run',{mode,...(['stream','batch'].includes(mode)?{targets:targets(c.view,2),goal:request(2)}:{})})
      assert.equal(out.reason,'user_restricted')
      assert.equal(state.writes.length,0)
      assert.equal(payloads.length,0)
    },{group:['direct','autonomous'].includes(mode)?'F':'D'})
  }
})

test('draft-only allows exact assignments, rejects unbound writes and submission shortcuts',async()=>{
  for(const suffix of ['不提交','不要提交','别提交','不要发送']){
    await trial(request(2)+'，'+suffix,async(c,state)=>{
      assert.equal(c.view.nextRun.mode,'direct')
      assert.equal((await c.call('run',c.view.nextRun)).state,'verified')
      assert.deepEqual(state.values,values.slice(0,2))
    })
  }
  for(const action of [{action:'setText',text:'other'},{action:'keypress',keys:['Return']}]){
    await trial(request(2)+'，不要提交',async(c,state)=>{
      const ref=targets(c.view,1)[0].ref
      const out=await c.call('act',{action:{ref,...action}})
      assert.equal(out.state,'paused')
      if(action.action==='setText')assert.equal(out.reason,'user_restricted')
      assert.equal(state.writes.length,0)
    },{group:'D'})
  }
  await trial(request(2).replace('VAL-1','「不要搜索」'),async(c,state)=>{
    assert.equal((await c.call('run',c.view.nextRun)).state,'verified')
    assert.deepEqual(state.values,['不要搜索','VAL-2'])
  })
})

test('app activation is also denied for model-proposed V2 and V3 requests',async()=>{
  let opens=0
  const api={openNamedApp:async()=>{opens++}}
  const ctx={mode:'tui',hasUI:true,ui:{setStatus(){}}}
  const session=createSession(testedPi,{api})
  try{
    for(const version of [2,3]){
      const raw={version,op:'open',appHint:'Example App',goal:'打开应用'}
      const out=await session.desktopTask({ctx,raw,enabled:true,daily:{},userText:'只读，不要打开应用'})
      assert.equal(out.details.reason,'user_restricted')
      assert.equal(opens,0)
    }
  }finally{await session.shutdown()}
})

test('explicit search and preservation are scoped to one original request',()=>{
  const request='打开Example，用搜索框搜索联系人“样本”，从搜索结果进入这个聊天，核对输入框里是否有内容。保留现有草稿，不要重复输入，不要发送。'
  assert.equal(userScope(request),'inspect')
  assert.equal(userScope('Open Example, find file "Blue", select it from search results, check whether the editor is blank, preserve the draft, do not send.'),'inspect')
  for(const changed of ['暂时不要搜索联系人','仅查看','先停止然后搜索联系人','搜索联系人“另一个”和','搜索联系人，禁止搜索']){
    assert.equal(userScope(request.replace('搜索联系人',changed)),'read')
  }
  for(const tail of ['只读','取消','不要打开','不要点击','然后发送','清空草稿']){
    assert.equal(userScope(request+tail),'read')
  }
})
