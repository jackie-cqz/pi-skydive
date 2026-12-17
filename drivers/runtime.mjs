import { execFile, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { mkdtemp, readFile, writeFile, rm, chmod } from 'node:fs/promises'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Fault, requireThat } from '../core/policy.mjs'

const exec = promisify(execFile)
const directory = fileURLToPath(new URL('../native/.build/runtime/', import.meta.url))
const app = directory + 'Pi Skydive.app'
const binary = app + '/Contents/MacOS/Skydive'

async function validateApp(directory, app, binary) {
  requireThat(process.platform === 'darwin', 'unsupported_os')
  try {
    const expected = (await readFile(directory + 'SHA256SUMS', 'utf8')).split(' ')[0]
    const hash = createHash('sha256').update(await readFile(binary)).digest('hex')
    requireThat(hash === expected, 'bad_checksum')
    await exec('/usr/bin/codesign', ['--verify', '--strict', app], {timeout: 5000})
  } catch (err) {
    if (err instanceof Fault) throw err
    throw new Fault(err.code === 'ENOENT' ? 'missing_helper' : 'bad_signature')
  }
}

export async function doctor(request = false) {
  let ready = false, status
  try {
    await validateApp(directory, app, binary)
    const root = await mkdtemp('/tmp/pi-dive-')
    try {
      const log = root + '/status'
      await writeFile(log, '', {mode: 0o600})
      await exec('/usr/bin/open', ['-gnW','--stdout',log,app,'--args',request ? 'request' : 'status'], {timeout: 12000})
      const reply = (await readFile(log, 'utf8')).trim()
      requireThat(/^V1 (trusted|untrusted|requested)$/.test(reply), 'protocol_version')
      status = reply.split(' ')[1]
      ready = status === 'trusted'
    } finally { await rm(root, {recursive: true, force: true}) }
  } catch (e) { status = e instanceof Fault ? e.message : 'launch_failed' }
  return {ready, status, protocol: 1, app}
}

function deferred() {
  const d = Promise.withResolvers()
  d.promise.catch(() => {})
  return d
}

export async function openNative(task, {signal, test, onGate} = {}) {
  if (test) requireThat(task.kind === 'form' &&
    ['normal','other','tamper','replace','duplicateField','close','stall','noReceipt',
      'sameTitle','popup','unexpectedField','reopen','focusEvent','permissionEvent','disconnectEvent',
      'beforeLine','checked','inFlight','readback','fullQueue'].includes(test))
  if (onGate) requireThat(['beforeLine','checked','inFlight','readback','fullQueue'].includes(test))
  await validateApp(directory, app, binary)
  const driver = await connect(task, signal, config => spawn('/usr/bin/open',
    ['-gnW','--stdin',config,app,'--args',test ? 'test' : 'run',test ?? task.expression ?? 'form'],
    {stdio:'ignore'}), onGate)
  driver.requiresFormAudit = task.kind === 'form'
  return driver
}

export function desktopSetup(task) {
  requireThat(task.kind === 'desktop' && task.spec.steps.length === task.steps.length,'invalid_desktop_plan')
  const bytes = Buffer.from(JSON.stringify(task.spec))
  requireThat(bytes.length <= 16384,'invalid_desktop_plan')
  const size = Buffer.alloc(4)
  size.writeUInt32BE(bytes.length)
  return Buffer.concat([size,bytes])
}

export async function openDesktop(task, {signal} = {}) {
  const root = fileURLToPath(new URL('../native/.build/desktop/', import.meta.url))
  const bundle = root + 'Pi Skydive Desktop.app'
  await validateApp(root,bundle,bundle+'/Contents/MacOS/Desktop')
  const setup = desktopSetup(task)
  return connect(task,signal,config=>spawn('/usr/bin/open',
    ['-gnW','--stdin',config,bundle,'--args','session'],{stdio:'ignore'}),undefined,setup)
}

