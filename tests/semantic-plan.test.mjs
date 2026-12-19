import test from 'node:test'
import assert from 'node:assert/strict'
import {client} from '../bench/v3/native.mjs'
import {form,model} from '../bench/v3/fixture.mjs'
import {mixed,decide,mixedText} from '../bench/v3/mixed.mjs'
import {settings} from '../core/trace.mjs'

test('local planning respects the original order and rebinds revealed controls without model requests',async()=>{
  assert.equal(settings({PI_SKYDIVE_PLAN:'auto',PI_SKYDIVE_AUTONOMOUS:'local'}).autonomous,'local')
  assert.equal(settings({PI_SKYDIVE_PLAN:'auto'}).autonomous,'off')
  for(const [opts,rounds,labels] of [
    [{},2,['分类','显示配送','自提']],
    [{opened:true},1,['分类','自提']],
    [{pick:true},1,['分类','显示配送']],
    [{opened:true,pick:true,value:'蓝组'},0,[]],
    [{text:'在 SkydiveBench 中，开启「显示配送」，然后配送方式选「自提」，再分类填成「蓝组」'},2,['显示配送','自提','分类']]
  ]){
    const {result,state,payloads,events,offered}=await mixed({mode:'local',...opts}).run()
    assert.equal(offered,'autonomous')
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.equal(result.transport,'local')
    assert.equal(result.rounds,rounds)
    assert.equal(result.modelRequests,0)
    assert.equal(result.usage,null)
    assert.equal(result.usageKnown,null)
    assert.equal(result.verified,3)
    assert.equal(result.skipped,3-labels.length)
    assert.equal(result.remainingGoals,0)
    assert.deepEqual(state.operations.map(([,label])=>label),labels)
    if(!labels.length)assert.ok(state.access.every(w=>!w))
    assert.equal(state.pick,true)
    assert.equal(state.values[0],'蓝组')
    assert.equal(payloads.length,0)
    assert.equal(events.filter(e=>e.name==='requestStart').length,0)
    assert.equal(events.filter(e=>e.name==='finalVerify').length,1)
  }
})

test('local planning needs no model registry, still requires fresh preflights and a separate final read',async()=>{
  const {flow,state}=mixed({mode:'local'})
  const c=client(flow,form,{userText:mixedText})
  try{
    await c.call('observe')
    const result=await c.call('run',c.view.nextRun)
    assert.equal(result.state,'verified')
    assert.equal(state.reads,11) // initial view, 3 x (preflight, delivery, readback), final
    assert.equal(state.opens,3) // offer, first plan, new layout
  }finally{await flow.stop()}
})

test('local planning accepts the next exact condition on preflight or poll, never a concurrent edit',async()=>{
  const waiting=await mixed({mode:'local',text:'在 SkydiveBench 中，等待「订单 A」出现'}).run()
  assert.equal(waiting.result.state,'verified')
  assert.ok(waiting.state.access.every(w=>!w))
  for(const [when,edit] of [[2,false],[3,false],[2,true]]){
    const {state,result}=await mixed({mode:'local',
      text:'在 SkydiveBench 中，等待「就绪」出现，然后分类填成「蓝组」',
      modify(f,s){
        if(s.reads<when)return
        f.nodes.push({ref:'@e999',role:'StaticText',label:'就绪',value:'',identifier:'ready',
          parent:f.nodes[0].ref,can:[],ocr:[]})
        if(edit)f.nodes.find(n=>n.label==='分类').value='外部修改'
      }}).run()
    assert.equal(result.state,edit?'paused':'verified',JSON.stringify(result))
    assert.deepEqual(state.operations,edit?[]:[['setText','分类']])
    if(!edit)assert.equal(result.verified,2)
    assert.equal(result.modelRequests,0)
  }
})

test('local planning blocks reversed or ambiguous reveals before any write or raw fallback',async()=>{
  for(const [userText,reason] of [
    ['在 SkydiveBench 中，配送方式选「自提」，再开启「显示配送」','invalid_order'],
    ['在 SkydiveBench 中，开启「显示配送」，开启「更多选项」，配送方式选「自提」','ambiguous_dependency'],
    ['在 SkydiveBench 中，分类填成「蓝组」，配送方式选「自提」','missing_group']
  ]){
    const {flow,state}=mixed({mode:'local',modify(f){
      const box=f.nodes.find(n=>n.role==='CheckBox')
      f.nodes.push({...box,ref:'@e999',label:'更多选项',identifier:'更多选项'})
    }})
    const c=client(flow,form,{userText})
    try{
      await c.call('observe')
      assert.equal(c.view.pause,reason)
      assert.equal(c.view.nextRun,undefined)
      const ref=c.view.controls.find(n=>n.label==='分类').ref
      assert.equal((await c.call('act',{action:{action:'setText',ref,text:'蓝组'}})).reason,reason)
      assert.deepEqual(state.operations,[])
    }finally{await flow.stop()}
  }
})

