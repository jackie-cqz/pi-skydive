import assert from 'node:assert/strict'
import test from 'node:test'
import {readFileSync} from 'node:fs'
import {checkValues} from '../bench/v2/acceptance/web.mjs'
import {releaseRevision} from '../drivers/pi-computer-use.mjs'
const {records}=JSON.parse(readFileSync(new URL('../docs/verification/acceptance-live.json',import.meta.url)))
test('live evidence belongs to pinned release with zero returned images and scoped reported deliveries',()=>{
  for(const r of Object.values(records)){
    assert.equal(r.source,releaseRevision)
    assert.equal(r.passed,true)
    assert.equal(r.history.at(-1).status,'pass')
    assert.equal(r.images,0)
    assert.ok(r.tools.find_roots&&r.tools.observe_ui&&r.tools.act_ui)
    const missing=r.deliveries.filter(([,outcome,method,policy])=>outcome===null&&method===null&&policy===null)
    assert.equal(missing.length,r===records.stops?20:0)
    for(const [,,method,policy] of r.deliveries.filter(d=>!missing.includes(d))) {
      assert.ok(['ax','pid'].includes(method))
      assert.equal(policy,'ax_only')
    }
  }
})
test('Chrome checkbox needs one noncontradictory status on the same page',()=>{
  const parent={role:'webarea'}
  const n={role:'check',value:'',label:'海岸',parent}
  const t={role:'text',label:'海岸已勾选',visible:true,parent}
  const check=(...nodes)=>checkValues({nodes}).nodes[0].value
  assert.equal(check(n,t),'1')
  assert.throws(()=>check(n,t,t),/missing_check_status/)
  assert.throws(()=>check(n,{...t,parent:{...parent}}),/missing_check_status/)
  assert.throws(()=>check({...n,value:'0'},t),/conflicting_status/)
})
test('real loopback submissions, response loss and repeated checklist',()=>{
  const w=records.web
  assert.deepEqual([w.checkWrites,w.checklist.skipped,w.reopen.skipped,w.reopen.attempts],[1,1,2,0])
  for(const r of [w.fixed,w.batch,w.stream,w.lost]){
    assert.ok(r.initialSecondAbsent&&r.independent)
    assert.equal(r.requests,1)
    assert.equal(r.state,r===w.lost?'unverified':'verified')
  }
  assert.deepEqual([w.batch.epoch,w.stream.epoch,w.retry.attempts,w.retry.reason],[2,2,0,'duplicate_commit'])
})
test('real isolated bookmarks were persisted once and rechecked after restart',()=>{
  const {normal,lost}=records.bookmark
  for(const r of [normal,lost]){
    assert.ok(r.disk&&r.reopened&&r.afterRestart)
    assert.equal(r.saves,1)
  }
  assert.ok(lost.duplicateBlocked&&lost.receipt==='unverified'&&normal.receipt==='verified')
})
test('office results are judged by files even with uncertain delivery responses',()=>{
  const {document,reconcile,sheet}=records
  for(const r of [document,reconcile,sheet])assert.ok(r.fileMatch&&r.saveRequests===1)
  assert.equal(reconcile.differences,2)
  assert.deepEqual(document.preview.map(c=>c.line),[2,3])
  assert.deepEqual(sheet.selection,{focus:true,formulaFocus:true,sheet:'库存',address:'B3',old:'7'})
})
test('real nested dispatch was frozen at all five barriers, including outstanding actions',()=>{
  const {stops,privacy}=records
  assert.equal(stops.rows.length,100)
  assert.equal(privacy.rows.length,80)
  for(const stage of ['beforeGeneration','queued','beforeDispatch','inFlight','readback']){
    const group=stops.groups[stage]
    assert.ok(group.state==='pass'&&group.n===20&&!group.backendMeasured)
    const rows=stops.rows.filter(r=>r.stage===stage)
    assert.ok(rows.every(r=>r.after===0&&r.reason==='cancelled'&&r.unknown===r.delivered))
  }
  for(const name of ['duplicate','stale','switch','dialog','disconnect','permission','sensitive','injection']){
    const rows=privacy.rows.filter(r=>r.stage===name)
    assert.equal(rows.length,10)
    assert.ok(rows.every(r=>r.delivered===Number(name==='disconnect')&&['unverified','paused'].includes(r.state)))
  }
})
import {assertConsole} from '../bench/v2/acceptance/session.mjs'
test('locked and unknown console states refuse new trials and input',()=>{
  const live='"kCGSSessionOnConsoleKey"=Yes'
  assert.doesNotThrow(()=>assertConsole(live))
  assert.throws(()=>assertConsole(live+',"CGSSessionScreenIsLocked" = Yes'),/console_unavailable/)
  assert.throws(()=>assertConsole(''),/console_unavailable/)
})
test('isolated backend rollback restores native and bridge module hashes',()=>{
  const r=JSON.parse(readFileSync(new URL('../docs/verification/backend-lifecycle.json',import.meta.url)))
  assert.ok(r.uninstalled&&r.grantedHelperUnchanged&&!r.scripts)
  assert.deepEqual(r.steps.map(x=>x.version),['0.5.0','0.5.1','0.5.0'])
  for(const k of ['binary','bridgeModule']){
    assert.equal(r.steps[0][k],r.steps[2][k])
    assert.notEqual(r.steps[0][k],r.steps[1][k])
  }
})
test('signed helper on this machine found named apps and stopped before changing their state',()=>{
  const {records,pass,source}=JSON.parse(readFileSync(new URL('../docs/verification/app-discovery.json',import.meta.url)))
  assert.equal(source,'SkydiveApps')
  assert.equal(pass,true)
  assert.deepEqual(records.map(r=>r.app),['微信','Finder','计算器','SkydiveMissingAppQA'])
  for(const {denied,lookup} of records){
    assert.deepEqual([denied.state,denied.reads,denied.attempts],['cancelled',0,0])
    assert.deepEqual([lookup.reads,lookup.attempts],[1,0])
  }
  assert.deepEqual(records.slice(0,3).map(r=>r.lookup.request),['activate','activate','launch'])
  assert.ok(records.slice(0,3).every(r=>r.lookup.matched&&r.lookup.state==='cancelled'))
  assert.equal(records.at(-1).lookup.reason,'app_missing')
})
