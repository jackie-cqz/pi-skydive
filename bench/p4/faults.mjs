import { strict as assert } from 'node:assert'
import { run } from '../../core/controller.mjs'
import { taskFor } from '../../core/policy.mjs'
import { fixturePlanner } from '../../core/planner.mjs'
import { Simulation } from '../../drivers/simulated.mjs'

const task = taskFor('7+2')
const output = {}
for (const trigger of ['beforeLine','checked','inFlight','afterRead','fullQueue']) {
  const elapsed = []
  for (let trial=0; trial<20; trial++) {
    const c = new AbortController()
    let begin, count, revoked
    const cancel = () => {
      if (c.signal.aborted) return
      count = driver.writes.length
      begin = performance.now()
      c.abort()
    }
    const driver = new Simulation(task, async phase => {
      if (phase === 'pre' && trigger === 'checked') cancel()
      if (phase === 'post' && trigger === 'inFlight') cancel()
      if (phase === 'post' && trigger === 'fullQueue') {
        setImmediate(cancel)
        await new Promise(resolve => c.signal.addEventListener('abort',resolve,{once:true}))
      }
    })
    driver.stop = () => { revoked ??= performance.now(); driver.stopped = true }
    const plan = async function* (args) {
      if (trigger === 'beforeLine') cancel()
      yield* fixturePlanner()(args)
    }
    const r = await run({task,driver,plan,signal:c.signal,onProgress:()=>{
      if (trigger === 'afterRead') cancel()
    }})
    assert.ok(['cancelled','unverified'].includes(r.state))
    assert.equal(driver.writes.length,count)
    if (trigger === 'fullQueue') assert.equal(r.peakQueue,2)
    elapsed.push(revoked - begin)
  }
  output[trigger] = {runs:elapsed.length,p95ms:elapsed.sort((a,b)=>a-b)[18],extra:0}
}
console.log(JSON.stringify({source:'simulation',output},null,2))
