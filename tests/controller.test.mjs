import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as pause } from 'node:timers/promises'
import { run } from '../core/controller.mjs'
import { taskFor } from '../core/policy.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { Simulation } from '../drivers/simulated.mjs'

const task = taskFor('7+2')
const ndjson = (...rows) => rows.map(x => JSON.stringify(x) + '\n').join('')
const finish = {op:'finish'}
const refresh = {op:'refresh'}
const valid = ndjson(...task.steps, finish)
const start = {type:'text_start', contentIndex:0}
const text = delta => ({type:'text_delta',contentIndex:0,delta})
const end = {type:'text_end',contentIndex:0}
const done = {type:'done',reason:'stop'}
const emit = (...events) => async function* () { yield* events }
const planText = str => emit(start, text(str), end, done)
const check = opts => run({task, driver:new Simulation(task), plan:fixturePlanner(), ...opts})

for (const mode of ['step','batch','stream']) {
  for (const goal of ['form','7+2','11+11','123×456']) {
    test(mode + ' ' + goal, async () => {
      const current = taskFor(goal), driver = new Simulation(current)
      const r = await check({mode, task:current, driver, plan:fixturePlanner({split:1})})
      assert.equal(r.state, 'preview')
      assert.deepEqual(driver.writes, current.steps.map(s => s.ref))
      assert.ok(r.peakQueue <= 2)
      assert.equal(r.rounds, mode === 'step' ? current.steps.length : Math.ceil(current.steps.length/7))
      if (mode === 'stream') assert.ok(r.times.dispatch < r.times.end)
      else assert.ok(r.times.dispatch >= r.times.end)
    })
  }
}

