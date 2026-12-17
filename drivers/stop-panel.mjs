import { execFile,spawn } from 'node:child_process'
import { promisify } from 'node:util'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { Fault,requireThat } from '../core/policy.mjs'

export async function startStopPanel(onStop,signal) {
  const dir=new URL('../native/.build/system/',import.meta.url)
  const binary=fileURLToPath(new URL('SkydiveStop',dir))
  const checksum=await readFile(new URL('STOP.SHA256SUMS',dir),'utf8')
  requireThat(createHash('sha256').update(await readFile(binary)).digest('hex')===checksum.split(' ')[0],'bad_checksum')
  await promisify(execFile)('/usr/bin/codesign',['--verify','--strict',binary],{timeout:3000,signal})
  signal.throwIfAborted()
  const child=spawn(binary,['session'],{stdio:['pipe','pipe','ignore']})
  return monitorPanel(child,onStop,signal)
}

export async function monitorPanel(child,onStop,signal) {
  const ready=Promise.withResolvers()
  let started=false,closed=false
  const lines=createInterface({input:child.stdout})
  const timeout=setTimeout(()=>stop(),3500)
  function close() {
    if(closed)return
    closed=true
    signal.removeEventListener('abort',stop)
    clearTimeout(timeout);lines.close()
    if(child.stdin.writable)child.stdin.end('CLOSE\n')
    if(child.exitCode==null) {
      const kill=setTimeout(()=>child.kill(),1500)
      kill.unref()
      child.once('exit',()=>clearTimeout(kill))
    }
    if(!started) ready.reject(new Fault('panel_unavailable'))
  }
  function stop() {
    if(closed)return
    close();onStop()
  }
  signal.addEventListener('abort',stop,{once:true})
  child.on('error',stop);child.stdin.on('error',stop)
  child.once('exit',stop);lines.on('close',stop)
  lines.on('line',line=>{
    if(!started && line==='READY') {
      clearTimeout(timeout);started=true;ready.resolve()
    } else stop()
  })
  if(signal.aborted)stop()
  await ready.promise
  signal.throwIfAborted()
  return {close,clear:()=>{if(!closed)child.stdin.write('CLEAR\n')},
    mark:rect=>{
      const points=[rect.x,rect.y,rect.width,rect.height]
      requireThat(!closed && points.every(Number.isFinite),'invalid_geometry')
      child.stdin.write('MARK '+points.join(' ')+'\n')
    }}
}
