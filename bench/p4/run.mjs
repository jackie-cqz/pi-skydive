import { compare, summarize } from './compare.mjs'
import { fixturePlanner } from '../../core/planner.mjs'
import { Simulation } from '../../drivers/simulated.mjs'
import { openNative } from '../../drivers/runtime.mjs'

const native = process.argv[2] === '--native-form'
const rows = await compare({
  goals: native ? ['form'] : ['7+2','form'],
  plan: fixturePlanner({split:13}),
  open: task => native ? openNative(task,{test:'normal'}) : new Simulation(task)
})
const summary = summarize(rows,native ? 'fixture+native' : 'fixture+simulation')
console.log(JSON.stringify({summary,rows},null,2))
if (rows.some(r => r.state !== (native ? 'verified' : 'preview'))) process.exitCode = 1
