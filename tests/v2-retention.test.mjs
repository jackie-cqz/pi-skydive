import {readFileSync} from 'node:fs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {redactNested,installNestedPrivacy} from '../core/nested-privacy.mjs'
import {releaseRevision} from '../drivers/pi-computer-use.mjs'
const proof=JSON.parse(readFileSync(new URL('../docs/verification/pi-retention.json',import.meta.url)))
test('retention trial checks persistence, next provider context and JSON event exposure separately',()=>{
  assert.equal(proof.pi,'1.4.0')
  assert.equal(proof.provider,'local')
  assert.equal(proof.desktop,false)
  for(const redact of [false,true])for(const [mode,persistence] of [['text',true],['text',false],['json',false]]){
    const rows=proof.trials.filter(r=>r.redact===redact&&r.mode===mode&&r.persistence===persistence)
    assert.equal(rows.length,1)
    const [r]=rows
    assert.deepEqual([r.runs,r.received,r.aliasRuns,r.modelCalls],[1,true,0,2])
    assert.deepEqual([r.direct,r.alias,r.replay],['gate','unavailable','gate'])
    assert.deepEqual(r.context,{argument:!redact,result:false})
    assert.deepEqual(r.branch,r.context)
    assert.deepEqual(r.stdout,{argument:mode==='json',result:mode==='json'})
    assert.deepEqual(r.stderr,{argument:false,result:false})
    assert.deepEqual(r.disk,{argument:Number(persistence&&!redact),result:0})
    assert.equal(r.sessionFiles,Number(persistence))
  }
})
test('large output cache can contain data outside the preview, cleared by explicit cleanup',()=>{
  assert.deepEqual(proof.cache,{revision:releaseRevision,smallCached:0,permissions:['700','600'],stored:true,preview:false,cleared:true})
})
test('redaction covers errors, arguments and unknown nested fields but preserves parent report and usage',()=>{
  const message={role:'toolResult',toolName:'dive_task',content:[{type:'text',text:'ok'}],usage:{totalTokens:8},
    nestedCalls:{complete:true,extra:'canary',calls:[{name:'act_ui',id:'parent/1',status:'error',
      durationMs:10,arguments:{text:'canary'},error:'canary',future:'canary'}]}}
  const clean=redactNested(message)
  assert.equal(clean.nestedCalls.complete,false)
  assert.equal(clean.usage.totalTokens,8)
  assert.equal(clean.content,message.content)
  assert.doesNotMatch(JSON.stringify(clean),/canary/)
  assert.equal(message.nestedCalls.complete,true)
  assert.deepEqual(redactNested(clean),clean)
  const other={...message,toolName:'another'}
  assert.equal(redactNested(other),other)
  assert.equal(redactNested({...message,nestedCalls:'canary'}).nestedCalls,undefined)
  const hooks={}
  installNestedPrivacy({on:(name,fn)=>{hooks[name]=fn}})
  assert.deepEqual(hooks.message_end({message}),{message:clean})
  assert.equal(hooks.message_end({message:other}),undefined)
  assert.deepEqual(hooks.context({messages:[other,message]}),{messages:[other,clean]})
})
