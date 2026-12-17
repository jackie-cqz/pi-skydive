// Produce a compact, redacted record. Run after the local tests in README.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {build,pinned} from '../../drivers/daily.mjs'
import {settings} from '../../core/trace.mjs'

const dir=process.argv[2]??'dist/v3/next'
const read=name=>readFileSync(join(dir,name),'utf8')
const parse=name=>JSON.parse(read(name))
const lines=s=>s.trim().split('\n').map(JSON.parse)
const current=r=>assert.equal(r.build,build.slice(0,12))
const old='f88caed1d937'
const previous=[old,'extra-'+old].flatMap(name=>lines(readFileSync('dist/v3/'+name+'.jsonl','utf8')))
assert.equal(previous.length,192)
const incidents=previous.filter(r=>r.results?.some(e=>e.unknown))
const recovery=lines(read('recovery.jsonl'))
assert.equal(incidents.length,6)
assert.equal(recovery.length,6)
for(const [i,r] of recovery.entries()){
  current(r)
  const p=incidents[i]
  assert.ok(p.build===old&&p.sameWindow&&!p.visible&&p.results.at(-1).reason==='target_changed')
  assert.deepEqual([r.group,r.n,r.index,r.position],[p.group,p.count,p.index,p.order.at(-1)])
  assert.equal(p.events.filter(e=>['axWrite','axRead','receiverEffect'].includes(e.name)).at(-1).name,'receiverEffect')
  assert.deepEqual(r.effects,Array.from({length:r.n},(_,j)=>j))
  assert.deepEqual(r.events,['hidden','returned'])
  assert.ok(r.sameWindow&&r.attempts===r.n&&r.verified===r.n&&r.recovered===1&&
    r.state==='verified'&&r.unknown===0&&r.probes>=1&&r.probes<=3)
}
function trial(name,app){
  const r=parse(name+'.json')
  current(r)
  assert.ok(r.app===app&&r.correct&&r.results[0].state==='observed')
  assert.deepEqual(r.effects,[0,1])
  assert.ok(r.results.slice(1).every(x=>x.state==='verified'&&x.attempts===x.verified&&!x.unknown))
  assert.equal(r.results.reduce((sum,x)=>sum+x.attempts,0),2)
  return r
}
const browser=['chrome-cold','chrome-step','chrome'].map(name=>{
  const r=trial(name,'Google Chrome')
  return {reuse:r.reuse,operations:r.results.map(x=>x.op),workers:r.workers,hits:r.hits,effects:r.effects}
})
assert.deepEqual(browser.map(r=>[r.workers,r.hits]),[[3,0],[2,1],[2,0]])
const daily=['Google Chrome','SkydiveDraft'].map((app,i)=>{
  const r=trial(i?'draft-daily':'chrome-daily',app),last=r.results.at(-1)
  assert.ok(r.status==='done'&&r.reloaded&&r.answered&&!r.denied&&r.calls.every(c=>c.ok))
  assert.deepEqual(r.calls.map(c=>c.op),['observe','run'])
  assert.ok(r.mode==='stream'&&last.rounds===1&&last.unknown===0&&last.peakQueue<=1)
  assert.equal(last.recovered??0,i)
  if(i)assert.ok(r.returned)
  return {app,reloaded:r.reloaded,operations:r.calls.map(c=>c.op),mode:r.mode,answered:r.answered,
    attempts:last.attempts,verified:last.verified,recovered:last.recovered??0,unknown:last.unknown,
    effects:r.effects,outerTokens:r.usage.map(m=>m.totalTokens),innerTokens:last.usage?.totalTokens??null,actualCharge:null}
})
function passes(name){
  const data=read(name)
  assert.doesNotMatch(data,/ℹ (fail|cancelled|skipped) [1-9]/)
  const counts=[...data.matchAll(/ℹ tests (\d+)\nℹ suites \d+\nℹ pass (\d+)/g)]
  return counts.map(([,n,p])=>{assert.equal(n,p);return Number(n)})
}
const [all]=passes('tests.log'),[v3,v2]=passes('compat.log')
assert.ok(all&&v3&&v2&&read('compat.log').includes('PASS isolated V3 run schema'))
const replay=parse('replay.json').rows
assert.ok(replay.length===22&&replay.every(r=>r.verified===r.count&&r.peak===1))
const {stop,fault,postStopDispatch,lateContamination,rows}=parse('faults.json')
assert.deepEqual([stop,fault,rows.length,postStopDispatch,lateContamination],[100,80,180,0,0])
console.log(JSON.stringify({build,pinned,defaults:settings({}),previous:old,recovery,browser,daily,
  tests:{all,v3,v2,replay:replay.length,stop,fault,postStopDispatch,lateContamination}},null,2))
