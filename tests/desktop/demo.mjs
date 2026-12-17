import { workflows } from './workflows.mjs'
// Test-only peer. It links the actual Swift engine and mapper, never AppKit or AX.
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { createSession, testedPi } from '../../core/session.mjs'
import { profiles } from '../../core/desktop.mjs'
import { desktopSetup } from '../../drivers/runtime.mjs'
import { examples } from './examples.mjs'

const trees = JSON.parse(readFileSync('fixtures/p5/trees.json','utf8'))
async function demo(profile,fixture,tree) {
  const {steps,nodes,receipt,expected} = fixture
  let final
  const session = createSession(testedPi,{async openDesktop(task) {
    const child = spawn('native/.build/desktop-test',['--pipe'],{timeout:5000,stdio:['pipe','pipe','inherit']})
    const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]()
    const payload = Buffer.from(JSON.stringify({frame:{nodes,complete:true,blocked:false},receipt,tree}))
    const size = Buffer.alloc(4)
    size.writeUInt32BE(payload.length)
    child.stdin.write(Buffer.concat([desktopSetup(task),size,payload]))
    let verified = 0
    async function request(epoch,seq,ref) {
      child.stdin.write('V1 '+epoch+' '+seq+' '+ref+'\n')
      const r = JSON.parse((await lines.next()).value)
      assert.equal(r.event,'receipt')
      verified = r.verified
      return r
    }
    return {
      preview:true,subscribe:()=>()=>{},stop:()=>child.stdin.end(),
      snapshot:epoch=>request(epoch,verified,'snapshot'),
      apply:({seq,ref},epoch)=>request(epoch,seq,ref),
      finish:epoch=>request(epoch,verified,'finish'),
      async close() {
        child.stdin.end()
        final = JSON.parse((await lines.next()).value)
      }
    }
  }})
  const ctx = {mode:'tui',hasUI:true,ui:{select:async(_,choices)=>choices[1],confirm:async()=>true,setStatus(){}}}
  const {details} = await session.desktop({app:profile.id,steps},ctx)
  assert.equal(details.state,'preview',JSON.stringify(details))
  assert.equal(details.modelRequests,0)
  assert.equal(details.verified,steps.length)
  assert.equal(details.localBatches,Math.ceil(steps.length/7))
  assert.equal(final.status,'verified')
  assert.deepEqual(final.values,expected)
  console.error(profile.name+' · '+steps.map(s=>s.op).join(' → ')+' · 回读 '+final.verified+'/'+steps.length+
    ' · '+JSON.stringify(final.values.filter(Boolean)))
}

console.error('离线演示 · 合成控件 · 未连接真实桌面')
for (const profile of profiles) {
  const key = ({files:'finder',office:'document'})[profile.family]??profile.family
  const example = examples[profile.family==='office'?'document':profile.family]
  const expected = ({finder:['on',''],browser:['书籍','','on','','']})[key] ?? example.expected
  await demo(profile,{...example,expected},trees[key])
}
for (const task of workflows) await demo(profiles.find(p=>p.id===task.app),task,task.tree)
const steps = Array.from({length:12},(_,i)=>({op:'fill',label:'项目'+i,value:String(i+1)}))
const nodes = steps.map(({label},id)=>({id,role:'field',label,value:'',writable:true,enabled:true}))
await demo(profiles.find(p=>p.id==='generic'),{steps,nodes,expected:steps.map(s=>s.value)})
