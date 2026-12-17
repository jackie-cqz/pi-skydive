import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { Fault,requireThat } from '../core/policy.mjs'
import { selector } from '../core/task-v2.mjs'
import { normal } from '../core/observe.mjs'

const names=new Map([['微信','com.tencent.xinWeChat'],['wechat','com.tencent.xinWeChat'],
  ['计算器','com.apple.calculator'],['calculator','com.apple.calculator']])
export function namedApplication(goal) {
  const m=/^(?:请|帮我|请帮我)?(?:打开|启动|显示|切换到|open |launch |activate )\s*(?:(?:我的?)?(?:底下栏|底部栏|程序坞|Dock)(?:里|上)?的?\s*)?[「“"]?([^"「」“”。]+)[」”"]?。?$/iu.exec(goal)
  if(!m) return
  const name=m[1].trim()
  requireThat(name && !/第.{1,6}个|左数|右数|某一个|某个|任意|然后|并且|接着|^(?:底下栏|程序坞|Dock)$/iu.test(name),'unclear_app')
  return name
}
export function appGoal(raw) {
  if(raw.op!=='task'||raw.steps||raw.until||raw.constraints?.length) return
  const name=namedApplication(raw.goal)
  if(!name) return
  const lookup=s=>names.get(normal(s))??selector(s).bundleId??s
  const query=lookup(name)
  requireThat(normal(query)===normal(lookup(raw.appHint)),'unclear_app')
  return {query,name}
}

const root=new URL('../native/.build/system/',import.meta.url)
async function systemTool(input,signal) {
  const path=fileURLToPath(new URL('SkydiveApps',root))
  const checksum=await readFile(new URL('SHA256SUMS',root),'utf8')
  requireThat(createHash('sha256').update(await readFile(path)).digest('hex')===checksum.split(' ')[0],'bad_checksum')
  function call(name,args,data) {
    return new Promise((resolve,reject)=>{
      const p=execFile(name,args,{signal,timeout:12000,maxBuffer:65536},(err,stdout)=>err?reject(new Fault('system_failed')):resolve(stdout))
      p.stdin.on('error',()=>{})
      p.stdin.end(data)
    })
  }
  await call('/usr/bin/codesign',['--verify','--strict',path])
  signal.throwIfAborted()
  return JSON.parse(await call(path,[],JSON.stringify(input)+'\n'))
}

// No enumeration command. Only a single application named by the user can
// be matched. Each state transition gets its own local approval and receipt.
export async function presentApp(target,{signal,confirm,call=systemTool,simulated=false}) {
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
    return a
  }
  const labels={launch:'启动',show:'显示',activate:'切到前台'}
  try {
    requireThat(await confirm('仅在本机查找应用？',target.name),'cancelled')
    let app=await one()
    for(const operation of ['launch','show','activate']) {
      const needed=operation==='launch'?app.pid==null:operation==='show'?app.hidden:!app.front
      if(!needed) continue
      const prompt=JSON.stringify([app.name,app.bundle,app.path,app.pid])
      requireThat(await confirm('允许本次'+labels[operation]+'？',prompt),'cancelled')
      const fresh=await one()
      requireThat(fresh.token===app.token && fresh.hidden===app.hidden && fresh.front===app.front,'app_changed')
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
