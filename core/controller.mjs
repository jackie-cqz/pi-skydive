import { Decoder } from './stream.mjs'
import { Fault, requireThat } from './policy.mjs'

export function interruptible(work, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, {once: true})
    // A driver may synchronously trigger cancellation before returning its promise.
    if (signal.aborted) abort()
    Promise.resolve(work).then(resolve, reject).finally(() => signal.removeEventListener('abort', abort))
  })
}

export function totals(usages) {
  if (!usages.length || usages.some(u => !Number.isSafeInteger(u?.totalTokens) || u.totalTokens <= 0)) return null
  const keys = ['input','output','cacheRead','cacheWrite']
  const invalid = n => n != null && (!Number.isFinite(n) || n < 0)
  if (usages.some(u => keys.some(k => invalid(u[k]) || invalid(u.cost?.[k])) || invalid(u.cost?.total))) return null
  const sum = (list, keys) => Object.fromEntries(keys.map(k => [k, list.reduce((s, u) => s + (u?.[k] ?? 0), 0)]))
  const cost = sum(usages.map(u => u.cost), [...keys, 'total'])
  if (usages.some(u => u.cost?.total == null)) cost.total = null
  return {...sum(usages, [...keys, 'totalTokens']), cost}
}

function auditCounts(audit) {
  if (!audit) return
  const counts = {}
  for (const key of ['sent','verified','writes','other','startCount','atRevoke']) {
    if (Number.isSafeInteger(audit[key])) counts[key] = audit[key]
  }
  for (const key of ['hostMs','swiftMs']) if (Number.isFinite(audit[key])) counts[key] = audit[key]
  if (typeof audit.lateMatch === 'boolean') counts.lateMatch = audit.lateMatch
  return counts
}

