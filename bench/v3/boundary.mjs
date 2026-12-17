// Optional manual adversarial test. Never lock the console or mutate a TCC
// grant from code. Keep an actual read-only leased worker on a synthetic app.
import assert from 'node:assert/strict'
import {setTimeout as sleep} from 'node:timers/promises'
import {createManager} from '../../drivers/lease.mjs'
import {build,pinned,openDaily} from '../../drivers/daily.mjs'
import {releaseRevision} from '../../drivers/pi-computer-use.mjs'
import {runningApp} from '../../drivers/applications.mjs'
import {digest,flowRoots} from '../../core/surface.mjs'
import {receiver} from './native.mjs'

const expected=process.argv[3]
assert.ok(process.argv[2]==='--native'&&['console_unavailable','permission_missing'].includes(expected),
  'Requires manual coordination with the Mac owner')
const form=await receiver(2)
const signal=AbortSignal.timeout(85000)
let fault,failedAt,reads=0
const manager=createManager({open:async options=>{
  const remote=await openDaily(options)
  const check=remote.health
  remote.health=async()=>{
    try{await check()}catch(e){fault=e.message;failedAt=performance.now();throw e}
  }
  return remote
}})
let worker
try{
  const target=await runningApp(form.appHint,signal)
  const query={kind:'window',bundleId:target.bundleId,pid:target.pid}
  const key={turnEpoch:1,build,backendRevision:releaseRevision,helperHash:pinned,...query,processStart:target.processStart,
    windowId:form.windowId,documentKey:digest(form.title),access:'read',drive:false,browser:true,images:false}
  worker=await manager.acquire({key,signal,flow:true,writes:false,browser:true,retain:true})
  const windows=flowRoots((await worker.invoke('find_roots',query)).result.details,query)
  const [root]=windows.filter(r=>r.windowId===form.windowId&&r.title===form.title)
  assert.ok(root?.available)
  await worker.invoke('observe_ui',{root:root.ref,mode:'semantic'})
  reads++
  console.log(JSON.stringify({ready:true,expected,build:build.slice(0,12)}))
  for(let i=0;i<300&&manager.active;i++)await sleep(250,undefined,{signal})
  assert.equal(fault,expected)
  assert.equal(worker.signal.aborted,true)
  await assert.rejects(worker.invoke('observe_ui',{root:root.ref,mode:'semantic'}))
  await worker.close(false)
  assert.ok(!form.rows.some(r=>['submit','effect'].includes(r.event)))
  console.log(JSON.stringify({fault,reads,writes:0,closed:!manager.active,cleanupUpperMs:performance.now()-failedAt}))
}finally{
  await worker?.close(false)
  await manager.close()
  await form.close()
}
