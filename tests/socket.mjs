import { spawn } from 'node:child_process'
import { openSync, closeSync } from 'node:fs'
import assert from 'node:assert/strict'
import { taskFor } from '../core/policy.mjs'
import { run } from '../core/controller.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { connect } from '../drivers/runtime.mjs'

const task = taskFor('form')
for (const mode of ['stream', 'step', 'batch']) {
  let peer
  const driver = await connect(task, undefined, config => {
    const fd = openSync(config, 'r')
    peer = spawn('native/.build/engine-test', ['socket'], {stdio:[fd, 'ignore', 'inherit']})
    closeSync(fd)
    return peer
  })
  const result = await run({task, driver, mode, plan:fixturePlanner()})
  assert.equal(result.state, 'verified', JSON.stringify(result))
  assert.equal(peer.exitCode, 0)
  console.log('PASS Swift socket mock',mode)
}
