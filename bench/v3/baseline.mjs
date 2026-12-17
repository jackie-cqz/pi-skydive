import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createHash} from 'node:crypto'
import {fixture,form,targets,values} from './fixture.mjs'
import {client} from './native.mjs'

const manifest=JSON.parse(readFileSync(new URL('./baseline.json',import.meta.url)))
const base=mkdtempSync(join(tmpdir(),'sky-baseline-'))
try{
  const archive=execFileSync('git',['archive','--format=tar.gz',manifest.source],{maxBuffer:16*1024*1024})
  assert.equal(createHash('sha256').update(archive).digest('hex'),manifest.archive)
  execFileSync('tar',['-xzf','-','-C',base],{input:archive})
  const {fingerprint}=await import(join(base,'core/bootstrap.mjs'))
  assert.equal(fingerprint(),manifest.runtime)
  const {createFlow}=await import(join(base,'core/flow.mjs'))
  const rows=[]
  for(const n of [1,2,4,6]){
    const {state,api}=fixture(n)
    const flow=createFlow({...api,openDaily:o=>api.openDaily({...o,trace:{mark(){}}})})
    const c=client(flow,form)
    assert.equal((await c.call('observe')).state,'observed')
    for(let i=0;i<n;i++){
      const [target]=targets(c.view,1,false,i)
      const result=await c.call('act',{action:{action:'setText',ref:target.ref,text:target.value}})
      assert.equal(result.state,'verified')
    }
    flow.stop()
    assert.equal(state.opens,n+1)
    assert.equal(state.closes,state.opens)
    assert.deepEqual(state.values,values.slice(0,n))
    rows.push({n,starts:state.opens,writes:state.writes.length})
  }
  console.log(JSON.stringify({build:manifest.runtime,simulated:true,rows}))
}finally{rmSync(base,{recursive:true,force:true})}
