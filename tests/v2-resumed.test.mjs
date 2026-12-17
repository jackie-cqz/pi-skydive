import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {releaseRevision} from '../drivers/pi-computer-use.mjs'
const raw=readFileSync(new URL('../docs/verification/acceptance-resumed.json',import.meta.url),'utf8')
const {records,terminal,modelCalls}=JSON.parse(raw)

test('resumed trials contain no screen payload, file paths or canary and identify the local source',()=>{
  assert.equal(modelCalls,0)
  assert.equal(Object.keys(records).length,10)
  assert.doesNotMatch(raw,/data:image|Canary-|\/Users\/|\/private\/|[a-zA-Z0-9+/=]{128,}/)
  for(const r of Object.values(records)){
    assert.equal(r.source,releaseRevision)
    assert.equal(r.passed,true)
    assert.equal(r.history.at(-1).status,'pass')
  }
})
test('Finder starts empty and verifies exactly one selection without clicking twice',()=>{
  const {duplicate:a,unique:b}=records.finder
  assert.ok([a,b].every(r=>r.initial===0&&r.finderIdVerified&&r.closed&&r.results===r.indexed))
  assert.deepEqual([a.results,a.selections,a.state],[2,0,'ambiguous'])
  assert.deepEqual([b.results,b.selections,b.stable,b.delivery,b.state],[1,1,true,'pid_down','verified'])
})
test('real canary was read back and the live branch, output and scanned files were clean',()=>{
  const r=records.retention
  assert.equal(Object.keys(r.tools).length,8)
  assert.ok(r.directBlocked&&r.inspect&&r.expand&&r.search&&r.read&&r.ready&&r.sample)
  assert.equal(r.markerInLiveBranch,false)
  assert.ok(r.audit.files>0)
  assert.deepEqual([r.audit.stdout,r.audit.stderr,r.audit.matches,r.audit.images],[false,false,0,0])
})
test('background editor stayed unchanged during the three independently verified AX actions',()=>{
  const r=records.background
  assert.ok(r.target&&r.monitor.samples>=50)
  assert.deepEqual(r.monitor.changes,[])
  assert.deepEqual(r.deliveries.map(d=>d[0]),['setText','setText','press'])
  assert.ok(r.deliveries.every(d=>d[1]==='worked'&&d[2]==='ax'&&d[3]==='ax_only'))
})
test('declined and cancelled drafts have no output, including a missing post-action frame',()=>{
  const r=records.voice
  assert.ok(r.declined&&r.images===0)
  for(const row of [r.hostCancel,r.buttonCancel])assert.ok(row.panel&&row.exit===0&&row.bytes===0)
  if(r.buttonCancel.noPostFrame)assert.equal(r.closedPanelReceipt,true)
})
test('local screen-only capture recognized both sizes and rejected pre-resize geometry',()=>{
  const r=records.vision
  assert.deepEqual(r.policy,{capture:true,send:false,ocr:true,retain:false})
  assert.equal(new Set(r.frames.map(f=>f.width)).size,2)
  assert.ok(r.frames.every(f=>f.recognized&&f.markers===2&&f.guide&&f.scale>0))
  assert.ok(r.resizeRejected&&r.moveRejected&&r.coverRejected&&r.minimized&&r.restored)
})
test('real signed application showed, became active and launched from stopped state',()=>{
  const r=records.lifecycle
  assert.deepEqual(r.afterShow,{hidden:false,active:true})
  for(const a of [r.launch,r.unhide]){
    assert.ok(!a.simulated&&a.state==='app_active'&&a.attempts>0&&a.verified===a.attempts&&a.unknown===0)
  }
})
test('foreground and Pi tool trials are separate and failed PID actions remain visible',()=>{
  const {canvas:c,pointer:p}=records
  for(const r of [c,p]){
    assert.ok(r.images>=r.events.length&&r.events.every(e=>e.ok))
    assert.equal(r.geometry.scale,r.geometry.reported.scale)
    assert.equal(r.geometry.reported.space,'window-relative-screenshot-pixels')
    assert.equal(r.geometry.width,r.geometry.reported.width)
    assert.equal(r.geometry.height,r.geometry.reported.height)
  }
  assert.deepEqual(c.events.map(e=>e.action),['click','moveMouse','setText','keypress'])
  assert.equal(c.edit.length,5)
  assert.equal(c.deliveries[0][2],'hid')
  assert.deepEqual(p.events.map(e=>e.action),['moveMouse','drag','scroll'])
  assert.ok(p.native.every(row=>row[2]==='hid')&&!p.tools.act_ui)
  for(const action of ['drag','scroll','typeText'])assert.ok(c.history.some(h=>h.failed?.includes(action)))
})
test('PID typing, AX multiline replacement and keyboard selection match the local editor',()=>{
  const r=records.editing
  assert.deepEqual([r.digits,r.lines,r.selection],[true,true,1])
  assert.deepEqual(r.deliveries.map(d=>d[2]),['pid','ax','pid'])
  assert.ok(r.deliveries.every(d=>d[3]==='ax_only'))
})
test('the panel stops the host once on button and EOF, never on ordinary close',()=>{
  const r=records.panel
  assert.equal(r.cleanClose,true)
  for(const row of [r.button,r.eof])assert.deepEqual(row,{code:0,cancelled:1,aborted:true,sequence:true})
})

test('Pi interactive host rechecked successful form and three safe stops on fresh processes',()=>{
  for(const [scenario,state,reason] of [['normal','verified',null],['duplicate','paused','ambiguous'],
    ['changed','paused','prior_changed'],['cancel','cancelled','cancelled']]){
    const x=terminal[scenario]
    const success=scenario==='normal'
    assert.deepEqual([x.state,x.reason,x.unknown,x.writes,x.clicks],[state,reason,0,success?3:1,success?1:0])
  }
})
