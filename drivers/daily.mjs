import {capabilities,protocol} from './lease.mjs'
import {fingerprint} from '../core/bootstrap.mjs'
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {connect} from 'node:net'
import {mkdtemp,mkdir,rm,readFile,writeFile} from 'node:fs/promises'
import {existsSync,rmSync,readFileSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash,randomUUID} from 'node:crypto'
import {setTimeout as sleep} from 'node:timers/promises'
import {Fault,requireThat as check} from '../core/policy.mjs'
import {assertConsole} from './console.mjs'
import {auditPackage,releaseRevision,workerTools} from './pi-computer-use.mjs'

export const build=fingerprint()
const exec=promisify(execFile)
const dist=fileURLToPath(new URL('../dist/p6',import.meta.url))
const bundled=fileURLToPath(new URL('../vendor/pi-computer-use',import.meta.url))
const backend=existsSync(bundled)?bundled:join(dist,'node_modules/@injaneity/pi-computer-use')
export const platformEntry=join(backend,'src/platform/index.ts')
export const pinned='1a7f933ff872903e95fca9ce53151f3e68a073d58bfffe8bff25d5c2adf100c1'
const helper=join(homedir(),'Applications/Pi Skydive/pi-computer-use.app')
const binary=join(helper,'Contents/MacOS/bridge')
const extension=fileURLToPath(new URL('./pi-worker.ts',import.meta.url))
const pi=join(homedir(),'.pi/agent/install/releases/1.4.0/node_modules/.bin/pi')
const system=fileURLToPath(new URL('../native/.build/system/',import.meta.url))
export function dailyStatus(){
  const applications=existsSync(system+'SkydiveApps')
  const ready=existsSync(pi)&&existsSync(binary)&&
    existsSync(join(backend,'extensions/computer-use.ts'))
  const vision=existsSync(fileURLToPath(new URL('../native/.build/vision/LocalPreview',import.meta.url)))
  return {applications,ready,vision}
}

function command(path,cmd,signal){
  return new Promise((resolve,reject)=>{
    const socket=connect({path,signal})
    const fail=()=>{socket.destroy();reject(new Fault('helper_unavailable'))}
    socket.setTimeout(4500,fail)
    socket.on('error',fail).on('end',fail).on('close',()=>reject(new Fault('helper_unavailable')))
    socket.on('connect',()=>socket.write(JSON.stringify({cmd,id:'dive-local'})+'\n'))
    let data=''
    socket.setEncoding('utf8').on('data',chunk=>{
      data+=chunk
      if(data.length>65536)return fail()
      if(!data.includes('\n'))return
      try{
        const row=JSON.parse(data)
        if(!row.ok)return fail()
        resolve(row.result)
        socket.destroy()
      }catch{fail()}
    })
  })
}

// On a host crash the IPC disconnect is observable by the isolated Pi.
// Check the private directory and a per-run nonce before cleaning it up.
export async function closeOrphan(){
  const tmp=process.cwd(),path=join(tmp,'bridge.sock')
  const nonce=process.env.SKY_DAILY_NONCE
  if(!/^\/private\/tmp\/sky-daily-[a-zA-Z0-9]{6}$/.test(tmp)||!nonce||
    process.env.PI_CU_SOCKET_PATH!==path||process.env.TMPDIR!==tmp||
    (await readFile(join(tmp,'.owner'),'utf8'))!==nonce)return
  if(existsSync(path))await command(path,'shutdown').catch(()=>{})
  // Pi flushes its empty auth store as it exits. Remove it afterwards.
  process.once('exit',()=>{
    try{
      if(readFileSync(join(tmp,'.owner'),'utf8')===nonce)rmSync(tmp,{recursive:true,force:true})
    }catch{}
  })
}

export async function verifyDaily(signal,trace){
  check(process.platform==='darwin'&&dailyStatus().ready,'daily_not_installed')
  check(auditPackage(backend).revision===releaseRevision,'backend_drift')
  trace?.mark('packageChecked')
  const hash=createHash('sha256').update(await readFile(binary)).digest('hex')
  check(hash===pinned,'helper_changed')
  await exec('/usr/bin/codesign',['--verify','--strict',helper],{signal,timeout:5000})
  trace?.mark('signatureChecked')
}