for (const [name, invalid] of Object.entries({
  duplicate:valid.replace('"op"', '"op":"press","op"'),
  escapedDuplicate:valid.replace('"display"','"\\u0064isplay":"7","display"'),
  unknown:valid.replace('{"op"', '{"hidden":1,"op"'),
  script:'{"op":"run","ref":"bash"}\n',
  oversized:' '.repeat(1024) + valid, garbage:'not json\n' + valid,
  wrong:valid.replace('b7','b2'), premature:ndjson(finish),
  raw:valid.replace('"7"', '7'), overflow:' '.repeat(8193), extra:valid + '{}\n',
  unterminated:valid.trimEnd()
})) {
  test('strict batch rejects ' + name, async () => {
    const driver = new Simulation(task)
    const r = await check({plan:planText(invalid), driver, mode:'batch'})
    assert.equal(r.state,'paused')
    assert.equal(driver.writes.length,0)
  })
}
test('rejects extra blocks, tool calls, bad content indexes and stream errors', async () => {
  for (const events of [[start,start],[start,{...text(valid),contentIndex:2}],
    [start,{type:'toolcall_start'}],[start,text(valid),end,{type:'error'}],
    [start,text(valid),end], [start,text(valid),end,{...done,reason:'length'}]]) {
    const r = await check({plan:emit(...events),mode:'batch'})
    assert.equal(r.sent,0)
    assert.equal(r.state,'paused')
  }
})
test('backpressure bounds queue and serializes slow writes', async () => {
  let inFlight = 0
  const driver = new Simulation(task, async phase => {
    if (phase === 'pre') { assert.equal(++inFlight, 1); await pause(8) }
    else --inFlight
  })
  const r = await check({driver,plan:planText(valid)})
  assert.equal(r.peakQueue,2)
  assert.equal(r.verified,4)
})
test('a native form must have independent zero off-target and exact write counts',async () => {
  const form = taskFor('form')
  for (const audit of [undefined,{writes:2,other:1},{writes:1,other:0},{writes:3,other:0},{writes:2,other:0}]) {
    const driver = Object.assign(new Simulation(form), {requiresFormAudit:true,preview:false,audit})
    const result = await check({task:form,driver})
    const valid = audit?.writes === 2 && audit.other === 0
    assert.equal(result.state,valid ? 'verified' : 'paused')
    assert.equal(result.reason,valid ? null : 'audit_mismatch')
  }
})
test('protocol failure retains already verified prefix', async () => {
  const plan = async function* () {
    yield start; yield text(ndjson(task.steps[0]))
    await pause(10); yield text('{}\n')
  }
  const r = await check({plan})
  assert.equal(r.state,'paused')
  assert.equal(r.verified,1)
})
test('stop discards queued and in-flight work even when model never returns', async () => {
  const c = new AbortController()
  const driver = new Simulation(task, async phase => {
    if (phase === 'post') { setTimeout(() => c.abort(), 5); await pause(30) }
  })
  const r = await check({driver, signal:c.signal, plan:planText(valid)})
  assert.equal(r.state,'unverified')
  assert.equal(r.peakQueue,2)
  await pause(40)
  assert.deepEqual(driver.writes,['b7'])
})
test('refresh invalidates a stalled planner and ignores late output', async () => {
  const driver = new Simulation(task)
  let stale = false
  const plan = async function* (args) {
    if (args.index) { yield* fixturePlanner()(args); return }
    yield start; yield text(ndjson(task.steps[0]))
    setTimeout(() => driver.emit('refresh'), 5)
    await pause(20)
    stale = args.signal.aborted
    yield text(ndjson(task.steps[0],finish))
  }
  const r = await check({driver,plan})
  await pause(30)
  assert.equal(stale,true)
  assert.equal(r.rounds,2)
  assert.equal(r.state,'preview')
  assert.deepEqual(driver.writes,['b7','add','b2','eq'])
})
test('wait, refresh, no progress and round cap', async () => {
  assert.equal((await check({plan:planText(ndjson(refresh))})).reason,'no_progress')
  const plan = ({index}) => planText(ndjson(task.steps[index],refresh))()
  assert.equal((await check({plan})).reason,'round_limit')
  const r = await check({plan:planText(ndjson({op:'wait',condition:'ready'}) + valid)})
  assert.equal(r.state,'preview')
})
test('cancellation, timeout and missing evidence never become success', async () => {
  const blocked = async function* () { yield start; await new Promise(() => {}) }
  assert.equal((await check({signal:AbortSignal.abort()})).state,'cancelled')
  assert.equal((await check({plan:blocked, timeout:15})).reason,'deadline')
  const driver = new Simulation(task)
  driver.finish = async () => ({goal:false,verified:4,epoch:1})
  assert.equal((await check({driver})).reason,'evidence')
})
test('all calls accounted for, missing usage remains unknown', async () => {
  const plan = async function* (args) {
    for await (const e of fixturePlanner()(args)) yield e.type === 'done'
      ? {...done,message:{usage:{input:10, output:2,totalTokens:12,cost:{total:0.01}}}} : e
  }
  const r = await check({mode:'step',plan})
  assert.equal(r.usage.totalTokens,48)
  assert.equal(r.usage.cost.total,0.04)
  assert.equal((await check({})).usage,null)
  const missingCost = async function* (args) {
    for await (const e of plan(args)) {
      if (e.type === 'done' && args.index === 2) delete e.message.usage.cost
      yield e
    }
  }
  const partial = await check({mode:'step',plan:missingCost})
  assert.equal(partial.usage.totalTokens,48)
  assert.equal(partial.usage.cost.total,null)
})
test('explicit refresh drops the whole remaining delta without waiting for a blocked provider', async () => {
  let abandoned
  const plan = async function* (args) {
    if (args.index) { yield* fixturePlanner()(args); return }
    abandoned = args.signal
    yield start
    yield text(ndjson(task.steps[0],refresh,task.steps[0]))
    await new Promise(() => {})
  }
  const r = await check({plan,timeout:300})
  assert.ok(abandoned.aborted)
  assert.equal(r.state,'preview')
  assert.equal(r.verified,4)
  assert.equal(r.usage,null)
})
test('synchronous stop inside an async driver call consumes the late rejection', async () => {
  const c = new AbortController()
  const driver = new Simulation(task, phase => { if (phase === 'pre') c.abort() })
  const r = await check({driver,signal:c.signal})
  assert.equal(r.state,'unverified')
  assert.equal(driver.writes.length,0)
})

test('calculator single-step prompts separate the unexecuted suffix and expectation type',async()=>{
  const {promptFor} = await import('../core/policy.mjs')
  for (const goal of ['7+2','11×22']) {
    const task = taskFor(goal)
    task.steps.forEach((step,index)=>{
      const prompt = promptFor(task,index,'step')
      assert.ok(prompt.includes('Remaining keys in order: '+(goal+'=').slice(index)+'.'))
      assert.ok(prompt.includes('only key inside expect must be "' + Object.keys(step.expect)[0] + '"'))
      assert.equal(promptFor(task,index,'batch'),promptFor(task,index,'stream'))
    })
  }
})
