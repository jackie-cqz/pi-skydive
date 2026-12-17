import test from 'node:test'
import assert from 'node:assert/strict'
import { measure } from './plan.mjs'

const lines = [
  '{"op":"press","ref":"b7","expect":{"display":"7"}}',
  '{"op":"press","ref":"add","expect":{"operator":"+"}}',
  '{"op":"press","ref":"b2","expect":{"operand":"2"}}',
  '{"op":"press","ref":"eq","expect":{"result":"9"}}',
  '{"op":"finish"}',
]
const plan = lines.join('\n') + '\n'
const start = {type: 'text_start', contentIndex: 0}
const delta = value => ({type: 'text_delta', contentIndex: 0, delta: value})
const done = {type: 'done', reason: 'stop'}
function run(...events) {
  let t = 0
  return measure([start, ...events], () => ++t)
}

test('partial line is not accepted, combined lines are accepted', async () => {
  const result = await run(delta(plan.slice(0, lines[0].length)), delta(plan.slice(lines[0].length)), done)
  assert.equal(result.reason, null)
  assert.equal(result.count, 5)
  assert.equal(result.firstLine, 4)
  assert.equal(result.lead, 1)
})
test('one character at a time', async () => {
  const result = await run(...Array.from(plan, delta), done)
  assert.equal(result.count, 5)
  assert.equal(result.reason, null)
})
test('no implicit newline on normal end', async () => {
  const result = await run(delta(plan.trimEnd()), done)
  assert.equal(result.reason, 'unterminated_line')
  assert.equal(result.count, 4)
})
test('errors and missing terminal events invalidate the sequence', async () => {
  assert.equal((await run(delta(plan), {type:'error', reason:'aborted'})).reason, 'aborted')
  assert.equal((await run(delta(plan))).reason, 'incomplete_stream')
  assert.equal((await run(delta(plan), {...done, reason:'length'})).reason, 'length')
})
test('unexpected, duplicate, or oversized fields do not produce a first action', async () => {
  for (const invalid of [plan.replace('b7', 'b2'), plan.replace('{"op"', '{"op":"press","op"'),
                         plan.replace('{"op"', '{"x":true,"op"'), ' '.repeat(1025) + plan, 'oops\n' + plan]) {
    const result = await run(delta(invalid), done)
    assert.ok(result.reason)
    assert.equal(result.firstLine, null)
  }
})
test('trailing output, extra text blocks and tool calls fail', async () => {
  assert.ok((await run(delta(plan + '\n'), done)).reason)
  assert.equal((await run(delta(plan), start, done)).reason, 'multiple_blocks')
  assert.equal((await run({type: 'toolcall_start'}, delta(plan), done)).reason, 'tool_call')
})