// Start the approved helper only for the lifetime of a scoped window task.
// A fresh Pi process owns the nested calls. The host selects model-visible data.
export async function openDaily({signal,writes=false,browser=false,vision=false,flow=false,drive=false,images=false,native=false,trace,leaseId=randomUUID()}){
  check(!native||flow,'bad_scope')
  check(!drive||flow&&writes,'bad_scope')
  check(!vision||(!writes&&dailyStatus().vision),'vision_unavailable')
  await verifyDaily(signal,trace)
  assertConsole()
  const tmp=await mkdtemp('/private/tmp/sky-daily-')
  const path=join(tmp,'bridge.sock')
  trace?.mark('directoryReady')
  let worker,closed=false,seq=0,pending,ending,helperPid,clockOffset=0,generation=0,started=false
  const gone=pid=>{try{process.kill(pid,0);return false}catch(e){return e.code==='ESRCH'}}
  const health=async(s=signal)=>{
    s.throwIfAborted()
    check(!closed&&worker?.connected,'worker_unavailable')
    check(fingerprint()===build,'reload_required')
    assertConsole()
    const d=await command(path,'diagnostics',s)
    check(d.pid===helperPid&&d.executablePath===binary&&d.protocolVersion===6&&d.parentPid===1,'helper_changed')
    check(d.accessibility&&d.screenRecording,'permission_missing')
  }
  function fail(reason){
    const wait=pending
    pending=null
    wait?.reject(new Fault(reason))
  }
  function close(){
    if(ending)return ending
    closed=true
    const revoke=!!pending||signal.aborted
    fail('stopped')
    signal.removeEventListener('abort',close)
    ending=(async()=>{
      if(worker?.connected)worker.send({op:revoke?'REVOKE':'CLOSE',leaseId},()=>{})
      if(worker&&worker.exitCode===null&&!worker.signalCode){
        const exited=new Promise(resolve=>worker.once('exit',resolve))
        await Promise.race([exited,sleep(700,undefined,{ref:false})])
        if(worker.exitCode===null&&!worker.signalCode){
          worker.kill('SIGTERM')
          await Promise.race([exited,sleep(700,undefined,{ref:false})])
        }
      }
      if(existsSync(path))await command(path,'shutdown').catch(()=>{})
      for(let i=0;helperPid&&!gone(helperPid)&&i<30;i++)await sleep(50)
      if(worker&&worker.exitCode===null&&!worker.signalCode||helperPid&&!gone(helperPid)){
        trace?.mark('cleanupFailed')
        throw new Fault('cleanup_failed')
      }
      await rm(tmp,{recursive:true,force:true,maxRetries:2}).catch(()=>{throw new Fault('cleanup_failed')})
      trace?.mark('cleanupDone')
    })()
    ending.catch(()=>{})
    return ending
  }
  const receive=async (index,s,send,metrics=trace)=>{
    s.throwIfAborted()
    check(!closed&&worker.connected&&!pending,'worker_unavailable')
    const abort=()=>{fail('cancelled');void close()}
    s.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(()=>{fail('worker_timeout');void close()},send?.args?.mode==='visual'?55000:15000)
    try{
      return await new Promise((resolve,reject)=>{
        const requestId=randomUUID()
        const sent=performance.now()
        pending={index,resolve,reject,metrics,requestId,sent}
        if(send){
          send={...send,leaseId,generation,requestId}
          if(metrics&&metrics.enabled!==false)metrics.mark('ipcBytes',Buffer.byteLength(JSON.stringify(send)))
          if(send.name==='act_ui')metrics?.mark('ipcSend')
        }
        if(send)worker.send({...send,index},err=>{if(err)fail('worker_unavailable')})
      })
    }finally{clearTimeout(timer);s.removeEventListener('abort',abort)}
  }
  try{
    const nonce=randomUUID()
    await writeFile(join(tmp,'.owner'),nonce,{flag:'wx',mode:0o600})
    await mkdir(join(tmp,'agent'),{mode:0o700})
    signal.throwIfAborted()
    trace?.mark('helperStart')
    // Finish locating the just-launched child even on cancellation. Otherwise
    // shutdown can race socket creation and leave a detached helper behind.
    await exec('/usr/bin/open',['-n','-g',helper,'--args','serve','--socket',path],{timeout:6500})
    // Check promptly during normal startup, back off on a cold launch.
    for(let i=0;i<88&&!existsSync(path);i++)await sleep(i<8?12:100)
    const info=await command(path,'diagnostics')
    check(info.protocolVersion===6&&info.parentPid===1&&info.executablePath===binary,'helper_changed')
    check(Number.isSafeInteger(info.pid)&&info.pid>1,'helper_changed')
    helperPid=info.pid
    trace?.mark('helperReady')
    check(info.accessibility&&info.screenRecording,'permission_missing')
    signal.throwIfAborted()
    const required=workerTools(writes,native)
    const env={HOME:homedir(),PATH:'/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:tmp,TERM:'xterm-256color',
      PI_OFFLINE:'1',PI_CODING_AGENT_DIR:join(tmp,'agent'),PI_CU_SOCKET_PATH:path,
      PI_COMPUTER_USE_HELPER_APP_PATH:helper,PI_COMPUTER_USE_CURSOR_OVERLAY:'false',
      PI_COMPUTER_USE_HEADLESS:String(!drive),PI_COMPUTER_USE_BROWSER_USE:String(browser),
      SKY_VISUAL_METRICS:trace?.enabled?'1':'0',
      SKY_DAILY_FLOW:flow?drive?'drive':'flow':'',SKY_DAILY_IMAGES:String(flow&&images),SKY_DAILY_NATIVE:String(native),
      SKY_LEASE_ID:leaseId,SKY_DAILY_NONCE:nonce,SKY_DAILY_ACCESS:writes?'write':vision?'vision':'read'}
    trace?.mark("workerStart")
    worker=spawn(process.execPath,[pi,'--no-session','--no-context-files','--no-extensions','--no-mcp',
      '--no-skills','--no-themes','--no-prompt-templates','--no-builtin-tools',
      '--tools',['dive_local',...required].join(','),'-e',join(backend,'extensions/computer-use.ts'),
      '-e',extension,'--model','dive-local/worker','--mode','text','-p','local'],
      {cwd:tmp,env,stdio:['ignore','ignore','ignore','ipc']})
    worker.on('error',()=>{fail('worker_unavailable');void close()})
    worker.on('disconnect',()=>{fail('worker_unavailable');void close()})
    worker.on('exit',()=>{fail('worker_unavailable');void close()})
    worker.on('message',row=>{
      if(!pending||row?.index!==pending.index||row.leaseId!==leaseId||
          row.index&&(row.generation!==generation||row.requestId!==pending.requestId)){
        fail('ipc_sequence');void close();return
      }
      const wait=pending
      pending=null
      if(wait.metrics&&wait.metrics.enabled!==false){
        wait.metrics.mark('ipcBytes',Buffer.byteLength(JSON.stringify(row)))
        if(Number.isFinite(row.dispatched))wait.metrics.mark('workerDispatch',1,row.dispatched+clockOffset)
        for(const key of ['visualSamples','visualBurst','visualOCR','visualBlink']){
          if(Number.isFinite(row.metrics?.[key]))wait.metrics.mark(key,row.metrics[key])
        }
        if(row.rss)wait.metrics.mark('rss',row.rss)
        if(row.value?.ack==='BEGIN'){
          const error=(performance.now()-wait.sent)/2
          clockOffset=wait.sent+error-row.value.at
          wait.metrics.mark('clockError',error)
        }
      }
      if(row.error)wait.reject(new Fault(flow&&typeof row.error==='string'&&/^[a-z_]{1,40}$/.test(row.error)?row.error:'backend_error'))
      else wait.resolve(row.value)
    })
    signal.addEventListener('abort',close,{once:true})
    const hello=await receive(0,signal)
    check(hello?.build===build,'reload_required')
    check(hello.revision===releaseRevision,'backend_drift')
    const capability=capabilities(env)
    check(hello.protocol===protocol&&hello.pid===worker.pid&&hello.capability===capability,'ipc_protocol')
    trace?.mark('workerHello')
    async function begin(scope,s=signal,metrics=trace){
      check(!started,'lease_busy')
      await health(s)
      generation++
      const ack=await receive(++seq,s,{op:'BEGIN',scope,capability},metrics)
      check(ack.ack==='BEGIN','ipc_protocol')
      started=true
    }
    async function end(s,metrics){
      check(started,'lease_invalid')
      const ack=await receive(++seq,s,{op:'END'},metrics)
      check(ack.ack==='END','ipc_protocol')
      started=false
    }
    if(!flow)await begin(null)
    return {close,begin,end,health,get closed(){return closed},invoke:async(name,args,s,metrics=trace)=>{
      check(started&&required.includes(name),'unexpected_tool')
      if(name==='act_ui')await health(s)
      else assertConsole()
      metrics?.mark(name==='act_ui'?'axWrite':'axRead')
      return receive(++seq,s,{op:'CALL',name,args},metrics)
    }}
  }catch(e){
    await close()
    throw e instanceof Fault?e:new Fault('daily_unavailable')
  }
}
