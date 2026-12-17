// A fixed oracle for this synthetic task only. No executor or desktop input.
export const prompt = `Plan a synthetic calculator task. Starting display: 0, no pending expression.
Compute 7 + 2 using the buttons for 7 (ref b7), + (add), 2 (b2), = (eq).
Output only NDJSON. For each press emit one object with keys op="press", ref (button ref), expect (object with one string value).
The first digit updates "display", plus sets "operator", the next digit sets "operand", equals sets "result".
Example for a different key: {"op":"press","ref":"b4","expect":{"display":"4"}}
After the presses, emit {"op":"finish"} on its own line.
Use exactly one LF after EACH object including finish. No markdown, comments, empty lines or other fields.`

const expected = [
  {op: 'press', ref: 'b7', expect: {display: '7'}},
  {op: 'press', ref: 'add', expect: {operator: '+'}},
  {op: 'press', ref: 'b2', expect: {operand: '2'}},
  {op: 'press', ref: 'eq', expect: {result: '9'}},
  {op: 'finish'}
]

import { isDeepStrictEqual } from 'node:util'

export async function measure(events, now) {
  let firstChunk = null, firstLine = null, firstText = null, end = null, usage = null
  let buffer = '', block, count = 0, chunks = 0, reason = null, stopped = false
  let thinking = false
  try {
    for await (const e of events) {
      const t = now()
      if (e.type.endsWith('_delta')) firstChunk ??= t
      if (e.type.startsWith('thinking_')) thinking = true
      if (e.type.startsWith('toolcall_')) reason ??= 'tool_call'
      if (e.type === 'error' || e.type === 'done') {
        end = t
        stopped = e.type === 'done' && e.reason === 'stop'
        const u = (e.message ?? e.error)?.usage
        if (u?.totalTokens > 0) {
          usage = {input: u.input, output: u.output, cacheRead: u.cacheRead,
                   cacheWrite: u.cacheWrite, total: u.totalTokens,
                   estimatedUSD: u.cost?.total > 0 ? u.cost.total : null}
        }
        if (!stopped) reason ??= e.reason || 'stream_error'
        break
      }
      if (e.type === 'text_start') {
        if (block !== undefined) reason ??= 'multiple_blocks'
        block = e.contentIndex
      }
      if (e.type !== 'text_delta') continue
      firstText ??= t
      chunks++
      if (block === undefined || block !== e.contentIndex) reason ??= 'invalid_block'
      if (reason) continue
      buffer += e.delta
      while (buffer.includes('\n')) {
        const pos = buffer.indexOf('\n')
        const line = buffer.slice(0, pos)
        buffer = buffer.slice(pos + 1)
        // The fixture only allows strings and nested objects. Check key count
        // before comparing parsed values so duplicate keys cannot disappear.
        const keyCount = (line.match(/:/g) ?? []).length
        try {
          if (Buffer.byteLength(line) > 1024 || keyCount !== (count === 4 ? 1 : 4)
              || !isDeepStrictEqual(JSON.parse(line), expected[count])) {
            reason = 'wrong_action'
            break
          }
        } catch {
          reason = 'invalid_json'
          break
        }
        count++
        firstLine ??= now()
      }
    }
  } catch { reason ??= 'exception' }
  if (!stopped) reason ??= 'incomplete_stream'
  if (buffer.length) reason ??= 'unterminated_line'
  if (count !== expected.length) reason ??= 'incomplete_plan'
  const lead = stopped && firstLine !== null ? Math.round((end - firstLine) * 100) / 100 : null
  return {firstChunk, firstText, firstLine, end, lead, chunks, thinking, count, reason, usage}
}
