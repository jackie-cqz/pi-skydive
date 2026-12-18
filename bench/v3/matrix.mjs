import assert from 'node:assert/strict'
import {mixed} from './mixed.mjs'
import {random} from './replay.mjs'
import {fixture,form,request} from './fixture.mjs'
import {client} from './native.mjs'
import {createFlow} from '../../core/flow.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'

const rng=random(812)
const modes=['batch','stream']
const samples=[]
for(let i=0;i<30;i++){
  const opened=rng()<.5,pick=opened&&rng()<.4,value=rng()<.5?'蓝组':''
  const reverse=rng()<.5
  for(const mode of rng()<.5?modes:[...modes].reverse()){
    const {state,result,payloads}=await mixed({mode,opened,pick,value,modify(frame){
      const radios=frame.nodes.filter(n=>n.role==='RadioButton')
      if(reverse&&radios.length===2)frame.nodes.splice(-2,2,...radios.reverse())
      for(const n of frame.nodes)if(n.box)n.box[0]+=i*2
    }}).run()
    assert.equal(result.state,'verified',result.reason)
    assert.equal(state.pick,true);assert.equal(state.opened,true)
    assert.equal(state.values[0],'蓝组')
    assert.equal(state.operations.length,Number(!pick)+Number(!opened)+Number(!value))
    samples.push({i,mode,calls:payloads.length,attempts:result.attempts})
  }
}
const counters={stop:0,fault:0}
for(let i=0;i<180;i++){
  const stopping=i<100
  const mode=['batch','stream','direct'][i%3]
  let flow,atStop,issued=false
  const phase=['read','inflight','effect','begin','start'][Math.floor(i/3)%5]
  const hook=(step,s)=>{
    if(step!==phase||issued)return
    issued=true
    atStop=(s.operations??s.writes).length
    if(stopping)void flow.stop()
    else throw new Error('simulated failure')
  }
  let result,state
  if(mode==='direct'){
    const sample=fixture(2,{hook})
    state=sample.state
    flow=createFlow(sample.api,{config:{plan:'auto',reuse:'turn'}})
    const c=client(flow,form,{userText:request(2)})
    result=await c.call('observe')
    if(c.view)result=await c.call('run',{mode:'direct'})
    await flow.stop()
  }else{
    const trial=mixed({mode,hook})
    flow=trial.flow
    ;({result,state}=await trial.run())
  }
  assert.ok(issued)
  assert.notEqual(result.state,'verified')
  assert.equal((state.operations??state.writes).length,atStop)
  counters[stopping?'stop':'fault']++
}
console.log(JSON.stringify({build:fingerprint().slice(0,12),simulated:true,paired:30,...counters,samples}))
