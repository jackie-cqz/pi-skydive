import assert from 'node:assert/strict'
import {receiver,client} from './native.mjs'
import {createFlow} from '../../core/flow.mjs'
import {Fault} from '../../core/policy.mjs'
import {openDaily,build} from '../../drivers/daily.mjs'
import {runningApp} from '../../drivers/applications.mjs'
import {verifiedProfile} from '../../drivers/profiles.mjs'
import {configFor} from './fixture.mjs'

assert.equal(process.argv[2],'--native','Requires the signed, local test receiver')
const form=await receiver(2)
try{
  for(const mode of ['switch','confirmed','lost']){
    await form.read('reset','reset')
    const api={runningApp,verifiedProfile,openDaily:async opts=>{
      const worker=await openDaily(opts)
      const invoke=worker.invoke
      worker.invoke=async(...args)=>{
        const value=await invoke(...args)
        if(mode==='lost'&&args[0]==='act_ui')throw new Fault('lost_ack')
        return value
      }
      return worker
    }}
    const flow=createFlow(api,{config:configFor('B')})
    const c=client(flow,form,{userText:'提交测试表单'})
    try{
      const observe=async()=>{
        const result=await c.call('observe')
        assert.equal(result.state,'observed',JSON.stringify(result))
        return c.view.controls.find(n=>n.role==='Button'&&n.label==='提交').ref
      }
      const ref=await observe()
      if(mode==='switch')await form.read('switched','switch')
      const result=await c.call('act',{action:{action:'press',ref}})
      const status=await form.read('status','status')
      assert.equal(status.count,mode==='switch'?0:1)
      if(mode==='switch'){
        assert.equal(result.reason,'subject_changed')
        assert.equal(result.attempts,0)
      }else{
        assert.equal(result.state,mode==='lost'?'unverified':'verified',JSON.stringify(result))
        assert.equal(result.unknown??0,mode==='lost'?1:0)
        await flow.reset()
        const fresh=await observe()
        const retry=await c.call('act',{action:{action:'click',ref:fresh}})
        assert.equal(retry.reason,'duplicate_effect',JSON.stringify(retry))
        assert.equal(retry.attempts,0)
        assert.equal((await form.read('status','status')).count,1)
      }
      console.log(JSON.stringify({build:build.slice(0,12),mode,attempts:result.attempts,state:result.state,unknown:result.unknown??0,
        received:status.count,retryWrites:0}))
    }finally{await flow.stop()}
  }
}finally{await form.close()}
