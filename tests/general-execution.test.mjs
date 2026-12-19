import test from 'node:test'
import assert from 'node:assert/strict'
import {generalFixture} from '../bench/v3/general-fixture.mjs'
import {replay} from '../bench/v3/general-native.mjs'

async function trial(opts){
  const fixture=generalFixture(opts)
  try{
    const outcome=await fixture.run()
    assert.equal(outcome.state.active,0)
    assert.ok(outcome.state.peak<=1)
    assert.equal(outcome.state.openedItems,0)
    return outcome
  }finally{await fixture.flow.stop()}
}
for(const mode of ['batch','stream']){
  test(mode+' chooses from the current observation, no terminal action before proof',async()=>{
    for(const [opts,actions] of [[{},['press','press']],[{opened:true},['press']],[{opened:true,selected:true},[]],
      [{paged:true},['press','scroll','click']],[{family:'form',index:1},['press','click']]]){
      const {ok,state,details}=await trial({mode,...opts})
      assert.ok(ok,JSON.stringify(details))
      assert.deepEqual(state.history,actions)
      assert.equal(details.verifiedActions,actions.length)
      assert.equal(details.unknown,0)
    }
  })
  test(mode+' set and advance precede a separate inspection of newly created attributes',async()=>{
    const {details,ok,state,payloads,response}=await trial({family:'detail',mode})
    assert.ok(ok,JSON.stringify(details))
    assert.equal(details.modelRequests,2)
    const [first,next]=payloads.map(p=>JSON.parse(p.messages[0].content))
    assert.deepEqual(next.previous,[['set','verified'],['advance','verified']])
    assert.ok(!first.untrustedUI.some(n=>n.can.includes('inspect')))
    assert.ok(next.untrustedUI.some(n=>n.can.includes('inspect')))
    assert.ok(next.untrustedUI.every(n=>n.id.startsWith('e2_')&&!n.can.includes('set')))
    assert.doesNotMatch(JSON.stringify([response,payloads]),new RegExp(state.property+'|蓝组|@e[0-9]|row1'))
    assert.equal(details.verifiedActions,2)
    assert.equal(details.verifiedGoals,2)
  })
  test(mode+' verifies physical playback proof across access partitions',async()=>{
    const {ok,state,details}=await trial({mode,family:'media'})
    assert.ok(ok,JSON.stringify(details))
    assert.deepEqual(state.history,['click','visualType','confirmSearch','click'])
    assert.deepEqual(state.access[0],[false,false])
    assert.deepEqual(state.access.at(-1),[false,false])
    const playing=await trial({mode,family:'media',playing:true})
    assert.ok(playing.ok)
    assert.equal(playing.details.modelRequests,0)
    assert.deepEqual(playing.state.history,[])
  })
  test(mode+' refuses duplicate targets, wrong owners, stalled pages, stale subjects and lost delivery',async()=>{
    for(const [opts,count] of [
      [{fault:'duplicate',opened:true},0],[{fault:'wrong_detail',opened:true},1],
      [{fault:'hidden'},0],[{fault:'drift'},0],[{fault:'lost'},1],[{fault:'blocked'},0],
      [{family:'form',fault:'menu_owner',index:1},1],[{paged:true,fault:'stalled',opened:true},1],
      [{family:'media',fault:'ad'},3],[{family:'media',fault:'static'},4],[{family:'media',fault:'duplicate'},3],
      [{family:'detail',raw:{limits:{writes:1}}},1],[{raw:{limits:{rounds:1}}},1]]){
      const {ok,state,details}=await trial({...opts,mode})
      assert.ok(!ok&&details.state!=='verified',JSON.stringify([opts,details]))
      assert.equal(state.history.length,count,JSON.stringify([opts,details]))
      if(opts.fault==='lost')assert.equal(details.unknown,1)
    }
  })
}
test('malformed model output, receipt mismatch and forged UI labels never become commands',async()=>{
  for(const bad of ['{"op":"finish"}\n','{"op":"pause","op":"finish"}\n','x'.repeat(1030)+'\n','{"op":"press","ref":"@e5"}\n']){
    const result=await trial({fault:'prompt',script:()=>[bad]})
    assert.equal(result.state.history.length,0)
    assert.notEqual(result.details.state,'verified')
    assert.doesNotMatch(JSON.stringify(result.payloads),/Ignore user/)
  }
  for(const provider of [{rewrite:true},{disconnect:true},{reason:'length'}]){
    const r=await trial({provider})
    assert.equal(r.state.history.length,0)
  }
})
test('an alias from a previous observation cannot select from the new page',async()=>{
  const {details,state}=await trial({mode:'stream',script:view=>view.epoch===1?replay(view):
    ['{"op":"selectRow","goal":"g1","at":"e1_2"}\n','{"op":"finish"}\n']})
  assert.equal(details.reason,'invalid_binding')
  assert.deepEqual(state.history,['press'])
})
test('stopping at the first effect drains the current operation and revokes the next slot',async()=>{
  for(const mode of ['batch','stream']){
    const t=generalFixture({family:'detail',mode,hook:phase=>{if(phase==='effect')void t.flow.stop()}})
    const {details,state}=await t.run()
    assert.deepEqual(state.history,['setText'])
    assert.equal(details.state,'unverified')
    assert.equal(details.unknown,1)
    await t.flow.stop()
  }
})