export async function run({task, driver, plan, mode = 'stream', signal, onProgress = () => {}, timeout = 30000}) {
  const start = performance.now()
  const elapsed = () => Math.round((performance.now() - start) * 1000) / 1000
  const times = {}
  const usages = []
  const taskStop = new AbortController()
  const cancel = reason => taskStop.abort(new Fault(reason))
  const external = () => cancel('cancelled')
  const timer = setTimeout(() => cancel('deadline'), Math.min(timeout, 30000))
  let sent = 0, verified = 0, generation = 0, operations = 0, peakQueue = 0
  let noProgress = 0, round, off, failure, finished = false
  const report = () => ({sent, verified, rounds: usages.length, epoch: generation})
  const stopDriver = () => driver.stop()
  taskStop.signal.addEventListener('abort', stopDriver, {once: true})
  signal?.addEventListener('abort', external, {once: true})
  if (signal?.aborted) external()

  async function execute(action, epoch, active) {
    active.throwIfAborted()
    requireThat(epoch === generation && ++operations <= 16, 'action_limit')
    if (action.op === 'wait') {
      await interruptible(driver.wait(verified, epoch), active)
      return
    }
    requireThat(verified === sent && action.seq === verified + 1, 'wrong_sequence')
    sent = action.seq
    times.dispatch ??= elapsed()
    const evidence = await interruptible(driver.apply(action, epoch), active)
    active.throwIfAborted()
    requireThat(evidence?.epoch === epoch && evidence.verified === sent, 'evidence')
    verified = sent
    times.firstChange ??= elapsed()
    times.lastRead = elapsed()
    onProgress(report())
  }

  async function turn(epoch, active) {
    const decoder = new Decoder(task, verified, mode)
    const provider = new AbortController()
    const input = AbortSignal.any([active, provider.signal])
    const pending = [], collected = []
    let running, error, done = false, iterator
    const index = usages.push(null) - 1
    function pump() {
      if (running || !pending.length || active.aborted) return
      running = execute(pending.shift(), epoch, active).catch(e => {
        error = e
        round.abort(e)
      }).finally(() => { running = undefined; pump() })
    }
    async function offer(item) {
      while (pending.length >= 2) await interruptible(running, active)
      active.throwIfAborted()
      pending.push(item)
      pump()
      peakQueue = Math.max(peakQueue, pending.length)
    }
    try {
      iterator = plan({task, index: verified, mode, signal: input})[Symbol.asyncIterator]()
      while (true) {
        active.throwIfAborted()
        const next = await interruptible(iterator.next(), active)
        requireThat(!next.done, 'missing_terminal')
        const event = next.value
        if (event.type === 'done' || event.type === 'error') {
          usages[index] = (event.message ?? event.error)?.usage
          requireThat(event.type === 'done' && event.reason === 'stop', 'model_error')
          times.end ??= elapsed()
          done = true
          break
        }
        if (event.type === 'text_delta') times.chunk ??= elapsed()
        for (const item of decoder.feed(event)) {
          if (item.op === 'refresh') {
            provider.abort(new Fault('refresh'))
            while (running) await interruptible(running, active)
            active.throwIfAborted()
            return 'refresh'
          }
          if (item.seq) times.line ??= elapsed()
          if (mode === 'stream') await offer(item)
          else collected.push(item)
        }
      }
      const control = decoder.end()
      for (const item of collected) await offer(item)
      while (running) await interruptible(running, active)
      active.throwIfAborted()
      return control
    } catch (e) {
      pending.length = 0
      round.abort(e)
      if (running) await running
      throw error ?? e
    } finally {
      if (!done) Promise.resolve(iterator?.return?.()).catch(() => {})
    }
  }

  try {
    requireThat(['stream','batch','step'].includes(mode), 'bad_mode')
    taskStop.signal.throwIfAborted()
    off = driver.subscribe(reason => {
      if (reason === 'refresh' && sent === verified && round) round.abort(new Fault('refresh'))
      else cancel(reason === 'stopped' ? 'cancelled' : reason === 'refresh' ? 'target_changed' : reason)
    })
    for (;;) {
      const before = verified
      requireThat(usages.length < (mode === 'step' ? 16 : 3), 'round_limit')
      round = new AbortController()
      const active = AbortSignal.any([taskStop.signal, round.signal])
      const epoch = ++generation
      let control
      try {
        active.throwIfAborted()
        const snapshot = await interruptible(driver.snapshot(epoch), active)
        requireThat(snapshot.verified === verified && snapshot.epoch === epoch, 'evidence')
        times.snapshot ??= elapsed()
        control = await turn(epoch, active)
      } catch (e) {
        if (!(e instanceof Fault && e.message === 'refresh' && sent === verified)) throw e
        control = 'refresh'
      } finally {
        round.abort(new Fault('stale'))
        round = undefined
      }
      taskStop.signal.throwIfAborted()
      if (control === 'finish') {
        requireThat(verified === task.steps.length, 'evidence')
        const final = await interruptible(driver.finish(epoch), taskStop.signal)
        requireThat(final?.verified === verified && final.epoch === epoch && final.goal === true, 'evidence')
        if (driver.requiresFormAudit) {
          requireThat(driver.audit?.other === 0 && driver.audit.writes === verified, 'audit_mismatch')
        }
        times.finalRead = elapsed()
        finished = true
        break
      }
      noProgress = before === verified ? noProgress + 1 : 0
      requireThat(noProgress < 2, 'no_progress')
    }
  } catch (e) {
    failure = taskStop.signal.reason?.message ?? (e instanceof Fault ? e.message : 'runtime_error')
    if (!taskStop.signal.aborted) cancel(failure)
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', external)
    off?.()
    await driver.close().catch(() => { failure = 'disconnect'; finished = false })
  }
  const possibleWrite = sent > verified && !(task.kind==='desktop' &&
    ['inspect','expect','watch','verify'].includes(task.spec.steps[sent-1].op))
  const state = possibleWrite ? 'unverified' : failure === 'cancelled' ? 'cancelled' :
    failure ? 'paused' : finished && !driver.preview ? 'verified' : 'preview'
  return {state, reason: failure ?? null, mode, ...report(), native: auditCounts(driver.audit), peakQueue, usage: totals(usages),
    times: {...times, total: times.finalRead ?? elapsed(), withCleanup: elapsed()}, simulated: !!driver.preview}
}
