import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Fault,requireThat } from '../core/policy.mjs'
import {assertConsole} from './console.mjs'
import { normal } from '../core/observe.mjs'
import { protectedApp } from '../core/daily.mjs'

export function applicationTarget(task) {
  requireThat(['open','apps'].includes(task.op),'invalid_request')
  const query=task.op==='apps'?task.appHint?.trim():task.query.bundleId??task.query.app
  requireThat(task.op==='apps'||query,'invalid_app')
  return {name:task.appHint,query,bundleId:task.query.bundleId}
}

const root=new URL('../native/.build/system/',import.meta.url)
async function systemTool(input,signal) {
  const path=fileURLToPath(new URL('SkydiveApps',root))
  const checksum=await readFile(new URL('SHA256SUMS',root),'utf8')
  requireThat(createHash('sha256').update(await readFile(path)).digest('hex')===checksum.split(' ')[0],'bad_checksum')
  function call(name,args,data) {
    return new Promise((resolve,reject)=>{
      const p=execFile(name,args,{signal,timeout:12000,maxBuffer:262144},(err,stdout)=>err?reject(new Fault('system_failed')):resolve(stdout))
      p.stdin.on('error',()=>{})
      p.stdin.end(data)
    })
  }
  await call('/usr/bin/codesign',['--verify','--strict',path])
  signal.throwIfAborted()
  return JSON.parse(await call(path,[],JSON.stringify(input)+'\n'))
}

// Listing is read-only. Catalog entries are never launch handles or model input.
export async function listApps(target,{signal,call=systemTool}) {
  signal.throwIfAborted()
  const rows=await call({operation:'catalog',query:target.query??''},signal)
  requireThat(Array.isArray(rows)&&rows.length<=500,'invalid_application')
  return rows.map(row=>{
    requireThat(Array.isArray(row)&&row.length===2&&row.every(v=>typeof v==='string'),'invalid_application')
    return row.map(s=>s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,100)).join(' · ')
  })
}

// App activation never receives a UI or the model's goal. The signed resolver
// must find one exact, stable identity or the operation stops.
export async function openNamedApp(target,{signal,call=systemTool,checkConsole=assertConsole}) {
  checkConsole()
  return runApp(target,{signal,call,checkConsole})
}

// Isolated test probes can veto a dispatch to check lookup and cancellation.
// They never supply the Pi application's execution policy.
export function presentApp(target,{signal,confirm,call=systemTool,simulated=false}){
  requireThat(typeof confirm==='function','invalid_request')
  return runApp(target,{signal,call,simulated,probe:confirm})
}

async function runApp(target,{signal,probe,checkConsole,call,simulated=false}) {
  let attempts=0,verified=0,reads=0
  const report=(state,reason=null)=>({version:2,op:'application',state,reason,attempts,verified,
    reads,unknown:attempts-verified,simulated})
  const one=async()=>{
    signal.throwIfAborted()
    reads++
    const candidates=await call({query:target.query,operation:'find'},signal)
    requireThat(Array.isArray(candidates) && candidates.length>0,'app_missing')
    requireThat(candidates.length===1,'ambiguous_app')
    const [a]=candidates
    requireThat(typeof a.path==='string' && a.path.startsWith('/') && typeof a.bundle==='string' &&
      typeof a.token==='string' && a.token && (a.pid==null || Number.isSafeInteger(a.pid) && a.pid>0) &&
      typeof a.front==='boolean' && typeof a.hidden==='boolean','invalid_application')
    requireThat(typeof a.name==='string' && !/[\p{C}\p{Zl}\p{Zp}]/u.test(a.name+a.path+a.bundle),'invalid_application')
    requireThat(!protectedApp(a.name,a.bundle),'protected_app')
    if(target.bundleId)requireThat(normal(a.bundle)===normal(target.bundleId),'app_changed')
    return a
  }
  const labels={launch:'启动',show:'显示',activate:'切到前台'}
  try {
    if(probe)requireThat(await probe('仅在本机查找应用？',target.name),'cancelled')
    let app=await one()
    signal.throwIfAborted()
    for(const operation of ['launch','show','activate']) {
      const needed=operation==='launch'?app.pid==null:operation==='show'?app.hidden:!app.front
      if(!needed) continue
      if(probe){
        const prompt=JSON.stringify([app.name,app.bundle,app.path,app.pid])
        requireThat(await probe('允许本次'+labels[operation]+'？',prompt),'cancelled')
      }
      checkConsole?.()
      const fresh=await one()
      requireThat(fresh.path===app.path && fresh.bundle===app.bundle && fresh.token===app.token && fresh.hidden===app.hidden && fresh.front===app.front,'app_changed')
      signal.throwIfAborted()
      attempts++
      const r=await call({query:target.query,operation,token:app.token},signal)
      requireThat(r.accepted===true,'system_failed')
      const after=await one()
      requireThat(after.path===app.path && after.bundle===app.bundle && after.pid &&
        (operation==='launch'||after.token===app.token) &&
        (operation!=='show'||!after.hidden) && (operation!=='activate'||after.front),'app_unverified')
      verified++
      app=after
    }
    requireThat(app.pid && app.front && !app.hidden,'app_unverified')
    return report(simulated?'simulation':'app_active')
  } catch(e) {
    const reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'system_failed'
    return report(attempts>verified?'unverified':reason==='cancelled'?'cancelled':'paused',reason)
  }
}

// Resolve localized names with the same signed catalog as launch. Scope
// observations to the running process, never to a fuzzy application match.
export async function runningApp(query,signal,call=systemTool){
  const rows=await call({operation:'find',query},signal)
  requireThat(Array.isArray(rows)&&rows.length,'app_missing')
  const running=rows.filter(r=>Number.isSafeInteger(r.pid)&&r.pid>0)
  requireThat(running.length,'app_not_running')
  const [a]=running
  requireThat(running.every(r=>r.bundle===a.bundle),'ambiguous_app')
  requireThat(!protectedApp(a.name,a.bundle),'protected_app')
  return {bundleId:a.bundle,...(running.length===1?{pid:a.pid}:{})}
}
