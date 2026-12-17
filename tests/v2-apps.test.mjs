import test from 'node:test'
import assert from 'node:assert/strict'
import {appGoal,presentApp} from '../drivers/applications.mjs'
import {preview} from '../scripts/preview-v2.mjs'
test('V2 text-only preview uses the same constrained goal parser and no runtime',()=>{
  assert.match(preview('请帮我打开我的程序坞里的「微信」。'),/com.tencent.xinWeChat/)
  assert.match(preview('打开我底下栏的计算器'),/com.apple.calculator/)
  assert.match(preview('把学习资料中的项目草稿改成项目文档','Chrome'),/保存一次/)
  assert.match(preview('在离线资料中搜索并选择春季项目','Finder'),/唯一结果/)
  assert.match(preview('找一下'),/提供明确/)
  assert.throws(()=>preview('打开微信','计算器'))
  assert.throws(()=>preview('打开底下栏的某一个应用'))
  assert.throws(()=>preview('打开微信然后发消息'))
})
const target=appGoal({op:'task',goal:'帮我打开底下栏的微信',appHint:'微信'})
test('V2 named apps resolve without path, position or model-selected program',()=>{
  assert.equal(target.query,'com.tencent.xinWeChat')
  assert.equal(appGoal({op:'task',goal:'打开访达',appHint:'Finder'}).query,'com.apple.finder')
  for(const [name,appHint] of [['微信','访达'],['/tmp/a','/tmp/a'],['左数第三个','左数第三个'],['Terminal','Terminal']])
    assert.throws(()=>appGoal({op:'task',goal:'打开'+name,appHint}))
})
async function run(start={},fault) {
  const ac=new AbortController(),ops=[]
  let item={path:'/Applications/Example.app',bundle:target.query,token:'signed',hidden:false,front:false,...start}
  const report=await presentApp(target,{signal:ac.signal,simulated:true,confirm:async title=>{
    if(title.includes('允许')&&fault==='stale')item={...item,token:'other'}
    if(title.includes('允许')&&fault==='abort')ac.abort()
    return !title.includes('允许')||fault!=='deny'
  },call:async req=>{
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
for(const fault of ['duplicate','stale','abort','deny','ignored'])test('V2 application refusal '+fault,async()=>{
  const {report,ops}=await run({},fault)
  assert.deepEqual(ops,fault==='ignored'?['launch']:[])
  assert.equal(report.unknown,fault==='ignored'?1:0)
  assert.notEqual(report.state,'simulation')
})
