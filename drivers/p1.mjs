// One run, one local helper. Only a heartbeat and unconditional stop can reach it.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { strict as assert } from 'node:assert'

const [, , mode, app] = process.argv
assert.ok(['demo', 'verify', 'disconnect', 'silence'].includes(mode))
const root = mkdtempSync('/tmp/pi-dive-')
const address = root + '/host.sock'
const secret = randomBytes(32).toString('hex')
const config = root + '/session'
const log = root + '/output'
const results = []
let peer, beat, deadline, protocolError, stopping = false

const server = createServer(socket => {
  socket.on('error', () => socket.destroy())
  socket.setEncoding('utf8')
  socket.setTimeout(3000, () => socket.destroy())
  let buffer = ''
  socket.on('data', chunk => {
    buffer += chunk
    if (buffer.length > 8192) return socket.destroy()
    while (buffer.includes('\n')) {
      const i = buffer.indexOf('\n')
      const line = buffer.slice(0, i)
      buffer = buffer.slice(i + 1)
      if (socket !== peer) {
        if (stopping || peer || line !== secret) return socket.destroy()
        peer = socket
        socket.setTimeout(0)
        server.close()
        rmSync(config)
        socket.write('G')
        beat = setInterval(() => { if (!socket.destroyed) socket.write('H') }, 250)
        continue
      }
      try {
        const row = JSON.parse(line)
        if (row.event === 'first') {
          clearInterval(beat)
          if (mode === 'disconnect') socket.end()
          continue
        }
        results.push(row)
        console.log(JSON.stringify(row))
      } catch {
        protocolError = true
        socket.destroy()
      }
    }
  })
})

function stop() {
  if (stopping) return
  stopping = true
  clearInterval(beat)
  if (peer?.writable) peer.write('S')
}

try {
  writeFileSync(config, address + '\n' + secret + '\n', {mode: 0o600})
  writeFileSync(log, '', {mode: 0o600})
  server.listen(address)
  await once(server, 'listening')
  chmodSync(address, 0o600)
  const launch = spawn('/usr/bin/open', ['-gnW', '--stdin', config, '--stdout', log, app, '--args', mode],
    {stdio: ['ignore', 'ignore', 'inherit']})
  process.on('SIGINT', stop)
  process.on('SIGTERM', stop)
  deadline = setTimeout(() => { stop(); launch.kill() }, 95000)
  const [code] = await once(launch, 'close')
  assert.equal(code, 0, 'Launch Services failed')
  if (peer && !peer.destroyed && !peer.readableEnded) await once(peer, 'close')
  const fallback = readFileSync(log, 'utf8').trim()
  if (mode === 'disconnect' && fallback.startsWith('{')) {
    const row = JSON.parse(fallback)
    results.push(row)
    console.log(JSON.stringify(row))
  } else if (fallback) {
    throw Error(fallback === 'untrusted' ? 'Grant accessibility access to Pi Dive Helper' : 'Helper failed')
  }
  assert.ok(peer && !protocolError && results.length, 'No valid helper report')
  if (mode === 'demo') {
    assert.equal(results.length, 1)
    assert.equal(results[0].mode, mode)
  } else {
    const { validate } = await import('../bench/p1/check.mjs')
    validate(mode, results)
  }
} finally {
  clearTimeout(deadline)
  clearInterval(beat)
  peer?.destroy()
  if (server.listening) server.close()
  rmSync(root, {recursive: true, force: true})
}
