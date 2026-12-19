// Isolated Pi RPC benchmark. Only synthetic frames, never the live driver.
import {generalFixture} from './general-fixture.mjs'
import {families,holdout} from './general.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'
import {appendFileSync} from 'node:fs'
import assert from 'node:assert/strict'

export default function evaluate(pi){
  if(process.env.SKY_GENERAL_TRIAL!=='--paid-deepseek')return
  pi.on('session_start',async(_,ctx)=>{
    assert.equal(ctx.model?.provider,'deepseek')
    assert.equal(ctx.model?.id,'deepseek-v4-flash')
    assert.equal(new URL(ctx.model.baseUrl).origin,'https://api.deepseek.com')
    const n=Number(process.env.SKY_COUNT)
    assert.ok(Number.isInteger(n)&&n>0&&n<=30)
    const build=fingerprint().slice(0,12)
    const work=[]
    for(let index=0;index<n;index++)for(const family of families)
      for(const mode of index%2?['stream','batch']:['batch','stream'])work.push({index,family,mode})
    async function next(){
      for(let opts;(opts=work.shift());){
        const {index,family}=opts
        const trial=generalFixture({...opts,ctx,...holdout(family,index,true)})
        try{
          const {details:d,state:s,ok}=await trial.run()
          assert.ok(!s.active&&s.peak<=1&&!s.openedItems)
          const times=name=>s.events.filter(e=>e.name===name).map(e=>e.ms)
          const first=times('receiverEffect')[0]
          const done=times('modelDone')[0]
          const row={...opts,build,ok,reason:d.reason,unknown:d.unknown,route:d.route,
            modelRequests:d.modelRequests??0,tokens:d.usage?.totalTokens,cost:d.usage?.cost?.total,
            first,verify:times('finalVerify').at(-1),overlap:done!=null&&first!=null?done-first:undefined,
            effects:s.history.length,workerStarts:s.access.length}
          appendFileSync('scores.jsonl',JSON.stringify(row)+'\n',{mode:0o600})
        }finally{await trial.flow.stop()}
      }
    }
    await Promise.all(Array.from({length:4},next))
  })
}