test('local planning never replays uncertain actions or writes past a failed reveal',async()=>{
  for(const [opts,reason] of [[{lost:true},'lost_ack'],[{duplicate:true},'ambiguous_group'],
    [{args:{limits:{rounds:1}}},'round_limit'],
    [{modify(f){f.nodes=f.nodes.filter(n=>!n.role.startsWith('Radio'))}},'no_progress']]){
    const {result,state,payloads}=await mixed({mode:'local',...opts,
      text:'在 SkydiveBench 中，开启「显示配送」，分类填成「蓝组」，配送方式选「自提」'}).run()
    assert.equal(result.reason,reason)
    assert.deepEqual(state.operations,[['press','显示配送']])
    assert.equal(state.values[0],'')
    assert.equal(payloads.length,0)
  }
  const cancelled=mixed({mode:'local',hook:phase=>{if(phase==='effect')void cancelled.flow.stop()}})
  const {state,result}=await cancelled.run()
  assert.equal(result.unknown,1)
  assert.deepEqual(state.operations,[['setText','分类']])
})

// Every read recycles all helper refs, including the radio group.
function focusFixture(f,s){
  const last=s.operations.at(-1)?.[1]
  const target=f.nodes.find(n=>n.label===(last??'分类'))
  target.focus=true
}

test('only the verified checkbox and radio target may take focus as a group is revealed',async()=>{
  for(const mode of ['batch','stream','local']){
    const {result,state}=await mixed({mode,modify:focusFixture}).run()
    assert.equal(result.state,'verified',result.reason)
    assert.deepEqual(state.operations.map(x=>x[1]),['分类','显示配送','自提'])
    assert.equal(result.unknown,0)
  }
  const alone=await mixed({mode:'local',text:'在 SkydiveBench 中，关闭「显示配送」',opened:true,
    modify(f,s){
      f.nodes=f.nodes.filter(n=>!n.role.startsWith('Radio'))
      if(s.operations.length)f.nodes.find(n=>n.role==='CheckBox').focus=true
    }}).run()
  assert.equal(alone.result.state,'verified',alone.result.reason)
})

test('an unexpected focus, new focused child or unrelated change leaves the click unverified',async()=>{
  for(const fault of ['wrong','two','hidden-child','lost','geometry','subject','wrong-radio','unchanged']){
    const {result,state}=await mixed({mode:'local',modify(f,s){
      focusFixture(f,s)
      const last=s.operations.at(-1)?.[1]
      if(last!==(fault==='wrong-radio'?'自提':'显示配送'))return
      const box=f.nodes.find(n=>n.role==='CheckBox')
      const radio=f.nodes.find(n=>n.label==='快递')
      if(['wrong','hidden-child','lost'].includes(fault))box.focus=false
      if(fault==='wrong'||fault==='two')f.nodes.filter(n=>n.role==='TextField')[1].focus=true
      if(fault==='hidden-child')radio.focus=true
      if(fault==='geometry')box.box[1]++
      if(fault==='subject')f.nodes[2].value='订单 B'
      if(fault==='unchanged')box.value='0'
      if(fault==='wrong-radio'){f.nodes.find(n=>n.label==='自提').focus=false;radio.focus=true}
    }}).run()
    assert.equal(result.state,'unverified',fault)
    assert.equal(result.unknown,1)
    assert.equal(state.operations.length,fault==='wrong-radio'?3:2)
  }
})

const onlyToggle='在 SkydiveBench 中，开启「显示配送」'

test('a standalone show toggle verifies a related radio group without selecting a value',async()=>{
  for(const mode of ['local','batch','stream'])for(const pick of [false,true]){
    const {result,state}=await mixed({mode,text:onlyToggle,pick,modify:focusFixture}).run()
    assert.equal(result.state,'verified',result.reason)
    assert.equal(result.verified,1)
    assert.equal(result.unknown,0)
    assert.equal(state.pick,pick)
    assert.deepEqual(state.operations,[['press','显示配送']])
  }
})

