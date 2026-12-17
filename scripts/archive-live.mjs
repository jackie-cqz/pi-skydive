import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {releaseRevision} from '../drivers/pi-computer-use.mjs'
import {stopGate} from '../bench/v2/trials.mjs'
import assert from 'node:assert/strict'
const base=new URL('../dist/acceptance/',import.meta.url)
const archive=new URL('../docs/verification/',import.meta.url)
const names=['web','bookmark','document','reconcile','sheet','stops','privacy']
const files=readdirSync(base).sort()
const records={}
for(const name of names) {
  const history=[]
  let last
  for(const f of files.filter(f=>f.startsWith(name+'-')&&/^[a-z]+-\d+\.json$/.test(f))){
    const d=JSON.parse(readFileSync(new URL(f,base)))
    assert.equal(d.scenario,name)
    history.push({run:f.slice(name.length+1,-5),status:d.passed?'pass':d.failure,actions:d.tools.act_ui??0})
    last=d
  }
  assert.equal(last.passed,true,name)
  assert.equal(last.source,releaseRevision)
  assert.equal(last.images,0)
  assert.ok(!last.layout)
  if(name==='stops')last.groups=stopGate(last.rows.map(r=>({...r,freezeMs:r.freeze,source:'live',inFlight:Number(r.inFlight)})))
  records[name]={...last,history}
}
const out={date:'2026-12-17',platform:'macOS 27.2 arm64',pi:'1.4.0',backend:'@injaneity/pi-computer-use@0.5.1',
  entry:'skydive_verify',planner:'local fixed and deterministic NDJSON, no external provider',records}
writeFileSync(new URL('acceptance-live.json',archive),JSON.stringify(out,null,2)+'\n')
