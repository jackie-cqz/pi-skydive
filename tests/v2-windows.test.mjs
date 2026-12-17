import test from 'node:test'
import assert from 'node:assert/strict'
import { windowSet,handoff,childBinding } from '../core/windows-v2.mjs'
import { root } from './v2/world.mjs'
const entries=['A','B','C'].map((key,i)=>({key,root:{...root,available:true,windowId:31+i},access:i===2?'write':'read'}))
function dataset(fault) {
  const changes=[],selected=[],sources=entries.slice(0,2).map(({key},i)=>({id:key,version:1,complete:true,
    rows:[{order:'88',currency:'CNY',value:['48.24','56.17'][i]}]}))
  let body=''
  const windows=windowSet(entries,{
    find:async()=>entries.map(e=>e.root),
    bind:async w=>{
      selected.push(w.windowId)
      const i=w.windowId-31
      if(fault==='changed' && selected.length===4)sources[0].version++
      if(fault==='collision' && selected.length===6)body='another edit'
      return {root:w,complete:true,source:structuredClone(sources[i]),
        nodes:[{value:body,canSet:true,identifier:'C',ref:'@e'+selected.length}]}
    },
    act:async(f,n,a)=>{
      changes.push(f.root.windowId)
      body=a.text
      return {...f,nodes:[{...n,value:body}]}
    },close(){}
  },new AbortController().signal)
  return {windows,changes,selected,run:()=>handoff(windows,f=>f.source,f=>f.nodes[0],
    async()=>true,async()=>({sources,body}))}
}
test('P9 two read-only sources and one destination rebind on every crossing',async()=>{
  const x=dataset()
  assert.deepEqual(await x.run(),{differences:1,sourceWrites:0,destinationWrites:1})
  assert.deepEqual(x.selected,[31,32,33,31,32,33])
  assert.deepEqual(x.changes,[33])
})
test('P9 stale or read-only handles never dispatch',async()=>{
  const {windows,changes}=dataset()
  const dest=await windows.select('C'),src=await windows.select('A')
  for(const f of [src,dest])await assert.rejects(windows.act(f,f.nodes[0],{}),/write_scope/)
  assert.deepEqual(changes,[])
})
for(const fault of ['changed','collision'])test('P9 source or destination drift '+fault,async()=>{
  const x=dataset(fault)
  await assert.rejects(x.run(),/changed/)
  assert.deepEqual(x.changes,[])
})
test('P8 children require new identity, parent, matching object, time and generation',()=>{
  const child={...root,windowId:55,available:true,kind:'dialog',parentId:41,createdAt:4,objectId:'a'}
  const trigger={kind:'dialog',objectId:'a',at:3,now:5,expiresAt:7,epoch:2,currentEpoch:2}
  assert.equal(childBinding(root,[],[child],trigger),child)
  assert.throws(()=>childBinding(root,[child],[child],trigger))
  for(const patch of [{parentId:null},{objectId:null},{pid:52},{createdAt:1}])
    assert.throws(()=>childBinding(root,[],[{...child,...patch}],trigger))
  assert.throws(()=>childBinding(root,[],[child],{...trigger,currentEpoch:3}))
})
