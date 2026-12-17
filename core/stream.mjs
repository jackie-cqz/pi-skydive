import { isDeepStrictEqual } from 'node:util'
import { requireThat, Fault } from './policy.mjs'

// JSON.parse discards duplicate keys. Inspect string tokens at their object depth first.
export function decodeLine(line, limit = 1024) {
  requireThat(Buffer.byteLength(line) <= limit, 'long_line')
  let parsed
  try { parsed = JSON.parse(line) } catch { throw new Fault('invalid_json') }
  const stack = []
  for (const [token] of line.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)) {
    if (token === '{') stack.push(new Set())
    else if (token === '}') stack.pop()
    else if (token.endsWith(':')) {
      const key = JSON.parse(token.slice(0, -1))
      requireThat(!stack.at(-1).has(key), 'duplicate_key')
      stack.at(-1).add(key)
    }
  }
  return parsed
}

export class Decoder {
  #line = ''
  #bytes = 0
  #count = 0
  #block
  #closed = false
  #control
  constructor(task, index, mode, intent) {
    this.intent = intent
    this.limit = intent ? 2048 : 1024
    this.steps = task.steps
    this.index = index
    this.start = index
    this.mode = mode
  }
  *feed(event) {
    const {type, contentIndex, delta} = event
    if (type === 'start' || ['thinking_start','thinking_delta','thinking_end'].includes(type)) return
    if (type === 'text_start') {
      requireThat(this.#block === undefined && Number.isInteger(contentIndex))
      this.#block = contentIndex
      return
    }
    requireThat(!this.#closed && this.#block !== undefined && contentIndex === this.#block)
    if (type === 'text_end') { this.#closed = true; return }
    requireThat(type === 'text_delta' && typeof delta === 'string')
    this.#bytes += Buffer.byteLength(delta)
    requireThat(this.#bytes <= 8*this.limit, 'stream_limit')
    this.#line += delta
    while (this.#line.includes('\n')) {
      const i = this.#line.indexOf('\n')
      const line = this.#line.slice(0, i)
      this.#line = this.#line.slice(i + 1)
      requireThat(++this.#count <= 8 && !this.#control)
      const action = decodeLine(line,this.limit)
      if (isDeepStrictEqual(action, {op: 'finish'})) {
        requireThat(this.intent || this.index === this.steps.length, 'early_finish')
        this.#control = 'finish'
      } else if (isDeepStrictEqual(action, {op: 'refresh'})) {
        requireThat(this.intent || this.index < this.steps.length, 'unexpected_refresh')
        this.#control = 'refresh'
        if (!this.intent && this.mode === 'stream') {
          // The rest of this delta belongs to the abandoned snapshot.
          yield action
          return
        }
      } else if (this.intent) {
        yield this.intent(action)
      } else if (isDeepStrictEqual(action, {op: 'wait', condition: 'ready'})) {
        yield action
      } else {
        requireThat(this.mode !== 'step' || this.index === this.start, 'step_limit')
        requireThat(isDeepStrictEqual(action, this.steps[this.index]), 'denied_action')
        yield { ...this.steps[this.index], seq: ++this.index }
      }
    }
    requireThat(Buffer.byteLength(this.#line) <= this.limit, 'long_line')
  }
  end() {
    requireThat(this.#closed && !this.#line && this.#control, 'incomplete_stream')
    return this.#control
  }
}
