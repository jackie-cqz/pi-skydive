import test from 'node:test'
import assert from 'node:assert/strict'
import {mixed} from '../bench/v3/mixed.mjs'
import {parseUser} from '../core/goal-spec.mjs'

for(const mode of ['batch','stream','local']){
  const run=(body,options={})=>mixed({mode,text:'在 SkydiveBench 中，'+body,...options}).run()
  test(mode+' binds the requested state to a unique control, not a verb',async()=>{
    for(const body of ['把配送方式改成「自提」','配送方式选「自提」','将配送方式设为自提']){
      const {state,result}=await run(body,{opened:true})
      assert.equal(result.state,'verified',JSON.stringify(result))
      assert.deepEqual(state.operations,[['press','自提']])
    }
    for(const options of [{opened:false},{opened:true,duplicate:true},{opened:true,modify:f=>{
      f.nodes.find(n=>n.role==='TextField').label='配送方式'
    }}]){
      const {state,result}=await run('把配送方式改成「自提」',options)
      assert.notEqual(result.state,'verified')
      assert.deepEqual(state.operations,[])
    }
    const draft=await run('把配送方式改成「自提」，不要提交',{opened:true})
    assert.deepEqual(draft.state.operations,[])
  })
  test(mode+' withholds dependents of a hidden group until a verified reveal',async()=>{
    const {state,result,payloads}=await run('开启「显示配送」，然后配送方式选「自提」，再分类填成「蓝组」')
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.deepEqual(state.operations.map(a=>a[1]),['显示配送','自提','分类'])
    if(payloads.length)assert.doesNotMatch(JSON.stringify(payloads[0]),/"can":\["set"\]/)
    const reversed=await run('配送方式选「自提」，再开启「显示配送」')
    assert.deepEqual(reversed.state.operations,[])
  })
}
test('state goals retain literal values and separate negations',()=>{
  assert.equal(parseUser('在 App 中，城市改为「成都」').goals[0].op,'equals')
  assert.equal(parseUser('在 App 中，城市改为「成都」，不要提交').goals[0].op,'set')
  assert.throws(()=>parseUser('在 App 中，不要把城市改为「成都」'))
})