test('unrequested or ambiguous additions remain unverified even after focus moves to the checkbox',async()=>{
  for(const fault of ['unrelated','sensitive','duplicate','two','focus','child','sibling','wrong-parent','extra','interactive','subject','none']){
    const {result,state}=await mixed({mode:'local',text:onlyToggle,modify(f,s){
      focusFixture(f,s)
      if(!s.opened)return
      const group=f.nodes.find(n=>n.role==='RadioGroup')
      const [a,b]=f.nodes.filter(n=>n.role==='RadioButton')
      if(fault==='unrelated')group.label='消息设置'
      if(fault==='sensitive')group.label='配送支付'
      if(fault==='duplicate')b.label=' 快递 '
      if(fault==='two')b.value='1'
      if(fault==='none')a.value='0'
      if(fault==='focus')a.focus=true
      if(fault==='child')f.nodes.push({...b,role:'Button',ref:'@e7788',parent:b.ref})
      if(fault==='sibling')f.nodes.push({...group,ref:'@e7788',label:'其他'})
      if(fault==='wrong-parent')group.parent=f.nodes[1].ref
      if(fault==='extra')f.nodes.push({...b,role:'Button',ref:'@e7788',parent:group.ref})
      if(fault==='interactive')group.can=['press']
      if(fault==='subject')f.nodes[2].value='订单 B'
    }}).run()
    assert.equal(result.state,'unverified',fault)
    assert.equal(result.unknown,1)
    assert.deepEqual(state.operations,[['press','显示配送']])
  }
})

test('an unrequested reveal cannot authorize a later field or silently change a default at final read',async()=>{
  const chained=await mixed({mode:'local',text:'在 SkydiveBench 中，开启「显示配送」，分类填成「蓝组」',modify:focusFixture}).run()
  assert.equal(chained.result.reason,'tree_changed')
  assert.deepEqual(chained.state.operations,[['press','显示配送']])
  let reads=0
  const late=await mixed({mode:'local',text:onlyToggle,modify(f,s){
    focusFixture(f,s)
    if(s.opened&&++reads>2)for(const n of f.nodes)if(n.role==='RadioButton')n.value=n.value==='1'?'0':'1'
  }}).run()
  assert.equal(late.result.state,'paused')
  assert.equal(late.result.reason,'tree_changed')
  assert.equal(reads,3)
  assert.deepEqual(late.state.operations,[['press','显示配送']])
})

test('a delayed requested group gets one extra observation, never another press or unrelated change',async()=>{
  for(const fault of ['none','drift','duplicate','focus','timeout']){
    let after=0
    const {result,state}=await mixed({mode:'local',modify(f,s){
      focusFixture(f,s)
      if(s.operations.at(-1)?.[1]!=='显示配送')return
      if(++after<=2||fault==='timeout'){
        f.nodes=f.nodes.filter(n=>!n.role.startsWith('Radio'))
        return
      }
      const option=f.nodes.find(n=>n.label==='自提')
      if(fault==='drift')f.nodes[2].value='订单 B'
      if(fault==='duplicate')f.nodes.push({...option,ref:'@e9999'})
      if(fault==='focus')option.focus=true
    }}).run()
    assert.equal(result.state,fault==='none'?'verified':'paused',fault)
    assert.equal(result.unknown,0)
    assert.deepEqual(state.operations.map(x=>x[1]),fault==='none'?['分类','显示配送','自提']:['分类','显示配送'])
    if(fault!=='none')assert.equal(after,3)
  }
})

test('same goal, different initial states, independent receiver and fresh aliases',async()=>{
  for(const [opts,calls,writes] of [[{},2,3],[{opened:true},1,2],[{opened:true,pick:true,value:'蓝组'},0,0]]){
    const {result,state,payloads,offered}=await mixed(opts).run()
    assert.equal(offered,'autonomous')
    assert.equal(result.state,'verified',JSON.stringify(result))
    assert.equal(payloads.length,calls)
    assert.equal(state.operations.length,writes)
    assert.equal(state.pick,true);assert.equal(state.values[0],'蓝组')
    assert.doesNotMatch(JSON.stringify(payloads),/蓝组|订单|@e|SkydiveBench/)
    if(calls===2){
      assert.doesNotMatch(payloads[0].messages[0].content,/RadioButton/)
      assert.doesNotMatch(payloads[1].messages[0].content,/e1_/)
    }
  }
})
test('shadow has no writable connection, batch forbids bad tails, pauses, future refs, arbitrary values',async()=>{
  for(const options of [{mode:'shadow'},{disabled:true},{mixed:true},{opened:true,duplicate:true},
    {script:v=>[...decide(v).slice(0,-1),{op:'pause',reason:'blocked'}]},
    {script:v=>[...decide(v),'bad\n']},{script:v=>[{...decide(v)[0],value:'evil'},...decide(v).slice(1)]},
    {script:v=>[{...decide(v)[0],at:'e2_1'},...decide(v).slice(1)]}]){
    const {state,result}=await mixed(options).run()
    assert.equal(result.state,'paused')
    assert.equal(state.operations.length,0)
    if(options.mode==='shadow')assert.ok(state.access.every(w=>!w))
  }
})
test('an unexpected transition, lost ack or ambiguous new group ends writes',async()=>{
  for(const options of [{change:s=>s.subject='订单 B'},{lost:true},{duplicate:true}]){
    const {result,state}=await mixed(options).run()
    assert.equal(state.operations.length,2)
    assert.equal(result.state,'unverified',JSON.stringify(result))
    assert.equal(result.unknown,1)
    assert.equal(state.pick,false)
  }
})

