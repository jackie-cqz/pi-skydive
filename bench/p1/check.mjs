import { strict as assert } from 'node:assert'

const suite = {
  preview: ['notArmed', 0, 0],
  normal: ['-', 2, 2],
  other: ['-', 2, 2],
  replay: ['-', 2, 2],
  duplicateField: ['ambiguous', 1, 0],
  tamper: ['changed', 1, 0],
  close: ['lostBinding', 1, 0],
  replace: ['lostBinding', 1, 0],
  noReceipt: ['timeout', 1, 0],
  stall: ['timeout', 1, 0],
  stopBefore: ['stopped', 0, 0],
  stopDuring: ['stopped', 1, 0],
  stopBetween: ['stopped', 1, 1],
  expire: ['expired', 0, 0]
}

export function validate(mode, rows, firstBuild = false) {
  const cases = mode === 'verify' ? {...suite} :
    {[mode]: [mode === 'disconnect' ? 'disconnected' : 'hostTimeout', 1, 1]}
  if (firstBuild) delete cases.replace
  assert.deepEqual(rows.map(r => r.mode), Object.keys(cases))
  for (const r of rows) {
    const [reason, sent, verified] = cases[r.mode]
    const state = sent !== verified ? 'unverified' : reason === '-' ? 'verified' :
      reason === 'stopped' ? 'cancelled' : 'paused'
    const name = r.mode === 'other' ? 'B' : r.mode === 'preview' ? '-' : 'A'
    assert.deepEqual([r.state, r.reason, r.sent, r.verified, r.selected],
                     [state, reason, sent, verified, name], r.mode)
    assert.deepEqual([r.writesA, r.writesB], name === 'B' ? [0, sent] : [sent, 0], r.mode)
    assert.equal(r.verifiedMS.length, verified)
    if (!firstBuild && r.mode === 'noReceipt') assert.equal(r.lateMatch, false)
    if (reason === 'stopped') {
      assert.equal(r.sentAtStop, sent)
      assert.ok(Number.isFinite(r.stopMS) && r.stopMS >= 0 && r.stopMS <= 150)
    }
  }
  console.error('PASS', rows.length, 'native cases')
}
