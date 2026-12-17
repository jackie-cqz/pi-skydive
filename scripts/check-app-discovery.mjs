import {compileTask} from '../core/task-v2.mjs'
// Exercise only named lookup and refusal against the real signed resolver.
// Do not emit paths, launch tokens, window contents or process IDs.
import assert from 'node:assert/strict'
import {applicationTarget,presentApp} from '../drivers/applications.mjs'
const apps=[
  ['微信','帮我打开底下栏的微信','com.tencent.xinWeChat'],
  ['Finder','打开访达','com.apple.finder'],
  ['计算器','打开计算器','com.apple.calculator'],
  ['SkydiveMissingAppQA','打开SkydiveMissingAppQA','SkydiveMissingAppQA']
]
const steps=new Map([['允许本次启动？','launch'],['允许本次显示？','show'],['允许本次切到前台？','activate']])
const records=[]
for(const [appHint,goal,bundle] of apps){
  const target=applicationTarget(compileTask({version:2,op:'open',appHint,goal}))
  assert.equal(target.query,bundle)
  const run=async lookup=>{
    let request=null,matched=false,prompts=0
    const result=await presentApp(target,{signal:AbortSignal.timeout(15000),confirm:async(title,detail)=>{
      prompts++
      if(prompts===1&&title==='仅在本机查找应用？'&&detail===target.name)return lookup
      request=steps.get(title)??'unexpected'
      if(request!=='unexpected'){
        const fields=JSON.parse(detail)
        matched=fields[1]===bundle
      }
      return false
    }})
    assert.equal(result.attempts,0)
    assert.equal(result.unknown,0)
    assert.equal(result.reads,Number(lookup))
    return {state:result.state,reason:result.reason,request,matched,reads:result.reads,attempts:result.attempts}
  }
  const denied=await run(false)
  assert.equal(denied.state,'cancelled')
  const lookup=await run(true)
  records.push({app:appHint,denied,lookup})
}
const pass=records.every(({app,lookup:r})=>app==='SkydiveMissingAppQA'?
  r.reason==='app_missing':r.state==='app_active'||(r.matched&&r.state==='cancelled'&&[...steps.values()].includes(r.request)))
console.log(JSON.stringify({pass,source:'SkydiveApps',input:'named lookup only',records},null,2))
if(!pass)process.exitCode=1
