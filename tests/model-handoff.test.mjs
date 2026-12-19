import test from 'node:test'
import assert from 'node:assert/strict'
import {planner} from '../core/intent-stream.mjs'
import {prepare} from '../core/surface.mjs'
import {createFlow} from '../core/flow.mjs'
import {fixture,form,labels,model,request,values} from '../bench/v3/fixture.mjs'
import {decide,mixed,mixedText} from '../bench/v3/mixed.mjs'
import {client} from '../bench/v3/native.mjs'

test('DeepSeek sends an API-specific stop sequence, including for a single visual line',()=>{
  for(const [provider,id,api,key] of [
    ['gateway','deepseek-v4-flash','anthropic-messages','stop_sequences'],
    ['gateway','deepseek-v4-flash','openai-completions','stop'],
    ['deepseek','deepseek-v4-flash','openai-completions','stop'],
    ['gateway','deepseek-v4-flash','openai-responses'],
    ['gateway','another-model','anthropic-messages']
  ])for(const single of [false,true]){
    const m={provider,id,api},ctx={model:m,modelRegistry:{streamSimple:(_,prompt,options)=>({prompt,options})}}
    const {prompt,options}=planner(ctx,m,{},new AbortController().signal,undefined,undefined,single)
    assert.equal(prompt.systemPrompt.includes('<END>'),!!key)
    if(!key){assert.equal(options.onPayload,undefined);continue}
    const p=options.onPayload({max_tokens:900})
    assert.deepEqual(p[key],['<END>'])
    assert.equal(p.max_tokens,900)
    assert.equal(!!p.thinking,provider==='deepseek')
    if(key==='stop_sequences')assert.equal(p.stop,undefined)
  }
})

test('manual writes reject either duplicate even if only one is enabled or focused',()=>{
  for(const action of ['setText','typeText'])for(const ref of ['@e1','@e2']){
    const nodes=['分类',' 分类 '].map((label,i)=>({ref:'@e'+(i+1),role:'TextField',label,
      can:['setText','typeText'],focus:ref==='@e'+(i+1)}))
    const other=nodes.find(n=>!n.focus)
    for(const disabled of [false,true]){
      if(disabled){other.disabled=true;other.can=[]}
      assert.throws(()=>prepare({nodes},{action,ref,text:'blue'}),/ambiguous_target/)
    }
  }
})

test('an ambiguous goal pauses the entire offered form before writing an unrelated unique field',async()=>{
  const {api,state}=fixture(2)
  state.duplicate=true
  const flow=createFlow(api,{config:{plan:'auto',autonomous:'batch',reuse:'turn'}})
  const c=client(flow,form,{userText:request(2),ctx:model().ctx})
  try{
    await c.call('observe')
    assert.equal(c.view.pause,'ambiguous_target')
    assert.equal(c.view.nextRun,undefined)
    const ref=c.view.controls.find(n=>n.label===labels[0]).ref
    assert.equal((await c.call('act',{action:{action:'setText',ref,text:values[0]}})).reason,'ambiguous_target')
    assert.deepEqual(state.writes,[])
  }finally{await flow.stop()}
})

async function runWithReport(flow,ctx,userText){
  const signal=AbortSignal.timeout(3000)
  const c=client(flow,form,{userText,ctx})
  await c.call('observe')
  const raw=c.view.nextRun
  const result=await flow.run({raw,id:'result',signal,ctx,userText})
  const message={role:'toolResult',toolName:'dive_task',toolCallId:'result',...result}
  const read=()=>flow.context([message])?.messages[0].content[0].text
  const text=read()
  assert.doesNotMatch(JSON.stringify(result),/蓝组|配送|分类|VAL-/)
  assert.doesNotMatch(text,/蓝组|VAL-/)
  await flow.reset()
  assert.equal(read(),undefined)
  return {text,...result.details}
}

