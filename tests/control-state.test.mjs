import test from 'node:test'
import assert from 'node:assert/strict'
import {enrichControls} from '../drivers/control-state.mjs'
import {toggleState} from '../core/planner-view.mjs'
const make=(...roles)=>({root:{pid:2,windowId:4,kind:'window',title:'test'},hash:'old',nodes:
  roles.map((role,i)=>({label:'label'+i,identifier:'',role,value:'',can:['press']}))})
const signal=new AbortController().signal

test('only role and label selectors are sent. Radio values are not page selections',async()=>{
  const f=make('TextField','RadioButton','CheckBox','Row','DisclosureTriangle')
  f.nodes[0].value='private'
  await enrichControls(f,signal,async query=>{
    assert.doesNotMatch(JSON.stringify(query),/private|label0/)
    assert.equal(query.controls[0].role,'AXRadioButton')
    return [{enabled:true,value:'1',selected:true},{enabled:false,value:'0'},{selected:true},{expanded:false}]
  })
  const [,a,b,r,d]=f.nodes
  assert.equal(toggleState(a),true)
  assert.equal(a.selected,undefined)
  assert.throws(()=>toggleState(b))
  assert.deepEqual(b.can,[])
  assert.equal(r.selected,true)
  assert.equal(d.expanded,false)
  assert.notEqual(f.hash,'old')
})

test('unknown, disabled, ambiguous, inconsistent and cancelled evidence never proves a state',async()=>{
  for(const result of [[],[null],[{value:'1'}],[{enabled:true,value:'2'}],[{enabled:false,value:'1'}]]){
    const f=make('CheckBox')
    await enrichControls(f,signal,async()=>result)
    assert.throws(()=>toggleState(f.nodes[0]))
  }
  const f=make('CheckBox','CheckBox','RadioButton')
  f.nodes[1].label=f.nodes[0].label
  f.nodes[2].value='0'
  await enrichControls(f,signal,async()=>f.nodes.map(()=>({enabled:true,value:'1'})))
  for(const n of f.nodes)assert.throws(()=>toggleState(n))
  const c=new AbortController()
  await assert.rejects(enrichControls(f,c.signal,async()=>{c.abort();return []}),/abort/i)
  let reads=0
  await enrichControls(make('WebArea','CheckBox'),signal,async()=>{reads++})
  assert.equal(reads,0)
})

test('an empty window sample may be reacquired but a missing unique match cannot be retried',async()=>{
  const f=make('CheckBox')
  let samples=0
  await enrichControls(f,signal,async()=>++samples===1?[]:[{enabled:true,value:'0'}])
  assert.equal(toggleState(f.nodes[0]),false)
  assert.equal(samples,2)
  samples=0
  await enrichControls(make('CheckBox'),signal,async()=>{samples++;return [null]})
  assert.equal(samples,1)
})
