import { schedule,summarize } from './protocol.mjs'
import { readFileSync } from 'node:fs'
const [command='plan',path,...options]=process.argv.slice(2)
const flags=[path,...options]
const plan=schedule({visual:flags.includes('--visual'),pairs:flags.includes('--expanded')?30:10})
if(command==='plan')console.log(JSON.stringify(plan,null,2))
else if(command==='report' && path) {
  const rows=readFileSync(path,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s))
  console.log(JSON.stringify(summarize(rows,plan),null,2))
} else throw Error('Usage: node bench/v2/run.mjs plan | report <results.jsonl> [--visual] [--expanded]')
