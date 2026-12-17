// One synthetic plan, no model invocation. Requires local selection in the native panel.
import { run } from '../core/controller.mjs'
import { fixturePlanner } from '../core/planner.mjs'
import { taskFor } from '../core/policy.mjs'
import { openNative, doctor } from '../drivers/runtime.mjs'

if (process.argv[2] !== '--confirm-in-panel') {
  console.error('Usage: node scripts/check-calculator.mjs --confirm-in-panel')
  process.exit(2)
}
const task = taskFor('7+2')
const status = await doctor()
if (!status.ready) {
  console.error(status.status)
  process.exit(1)
}
const controller = new AbortController()
process.once('SIGINT', () => controller.abort())
try {
  const driver = await openNative(task, {signal:controller.signal})
  const report = await run({task, driver, mode:'batch', plan:fixturePlanner(), signal:controller.signal})
  console.log(JSON.stringify(report))
  if (report.state !== 'verified') process.exitCode = 1
} catch (e) {
  console.error(e.message)
  process.exitCode = 1
}