test('missing control roles and a missing new generation of options cannot grant a blind press',async()=>{
  const stripped=await mixed({modify(f){
    for(const n of f.nodes)if(n.role==='CheckBox')n.role='Unknown'
  }}).run()
  assert.equal(stripped.state.operations.length,0)
  assert.equal(stripped.payloads.length,0)
  const lost=await mixed({modify(f){
    f.nodes=f.nodes.filter(n=>!['RadioGroup','RadioButton'].includes(n.role))
  }}).run()
  assert.equal(lost.state.pick,false)
  assert.equal(lost.state.operations.length,2)
  assert.notEqual(lost.result.state,'verified')
})

test('partial refresh needs a real dependency and only the new generation can finish',async()=>{
  const ok=await mixed({script:v=>v.epoch===1?decide(v).slice(1):decide(v)}).run()
  assert.equal(ok.result.state,'verified')
  assert.deepEqual(ok.state.operations.map(([,label])=>label),['显示配送','分类','自提'])
  const bad=await mixed({script:v=>[decide(v)[0],{op:'refresh'}]}).run()
  assert.equal(bad.result.reason,'invalid_terminal')
  assert.deepEqual(bad.state.operations,[])
})

test('an ambiguous or disabled checkbox blocks an alternative raw step for this request',async()=>{
  const {flow,state}=mixed({disabled:true})
  const c=client(flow,form,{ctx:model().ctx,userText:mixedText})
  try{
    await c.call('observe')
    assert.equal(c.view.pause,'unsupported_state')
    const ref=c.view.controls.find(n=>n.role==='TextField'&&n.label==='分类').ref
    const r=await c.call('act',{action:{action:'setText',ref,text:'蓝组'}})
    assert.equal(r.reason,'unsupported_state')
    assert.equal(state.operations.length,0)
  }finally{await flow.stop()}
})

test('shadow blocks a followup raw write after a read-only plan',async()=>{
  const {flow,state}=mixed({mode:'shadow'})
  const c=client(flow,form,{ctx:model({chunks:(_,v)=>decide(v).map(line=>JSON.stringify(line)+'\n')}).ctx,userText:mixedText})
  try{
    await c.call('observe')
    assert.equal((await c.call('run',{mode:'autonomous'})).reason,'shadow_only')
    assert.equal(flow.readOnly,true)
    await c.call('observe',{vision:true})
    assert.ok(state.access.every(w=>!w))
    assert.deepEqual(state.operations,[])
  }finally{await flow.stop()}
})

test('the last mixed action has one independent readback and a distinct final check',async()=>{
  for(const change of [false,true]){
    let after=0
    const {result,state,events}=await mixed({opened:true,value:'蓝组',modify(f,s){
      if(s.pick&&++after===3&&change)f.nodes.find(n=>n.label==='分类').value='外部修改'
    }}).run()
    assert.equal(state.operations.length,1)
    assert.equal(after,3) // delivery response, independent observation, final check
    assert.equal(events.filter(e=>e.name==='observeReady').length,5)
    assert.equal(result.state,change?'paused':'verified',result.reason)
  }
})

test('a group appearing at the final read must survive another independent read',async()=>{
  for(const fault of [false,true]){
    let seen=0
    const {result,state}=await mixed({mode:'local',text:onlyToggle,modify(f,s){
      focusFixture(f,s)
      if(!s.opened)return
      if(++seen<=2)f.nodes=f.nodes.filter(n=>!n.role.startsWith('Radio'))
      if(fault&&seen===4)f.nodes.find(n=>n.role==='RadioButton').focus=true
    }}).run()
    assert.equal(result.state,fault?'paused':'verified',result.reason)
    assert.deepEqual(state.operations,[['press','显示配送']])
    assert.equal(seen,4)
  }
})

test('one batch action without its terminal line is incomplete and cannot be dispatched',async()=>{
  const {result,state,payloads}=await mixed({text:onlyToggle,script:view=>decide(view).slice(0,1)}).run()
  assert.match(payloads[0].systemPrompt,/TWO JSON lines/)
  assert.equal(result.reason,'incomplete_stream')
  assert.deepEqual(state.operations,[])
})