test('a missing newline never writes or attributes previously satisfied controls to new writes',async()=>{
  const {flow,state}=mixed({opened:true,pick:true})
  try{
    const {ctx}=model({chunks:(_,v)=>[decide(v).map(n=>JSON.stringify(n)).join('\n')]})
    const r=await runWithReport(flow,ctx,mixedText)
    assert.equal(r.reason,'missing_final_lf')
    assert.equal(r.verified,2)
    assert.deepEqual(state.operations,[])
    assert.match(r.text,/"分类","未执行"/)
    assert.match(r.text,/"显示配送","已满足，未写入"/)
    assert.match(r.text,/"配送方式","已满足，未写入"/)
  }finally{await flow.stop()}
})

test('a lost acknowledgement reports exactly which write is uncertain',async()=>{
  const {flow}=mixed({lost:true,mode:'local'})
  try{
    const r=await runWithReport(flow,undefined,mixedText)
    assert.equal(r.state,'unverified')
    assert.match(r.text,/"分类","写后已核验"/)
    assert.match(r.text,/"显示配送","已尝试，未确认"/)
    assert.match(r.text,/"配送方式","未执行"/)
  }finally{await flow.stop()}
})

test('direct receipts distinguish skipped fields and a confirmed write without retaining labels',async()=>{
  const {api,state}=fixture(2)
  state.values[0]=values[0]
  const flow=createFlow(api,{config:{plan:'auto',reuse:'turn'}})
  try{
    const r=await runWithReport(flow,undefined,request(2))
    assert.equal(r.state,'verified')
    assert.ok(r.text.includes(JSON.stringify([labels[0],'已满足，未写入'])))
    assert.ok(r.text.includes(JSON.stringify([labels[1],'写后已核验'])))
  }finally{await flow.stop()}
})

test('the order of the user request survives an alternate terminal verification phrase',async()=>{
  const {state,api}=fixture(2)
  api.verifiedProfile=async()=>undefined
  const flow=createFlow(api,{config:{plan:'auto',reuse:'turn'}})
  const userText='请在 SkydiveBench 里把'+labels[1]+'改为「乙」，'+labels[0]+'改为「甲」，检查无误就停。'
  try{
    const c=client(flow,form,{userText})
    await c.call('observe')
    assert.equal(c.view.nextRun.mode,'direct')
    assert.equal((await c.call('run',c.view.nextRun)).state,'verified')
    assert.deepEqual(state.writes.map(x=>x.j),[1,0])
    assert.deepEqual(state.values,['甲','乙'])
  }finally{await flow.stop()}
})

test('ambiguous editing shortcuts do not change either field, labels on non-editors do not compete',()=>{
  const active={ref:'@e1',role:'TextField',label:'Ｔｅａｍ',focus:true,can:['typeText','setText']}
  const other={ref:'@e2',role:'TextField',label:' team ',can:['setText']}
  const frame={nodes:[active,other]}
  const action={action:'keypress',ref:active.ref,keys:['cmd','v']}
  assert.throws(()=>prepare(frame,action),/ambiguous_target/)
  other.role='StaticText'
  other.can=[]
  assert.deepEqual(prepare(frame,action),action)
})

test('revealing a preselected choice never claims a radio press; no receipt crosses a user turn',async()=>{
  const {flow,state}=mixed({mode:'local',pick:true})
  try{
    const c=client(flow,form,{userText:mixedText})
    await c.call('observe')
    const result=await flow.run({id:'end',raw:c.view.nextRun,userText:mixedText,signal:AbortSignal.timeout(2500)})
    assert.equal(result.details.state,'verified')
    const msg={role:'toolResult',toolName:'dive_task',toolCallId:'end',...result}
    assert.match(flow.context([msg]).messages[0].content[0].text,/"配送方式","已满足，未写入"/)
    assert.deepEqual(state.operations.map(x=>x[1]),['分类','显示配送'])
    const other=flow.context([msg,{role:'user',content:'next'}])
    assert.doesNotMatch(JSON.stringify(other),/配送方式|蓝组/)
  }finally{await flow.stop()}
})