// Exported separately for the real socket test with a non-AX Swift peer.
export async function connect(task, signal, launch, onGate, setup) {
  signal?.throwIfAborted()
  const root = await mkdtemp('/tmp/pi-dive-')
  const address = root + '/host.sock', config = root + '/session'
  const token = randomBytes(32).toString('hex')
  const ready = deferred()
  const drained = deferred()
  let socket, child, timer, beat, receiver, pending, failure, finished = false, closed = false
  let verified = 0, stopSent = false
  const audit = {}
  let gateAt
  const fail = reason => {
    if (failure || finished || closed) return
    failure = new Fault(reason)
    pending?.reject(failure)
    ready.reject(failure)
    receiver?.(reason)
  }
  const stop = () => {
    if (!finished && !stopSent && socket?.writable) {
      stopSent = true
      socket.write('S')
    }
    clearInterval(beat)
    fail('stopped')
  }
  const server = createServer(peer => {
    peer.setEncoding('utf8')
    peer.on('error', () => peer.destroy())
    peer.setTimeout(3000, () => peer.destroy())
    peer.on('close', () => {
      if (peer === socket) {
        drained.resolve()
        fail('disconnected')
      }
    })
    let buffer = ''
    peer.on('data', chunk => {
      buffer += chunk
      if (buffer.length > 4096) return peer.destroy()
      while (buffer.includes('\n')) {
        const i = buffer.indexOf('\n')
        const line = buffer.slice(0, i)
        buffer = buffer.slice(i + 1)
        if (peer !== socket) {
          if (socket || failure || line !== token) return peer.destroy()
          socket = peer
          server.close()
          peer.setTimeout(0)
          rm(config, {force: true}).catch(stop)
          socket.write(setup ? Buffer.concat([Buffer.from('G'),setup]) : 'G')
          beat = setInterval(() => { if (socket.writable) socket.write('H') }, 250)
          continue
        }
        try {
          const r = JSON.parse(line)
          if (r.event === 'ready') {
            requireThat(r.protocol === 1 && r.count === task.steps.length, 'protocol_version')
            ready.resolve()
          } else if (r.event === 'gate' && onGate && !gateAt) {
            gateAt = process.hrtime.bigint()
            onGate()
          } else if (r.event === 'revoked' && gateAt && onGate) {
            requireThat([r.elapsedNs,r.startCount,r.atRevoke].every(Number.isSafeInteger))
            audit.hostMs = Number(process.hrtime.bigint() - gateAt) / 1e6
            audit.swiftMs = r.elapsedNs / 1e6
            audit.startCount = r.startCount
            audit.atRevoke = r.atRevoke
          } else if (r.event === 'audit') {
            requireThat([r.writes,r.other].every(Number.isSafeInteger))
            audit.writes = r.writes
            audit.other = r.other
          } else if (r.event === 'late') {
            audit.lateMatch = r.match === true
          } else if (r.event === 'stop') {
            if (Number.isInteger(r.sent) && Number.isInteger(r.verified)) {
              audit.sent = r.sent
              audit.verified = r.verified
            }
            fail(['stopped','timeout','lostBinding','changed','ambiguous','expired','untrusted','busy',
              'uncertain','disconnected','notArmed','hostTimeout','invalidPlan','outOfOrder'].includes(r.reason)
              ? r.reason : 'target_changed')
          } else if (r.event === 'refresh') {
            if (pending || !receiver) fail('target_changed')
            else receiver('refresh')
          } else {
            requireThat(r.event === 'receipt' && pending && r.epoch === pending.epoch &&
              r.verified === pending.seq && r.goal === pending.final, 'evidence')
            verified = r.verified
            finished = r.goal
            pending.resolve({verified, epoch:r.epoch, goal:r.goal})
            pending = null
          }
        } catch { fail('protocol') }
      }
    })
  })
  const close = async () => {
    if (closed) return
    if (!finished) stop()
    closed = true
    signal?.removeEventListener('abort', stop)
    clearInterval(beat)
    clearTimeout(timer)
    if (server.listening) server.close()
    socket?.end()
    if (child && child.exitCode === null && child.signalCode === null) {
      const kill = setTimeout(() => child.kill(), 2500)
      await once(child, 'close').catch(() => {})
      clearTimeout(kill)
    }
    // Child exit and socket EOF are independent. Drain final audit and stop frames first.
    if (socket && !socket.destroyed) {
      const limit = setTimeout(() => socket.destroy(), 500)
      await drained.promise
      clearTimeout(limit)
    }
    await rm(root, {recursive: true, force: true})
  }
  const request = (epoch, seq, ref) => {
    if (failure) throw failure
    requireThat(!pending && !finished && !closed && socket?.writable, 'disconnected')
    const d = deferred()
    pending = {...d, epoch, seq, final: ref === 'finish'}
    socket.write('V1 ' + epoch + ' ' + seq + ' ' + ref + '\n')
    return d.promise
  }
  try {
    await writeFile(config, address + '\n' + token + '\n', {mode: 0o600})
    server.listen(address)
    await once(server, 'listening')
    await chmod(address, 0o600)
    signal?.throwIfAborted()
    signal?.addEventListener('abort', stop, {once:true})
    timer = setTimeout(() => fail('selection_timeout'), 70000)
    child = launch(config)
    child.once('error', () => fail('launch_failed'))
    child.once('close', () => { if (!socket) fail('launch_failed') })
    await ready.promise
    clearTimeout(timer)
    return {
      subscribe(fn) { receiver = fn; if (failure) fn(failure.message); return () => { receiver = null } },
      snapshot: epoch => request(epoch, verified, 'snapshot'),
      wait: (seq, epoch) => request(epoch, seq, 'wait'),
      apply: ({seq,ref}, epoch) => {
        requireThat(seq === verified + 1 && task.steps[seq-1]?.ref === ref, 'denied_action')
        return request(epoch, seq, ref)
      },
      finish: epoch => request(epoch, verified, 'finish'),
      stop, close, audit
    }
  } catch (e) {
    await close()
    throw e instanceof Fault ? e : new Fault('launch_failed')
  }
}
