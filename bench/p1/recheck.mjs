// Re-evaluate recorded reports without launching the helper or touching the desktop.
import { readFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { validate } from './check.mjs'

const read = name => readFileSync(new URL('../../dist/dev-records/docs/p1/' + name + '.jsonl', import.meta.url), 'utf8')
  .trim().split('\n').map(line => JSON.parse(line))
function recheck(name) {
  const rows = read(name)
  console.log(name)
  validate('verify', rows.slice(0, -2), name === 'first')
  validate('disconnect', rows.slice(-2, -1))
  validate('silence', rows.slice(-1))
}
recheck('first')
recheck('final')
const [demo] = read('interactive')
assert.deepEqual([demo.mode, demo.state, demo.verified, demo.sent, demo.selected, demo.writesA, demo.writesB],
                 ['demo', 'verified', 2, 2, 'A', 2, 0])
console.log('PASS interactive A')
