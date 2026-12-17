// Consolidate numerical evidence without copying a TUI transcript, window
// contents, native references, field values or machine-specific paths.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {build,pinned} from '../../drivers/daily.mjs'
import {compareCheck,resourceCheck,streamCheck} from './check.mjs'
import {report} from './report.mjs'

const dir='dist/v3'
const read=name=>readFileSync(join(dir,name),'utf8')
const parse=name=>JSON.parse(read(name))
const lines=name=>read(name).trim().split('\n').filter(Boolean).map(JSON.parse)
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const sum=(rows,k)=>rows.reduce((n,r)=>n+(r[k]??0),0)
function counts(rows){
  const sums=['worker','helper','hits','misses','invalidations','cleanup','ipcBytes','reads','writes',
    'dispatched','received','readbacks','unknown','outer','inner','unfinished','usageUnknown']
  const usage=['input','output','cacheRead','cacheWrite','totalTokens']
  return {n:rows.length,started:rows.filter(r=>r.started).length,success:rows.filter(r=>r.ok).length,
    unordered:rows.filter(r=>!r.ordered).length,
    ...Object.fromEntries(sums.map(k=>[k,sum(rows,k)])),
    knownTokens:Object.fromEntries(usage.map(k=>[k,sum(rows,k)])),actualCharge:null}
}
function checks(name){
  const log=read(name)
  const n=Number(/ℹ tests (\d+)/.exec(log)?.[1])
  assert.ok(n>0&&log.includes('ℹ pass '+n+'\n')&&log.includes('ℹ fail 0\n'))
  return n
}
function faults(){
  const {rows,...summary}=parse('final-faults.json')
  const summarize=rows=>{
    const values=rows.map(r=>r.cleanupMs).filter(Number.isFinite).sort((x,y)=>x-y)
    const p=q=>values.length?Number(values[Math.ceil(q*values.length)-1].toFixed(3)):null
    return {n:rows.length,unknown:sum(rows,'unknown'),timed:values.length,p50:p(.5),p95:p(.95),max:p(1)}
  }
  return {...summary,stopped:summarize(rows.filter(r=>r.kind==='stop')),failed:summarize(rows.filter(r=>r.kind==='fault')),
    scenarios:Object.fromEntries([...new Set(rows.map(r=>r.scenario))].map(k=>[k,summarize(rows.filter(r=>r.scenario===k))]))}
}

const [paid,slow,soak,...additional]=process.argv.slice(2)
assert.ok(paid&&slow&&soak,'Use filenames within dist/v3: paid.jsonl slow.jsonl soak.jsonl [extra-paid.jsonl ...]')
const trials=[paid,...additional].flatMap(lines),stream=lines(slow),resources=lines(soak)
const receipts=lines('receipts.jsonl'),orphan=parse('orphan.json')
const [armed,locked]=lines('console_unavailable.jsonl')
assert.ok(armed.ready&&armed.build===build.slice(0,12)&&locked.fault==='console_unavailable'&&locked.closed&&locked.writes===0)
const acceptance=name=>JSON.parse(readFileSync('dist/acceptance/flow-'+name+'.json','utf8'))
const pair=acceptance('pair'),reopen=acceptance('reopen'),canvas=acceptance('canvas')
for(const trial of [pair,reopen]){
  assert.ok(trial.reloaded&&trial.done&&trial.prompts.length===0&&trial.calls.every(x=>x.ok))
  assert.ok(trial.results.every(r=>r.build===build.slice(0,12)&&r.payload===false))
  assert.equal(trial.results.at(-1).state,'verified')
}
assert.ok(pair.randomValueMatched&&pair.sourceUnchanged&&pair.clicks===0&&reopen.receiverVerified)
assert.ok(canvas.ocr&&canvas.changedTargetBlocked&&canvas.events.length===6&&canvas.events.every(r=>r.received&&r.attempts===1))
for(const row of [...trials,...stream,...resources.filter(r=>r.index!=null),...receipts,orphan])
  assert.equal(row.build,build.slice(0,12),'Cannot combine builds')
const data=report(trials),regular=data.rows.filter(r=>r.index>0)
const primary=report(lines(paid))
const files=[paid,slow,soak,...additional,'receipts.jsonl','orphan.json','console_unavailable.jsonl','final-faults.json','final-replay-e.json','legacy-replay.json']
const previous=['pilot','explore','series','series2'].map(name=>{
  const trial=report(lines(name+'.jsonl'))
  return {name,builds:trial.builds,...counts(trial.rows),failures:trial.failures}
})
const evidence={
  build,pinned,node:process.version,pi:'1.4.0',model:'deepseek/deepseek-v4-flash',thinking:false,
  system:hash('native/.build/system/SkydiveApps'),vision:hash('native/.build/vision/VisualProbe'),
  sample:hash(dir+'/SkydiveBench.app/Contents/MacOS/SkydiveBench'),
  scope:hash(dir+'/SkydiveScope.app/Contents/MacOS/SkydiveScope'),
  inputs:Object.fromEntries(files.map(name=>[name,hash(join(dir,name))])),
  tests:{baseline:checks('baseline/npm-test.log'),current:checks('final-tests.log'),v2:checks('final-v2.log'),leaseRun:checks('final-new.log')},
  legacy:parse('legacy-replay.json'),segments:parse('final-replay-e.json').rows.filter(r=>r.segments===2),
  faults:faults(),receipts,orphan,locked,revocation:'simulation-only',slow:streamCheck(stream),resources:resourceCheck(resources),
  dynamic:stream.filter(r=>['dynamic','duplicate'].includes(r.group)).map(({group,state,reason,rounds,attempts,verified,receiverCount})=>
    ({group,state,reason,rounds,attempts,verified,receiverCount})),
  compatibility:{pair:{sourceUnchanged:pair.sourceUnchanged,matched:pair.randomValueMatched,attempts:sum(pair.results,'attempts')},
    reopen:{restores:reopen.events.filter(x=>x==='reopened').length,verified:reopen.receiverVerified},
    canvas:{ocr:canvas.ocr,changedTargetBlocked:canvas.changedTargetBlocked,received:canvas.events.map(r=>r.action)}},
  paid:{preheat:counts(data.rows.filter(r=>r.index===0)),measured:counts(regular),overall:counts(data.rows),
    primary:{measured:counts(primary.rows.filter(r=>r.index>0)),pairedFour:primary.pairs.AD4},
    supplement:counts(data.rows.slice(primary.rows.length)),
    byMode:Object.fromEntries(Array.from('ABCD',g=>[g,counts(regular.filter(r=>r.group===g))])),
    exploratory:compareCheck(data),release:compareCheck(data,30),
    failures:data.failures,groups:data.groups,pairs:data.pairs},
  previous
}
// One line per distribution makes revisions readable without thousands of
// separate lines for individual bootstrap bounds.
const json=JSON.stringify(evidence,null,2).replace(/\{\s*"n": \d+,\s*"p50":[^{}]*\}/g,s=>JSON.stringify(JSON.parse(s)))
assert.doesNotMatch(json,/VAL-|@e\d|data:image|\/Users\/|SkydiveBench [a-f0-9]{16}/)
console.log(json)
