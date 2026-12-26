import {setTimeout as sleep} from 'node:timers/promises'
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

// Listing is read-only. Only display names and bundle IDs leave the catalog.
export async function listApps(target,{signal,call=systemTool,structured=false}) {
  signal.throwIfAborted()
  const rows=await call({operation:'catalog',query:target.query??''},signal)
  requireThat(Array.isArray(rows)&&rows.length<=500,'invalid_application')
  return rows.map(row=>{
    requireThat(Array.isArray(row)&&row.length===2&&row.every(v=>typeof v==='string'),'invalid_application')
    const [app,bundleId]=row.map(s=>s.replace(/[\p{C}\p{Zl}\p{Zp}]/gu,' ').slice(0,100))
    return structured?{app,bundleId}:[app,bundleId].join(' · ')
  })
}

// App activation never receives a UI or the model's goal. The signed resolver
// must find one exact, stable identity or the operation stops.
export async function openNamedApp(target,{signal,call=systemTool,checkConsole=assertConsole,reopenTokens}) {
  checkConsole()
  return runApp(target,{signal,call,checkConsole,reopenTokens})
}

// Isolated test probes can veto a dispatch to check lookup and cancellation.
// They never supply the Pi application's execution policy.
export function presentApp(target,{signal,confirm,call=systemTool,simulated=false}){
  requireThat(typeof confirm==='function','invalid_request')
  return runApp(target,{signal,call,simulated,probe:confirm})
}

async function runApp(target,{signal,probe,checkConsole,call,simulated=false,reopenTokens}) {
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
    const wasRunning=!!app.pid
    let reopened=false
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
      const restore=operation==='activate'&&reopenTokens&&fresh.canRestore===true&&
        fresh.visibleWindow===false&&app.visibleWindow===false&&!reopenTokens.has(app.token)
      if(restore)reopenTokens.add(app.token)
      const r=await call({query:target.query,operation:restore?'restore':operation,token:app.token},signal)
      if(restore)reopened=r.accepted===true
      requireThat(r.accepted===true,'system_failed')
      const after=await one()
      requireThat(after.path===app.path && after.bundle===app.bundle && after.pid &&
        (operation==='launch'||after.token===app.token) &&
        (operation!=='show'||!after.hidden) && (operation!=='activate'||after.front),'app_unverified')
      verified++
      app=after
    }
    requireThat(app.pid && app.front && !app.hidden,'app_unverified')
    // Only an explicit V3 open may request a Dock-style reopen. Never
    // promote observe/list into a write, or launch a second instance.
    // An activation can precede the window-server update. Give an existing
    // window a chance to reappear before requesting a Dock-style reopen.
    const waitForWindow=async(count,ms)=>{
      for(let i=0;i<count&&app.visibleWindow===false;i++){
        await sleep(ms,undefined,{signal})
        const fresh=await one()
        requireThat(fresh.token===app.token&&fresh.pid===app.pid&&fresh.front&&!fresh.hidden,'app_changed')
        app=fresh
      }
    }
    if(reopenTokens&&!wasRunning)await waitForWindow(6,250)
    else if(reopenTokens&&verified)await waitForWindow(2,100)
    if(reopenTokens&&wasRunning&&app.visibleWindow===false&&!reopenTokens.has(app.token)){
      const fresh=await one()
      requireThat(fresh.token===app.token&&fresh.front&&!fresh.hidden&&fresh.pid===app.pid,'app_changed')
      if(fresh.visibleWindow===false){
        checkConsole()
        signal.throwIfAborted()
        reopenTokens.add(app.token)
        attempts++
        const r=await call({query:target.query,operation:'reopen',token:app.token},signal)
        requireThat(typeof r.accepted==='boolean','system_failed')
        reopened=r.accepted
        if(!reopened)attempts--
        const after=await one()
        requireThat(after.token===app.token&&after.pid===app.pid&&after.front&&!after.hidden,'app_unverified')
        if(reopened)verified++
        app=after
        if(reopened)await waitForWindow(2,120)
      }else app=fresh
    }
    const result=report(simulated?'simulation':'app_active')
    // Pass signed launch evidence to the immediate window lookup only.
    // Non-enumerable so it cannot be spread into tool history or metrics.
    if(!simulated&&!probe&&/^[a-f0-9]{64}$/.test(app.instance??'')){
      const process=processForWindow({bundleId:app.bundle,pid:app.pid,instances:[app]},app.pid)
      Object.defineProperty(result,'process',{value:process})
    }
    if(reopenTokens&&typeof app.visibleWindow==='boolean'){
      result.visibleWindow=app.visibleWindow
      result.reopened=reopened
    }
    return result
  } catch(e) {
    const reason=signal.aborted?'cancelled':e instanceof Fault?e.message:'system_failed'
    return report(attempts>verified?'unverified':reason==='cancelled'?'cancelled':'paused',reason)
  }
}

// The signed helper can restrict exact alias matching to running apps.
// Older builds reject this read-only operation. Use the full catalog then,
// and on misses to distinguish an uninstalled app from a closed one.
export async function runningDesktopApp(query,signal,call=systemTool){
  return runningApp(query,signal,async(input,s)=>{
    let rows
    try{rows=await call({...input,operation:'running'},s)}
    catch(e){
      s.throwIfAborted()
      if(!(e instanceof Fault)||e.message!=='system_failed')throw e
      return call(input,s)
    }
    s.throwIfAborted()
    return Array.isArray(rows)&&rows.length===0?call(input,s):rows
  })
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
  const process={bundleId:a.bundle,...(running.length===1?{pid:a.pid}:{})}
  // Keep resolver evidence private. Multiple signed instances may share a
  // bundle (e.g. browser profiles). Only a selected window can resolve the PID.
  const instances=running.filter(r=>/^[a-f0-9]{64}$/.test(r.instance??''))
  Object.defineProperty(process,'instances',{value:instances})
  if(running.length===1)return processForWindow(process,a.pid)
  return process
}

export function processForWindow(app,pid){
  if(!pid||!app.instances)return app
  const found=app.instances.filter(p=>p.pid===pid&&p.bundle===app.bundleId)
  if(found.length!==1)return app
  return Object.defineProperties({bundleId:app.bundleId,pid},{
    front:{value:found[0].front===true&&!found[0].hidden},processStart:{value:found[0].instance},path:{value:found[0].path}
  })
}
