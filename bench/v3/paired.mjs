// Real mixed-task controls. Each process creates a new, independently
// instrumented window. Retain every attempt, including launch failures.
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {appendFileSync,existsSync} from 'node:fs'
import {random} from './replay.mjs'
import {build} from '../../drivers/daily.mjs'
const [flag,count,path,first='1']=process.argv.slice(2)
assert.ok(flag==='--paid-deepseek'&&/^[1-9][0-9]?$/.test(count)&&/^\d+$/.test(first))
assert.ok(/^dist\/[a-zA-Z0-9_-]+\.jsonl$/.test(path)&&!existsSync(path))
const file=fileURLToPath(new URL('accept.mjs',import.meta.url))
const rand=random(812+Number(first))
const profiles={G:'step',H:'batch',I:'stream'}
let failures=0
for(let index=Number(first);index<Number(first)+Number(count);index++){
  const scenario=index%2?'fold':'ready'
  const order=Object.keys(profiles)
  for(let j=2;j>0;j--){
    const k=Math.floor(rand()*(j+1))
    ;[order[k],order[j]]=[order[j],order[k]]
  }
  for(const group of order){
    const args=[file,scenario,profiles[group],flag,'--measure']
    let stdout,ok=true
    try{({stdout}=await promisify(execFile)(process.execPath,args,{timeout:145000}))}
    catch(e){stdout=e.stdout;ok=false}
    let data
    try{data=JSON.parse(stdout)}catch{ok=false}
    const report=data?.report??{}
    const events=report.events??[]
    const received=events.filter(e=>e.name==='receiverEffect').map(e=>e.value-1)
    ok=ok&&data.build===build.slice(0,12)&&events.some(e=>e.name==='outerAnswerEnd')&&
      events.some(e=>e.name==='finalVerify')&&data.correct&&received.length===data.events.length
    const row={build:build.slice(0,12),scenario,group,index,count:3,ok,status:report.status??'unavailable',
      events,error:report.error,outer:report.usage,results:report.results,denied:report.denied,
      received:data?.correct===true,order:received}
    appendFileSync(path,JSON.stringify(row)+'\n',{mode:0o600})
    console.log(index,group,scenario,row.status,ok,received,report.results?.map(r=>r.reason??r.state))
    failures=ok?0:failures+1
    if(failures>=2||received.includes(3)||new Set(received).size!==received.length||!data)throw Error('inspect trial')
    if(!ok)process.exitCode=1
  }
}
