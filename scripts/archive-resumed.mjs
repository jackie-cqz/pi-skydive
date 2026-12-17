import assert from 'node:assert/strict'
import {readFileSync,readdirSync,writeFileSync} from 'node:fs'
import {releaseRevision} from '../drivers/pi-computer-use.mjs'
const dir=new URL('../dist/acceptance/',import.meta.url)
const read=file=>JSON.parse(readFileSync(new URL(file,dir),'utf8'))
const since=process.argv[2]??'0'.repeat(19)
assert.match(since,/^\d{19}$/,'Expected the first run timestamp in nanoseconds')
const records={}
for(const name of ['finder','retention','background','voice','vision','lifecycle','canvas','pointer','editing','panel']){
  const history=[]
  let last
  for(const file of readdirSync(dir).sort()){
    const match=file.match(/^([a-z]+)-(\d{19})\.json$/)
    if(!match||match[1]!==name||match[2]<since)continue
    const d=read(file)
    assert.equal(d.scenario,name)
    assert.equal(d.source,releaseRevision)
    history.push({run:match[2],status:d.passed?'pass':d.failure,stage:d.stage,actions:d.tools.act_ui??0,
      native:d.native?.length,failed:d.events?.filter(x=>!x.ok).map(x=>x.action),edit:d.edit,
      selection:d.unique?.state,route:d.unique?.delivery})
    last=d
  }
  assert.equal(last?.passed,true,name)
  if(last.unique)delete last.unique.focus
  records[name]={...last,history}
}
const p7=new URL('../dist/p7/',import.meta.url)
const terminal={}
for(const file of readdirSync(p7).sort()){
  if(!/^trial-\d{19}\.json$/.test(file)||file.slice(6,-5)<since)continue
  const d=JSON.parse(readFileSync(new URL(file,p7)))
  if(d.planner!=='local')continue
  const result=d.trace.result
  assert.ok(d.passed&&d.trace.ownWindow&&d.trace.images===0&&result.simulated===false)
  terminal[d.case]={run:file.slice(6,-5),state:result.state,reason:result.reason,writes:result.writes,
    unknown:result.unknown,clicks:d.native.at(-1).clicks}
}
assert.deepEqual(Object.keys(terminal).sort(),['cancel','changed','duplicate','normal'])
const out={generatedAt:new Date().toISOString(),pi:'1.4.0',backend:'@injaneity/pi-computer-use@0.5.1',
  entry:'skydive_verify',modelCalls:0,records,terminal}
const serialized=JSON.stringify(out,null,2)
assert.doesNotMatch(serialized,/Canary-|data:image|\/Users\/|\/private\/|[a-zA-Z0-9+/=]{128,}/)
writeFileSync(new URL('../dist/acceptance/acceptance-resumed.json',import.meta.url),serialized+'\n')
