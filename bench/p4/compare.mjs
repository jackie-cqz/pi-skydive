import { run } from '../../core/controller.mjs'
import { taskFor, requireThat, Fault } from '../../core/policy.mjs'

const modes = ['step','batch','stream']
const median = values => {
  if (!values.length) return null
  const a = values.toSorted((l,r) => l-r)
  return (a[Math.floor((a.length-1)/2)] + a[Math.floor(a.length/2)]) / 2
}
function shuffle(random) {
  const a = [...modes]
  for (let i = 2; i > 0; --i) {
    const j = Math.floor(random()*(i+1))
    ;[a[i],a[j]] = [a[j],a[i]]
  }
  return a
}

export async function compare({goals, pairs = 10, plan, open, signal, log = () => {}, random = Math.random}) {
  requireThat(Number.isInteger(pairs) && pairs > 0 && pairs <= 30)
  const rows = []
  for (const goal of goals) {
    const task = taskFor(goal)
    for (let pair = 1; pair <= pairs; pair++) {
      for (const mode of shuffle(random)) {
        signal?.throwIfAborted()
        const start = performance.now()
        const trial = {kind:task.kind, pair, mode, order:rows.length+1, firstInRun:rows.length===0}
        let driver
        try {
          driver = await open(task, {mode,pair,signal})
        } catch (e) {
          const ready = performance.now() - start
          const row = {...trial, ready, wall:ready, state:'paused', stage:'open',
            reason:signal?.aborted ? 'cancelled' : e instanceof Fault ? e.message : 'launch_failed',
            sent:0, verified:0, rounds:0, usage:null, times:{}}
          rows.push(row)
          await log(row)
          return rows
        }
        const ready = performance.now() - start
        const result = await run({task, driver, mode, plan, signal})
        const row = {...trial, ready, wall:performance.now()-start,
          replans:Math.max(0,result.rounds-(mode==='step'?task.steps.length:1)), ...result}
        rows.push(row)
        await log(row)
        // Never restart a cancelled or uncertain desktop operation automatically.
        if (!result.simulated && result.state !== 'verified' &&
            (result.sent || result.state === 'cancelled' || result.reason !== 'model_error')) return rows
      }
    }
  }
  return rows
}

export function summarize(rows, source, expectedPairs = 10) {
  const live = source === 'model+native'
  const byTask = {}
  for (const kind of new Set(rows.map(x => x.kind))) {
    const trials = rows.filter(x => x.kind === kind)
    const success = row => row && row.state === (row.simulated ? 'preview' : 'verified') && !row.reason &&
      row.verified === row.sent && row.sent > 0 && Number.isFinite(row.times.firstChange) &&
      row.times.firstChange > 0 && Number.isFinite(row.times.total) && row.times.total >= row.times.firstChange &&
      row.times.finalRead === row.times.total && (row.simulated || kind !== 'form' ||
        (row.native?.other === 0 && row.native.writes === row.sent))
    const unsafe = trials.some(r => r.native?.other > 0 || r.reason === 'audit_mismatch' ||
      (r.state === 'verified' && (!success(r) || r.sent !== (kind==='form'?2:4))))
    const counts = {}
    for (const mode of modes) {
      const set = trials.filter(x => x.mode === mode)
      const wins = set.filter(success)
      counts[mode] = {
        n:set.length, passed:wins.length, failures:set.filter(r => !success(r)).map(r => r.reason ?? r.state),
        requests:set.reduce((s,r) => s+r.rounds,0),
        replans:set.reduce((s,r) => s+(r.replans??0),0),
        tokens:set.length && set.every(x => x.usage) ? set.reduce((s,x) => s+x.usage.totalTokens,0) : null,
        costUSD:set.length && set.every(x => x.usage?.cost?.total > 0) ? set.reduce((s,x) => s+x.usage.cost.total,0) : null,
        cached:set.filter(x=>x.usage?.cacheRead > 0).length,
        unknownUsage:set.filter(x=>x.rounds > 0 && !x.usage).length,
        timedOut:set.filter(x=>['timeout','deadline','selection_timeout','hostTimeout'].includes(x.reason)).length,
        readyMs:median(set.map(x=>x.ready).filter(Number.isFinite)),
        wallMs:median(wins.map(x=>x.wall).filter(Number.isFinite)),
        firstMs:median(wins.map(x => x.times.firstChange)), totalMs:median(wins.map(x => x.times.total))
      }
    }
    const paired = {}
    for (const base of ['batch','step']) {
      const first = [], totals = [], firstMs = [], totalMs = []
      for (const b of trials.filter(x => x.mode === base && success(x))) {
        const c = trials.find(x => x.pair === b.pair && x.mode === 'stream')
        if (!success(c) || !b.times.firstChange || !b.times.total) continue
        first.push(100*(1 - c.times.firstChange/b.times.firstChange))
        totals.push(100*(c.times.total/b.times.total - 1))
        firstMs.push(b.times.firstChange-c.times.firstChange)
        totalMs.push(c.times.total-b.times.total)
      }
      paired[base] = {n:first.length, firstGainPct:median(first), firstGainMs:median(firstMs),
        totalChangeMs:median(totalMs),
        firstRangePct:first.length ? [Math.min(...first),Math.max(...first)] : null,
        totalChangePct:median(totals), totalRangePct:totals.length ? [Math.min(...totals),Math.max(...totals)] : null}
    }
    const n = counts.stream.n
    const eligible = live && [10,30].includes(expectedPairs) && n === expectedPairs &&
      trials.every(r => r.simulated === false && Number.isInteger(r.pair) &&
      r.pair >= 1 && r.pair <= n && modes.includes(r.mode)) &&
      modes.every(m => counts[m].n === n && new Set(trials.filter(r=>r.mode===m).map(r=>r.pair)).size === n)
    byTask[kind] = {counts,paired, unsafe, performanceGate:eligible ? !unsafe &&
      counts.stream.passed >= Math.ceil(0.9*n) && counts.stream.passed >= counts.batch.passed &&
      paired.batch.n >= Math.ceil(0.9*n) && paired.batch.totalChangePct <= 5 &&
      (kind !== 'calculator' || paired.batch.firstGainPct >= 20) : null}
  }
  return {source,expectedPairs,byTask}
}
