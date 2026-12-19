// Compare an extracted 0.13.0 tree with the current router on identical inputs.
// Count executable plan offers, not mere access to an observation.
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {generalFixture} from './general-fixture.mjs'
import {families,holdout} from './general.mjs'

const base=resolve(process.argv[2])
assert.equal(JSON.parse(readFileSync(resolve(base,'package.json'))).version,'0.13.0')
const {createFlow}=await import(resolve(base,'core/flow.mjs'))
const results={}
for(const family of families){
  const groups=results[family]={}
  for(const group of ['default','auto','general']){
    let entry=0,observed=0,refused=0
    const prior=group!=='general'
    for(let index=0;index<30;index++){
      const config=group==='auto'?{reuse:'turn',plan:'auto',autonomous:'batch'}:{reuse:'turn',plan:'stream'}
      const t=generalFixture({family,index,...holdout(family,index,true),...(prior?{createFlow,config}:{})})
      try{
        if(prior){
          const id='baseline'
          const result=await t.flow.run({id,ctx:t.ctx,userText:t.userText,userEntry:'one',
            raw:{op:'observe',version:3,appHint:t.app,...(family==='media'?{vision:true}:{})}})
          const text=t.flow.context([{role:'toolResult',toolName:'dive_task',toolCallId:id,...result}])?.messages[0].content[1]?.text
          const view=text&&JSON.parse(text.slice(text.indexOf('{')))
          if(view)observed++
          if(view?.nextRun||view?.nextNavigation||view?.runMode)entry++
          if(result.details.reason)refused++
          assert.equal(t.state.history.length,0)
        }else{
          const {ok,details}=await t.run()
          if(t.state.reads)observed++
          if(ok||details.modelRequests||details.attempts)entry++
          if(!ok)refused++
        }
      }finally{await t.flow.stop()}
    }
    groups[group]={entry,observed,refused,n:30}
  }
}
console.log(JSON.stringify(results))
