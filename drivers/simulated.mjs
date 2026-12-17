import { isDeepStrictEqual } from 'node:util'
import { requireThat } from '../core/policy.mjs'

// No OS or network access. Mirrors the two observable state machines.
export class Simulation {
  preview = true
  writes = []
  epoch = 0
  stopped = false
  constructor(task, hook = () => {}) {
    this.task = task
    this.hook = hook
    this.display = '0'
    this.fields = new Set()
    this.operand = ''
    this.left = ''
  }
  subscribe(fn) { this.emit = fn; return () => { this.emit = null } }
  stop() { this.stopped = true }
  async close() { this.stop() }
  async snapshot(epoch) {
    requireThat(!this.stopped && epoch === this.epoch + 1, 'stale')
    this.epoch = epoch
    return {epoch, verified: this.writes.length}
  }
  async wait(index, epoch) {
    requireThat(!this.stopped && this.epoch === epoch && this.writes.length === index, 'timeout')
  }
  async apply({seq, ...step}, epoch) {
    await this.hook('pre', this)
    requireThat(!this.stopped && this.epoch === epoch && seq === this.writes.length + 1 &&
      isDeepStrictEqual(step, this.task.steps[seq - 1]), 'denied_action')
    this.writes.push(step.ref)
    if (step.op === 'set') this.fields.add(step.ref)
    else if (step.ref.startsWith('b')) this.display = this.operand += step.ref.slice(1)
    else if (step.ref === 'eq') this.display = String(this.sign === 'add' ?
      Number(this.left) + Number(this.operand) : Number(this.left) * Number(this.operand))
    else { this.sign = step.ref; this.left = this.display; this.operand = '' }
    await this.hook('post', this)
    requireThat(!this.stopped, 'uncertain')
    return {verified: seq, epoch}
  }
  async finish(epoch) {
    await this.wait(this.task.steps.length, epoch)
    return {epoch, verified: this.writes.length, goal: this.task.kind === 'form'
      ? this.fields.has('code') && this.fields.has('quantity') : this.display === this.task.result}
  }
}
