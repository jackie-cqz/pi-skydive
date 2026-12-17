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
import {auditPackage,releaseRevision} from './pi-computer-use.mjs'

export const build=fingerprint()
const exec=promisify(execFile)
const dist=fileURLToPath(new URL('../dist/p6',import.meta.url))
const bundled=fileURLToPath(new URL('../vendor/pi-computer-use',import.meta.url))
const backend=existsSync(bundled)?bundled:join(dist,'node_modules/@injaneity/pi-computer-use')
export const platformEntry=join(backend,'src/platform/index.ts')
const pinned='1a7f933ff872903e95fca9ce53151f3e68a073d58bfffe8bff25d5c2adf100c1'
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

export async function verifyDaily(signal){
  check(process.platform==='darwin'&&dailyStatus().ready,'daily_not_installed')
  check(auditPackage(backend).revision===releaseRevision,'backend_drift')
  const hash=createHash('sha256').update(await readFile(binary)).digest('hex')
  check(hash===pinned,'helper_changed')
  await exec('/usr/bin/codesign',['--verify','--strict',helper],{signal,timeout:5000})
}

// Start the approved helper only for the lifetime of a scoped window task.
// A fresh Pi process owns the nested calls. The host selects model-visible data.
export async function openDaily({signal,writes=false,browser=false,vision=false,flow=false,drive=false,images=false}){
  check(!drive||flow&&writes,'bad_scope')
  check(!vision||(!writes&&dailyStatus().vision),'vision_unavailable')
  await verifyDaily(signal)
  assertConsole()
  const tmp=await mkdtemp('/private/tmp/sky-daily-')
  const path=join(tmp,'bridge.sock')
  let worker,closed=false,seq=0,pending,ending
  function fail(reason){
    const wait=pending
    pending=null
    wait?.reject(new Fault(reason))
  }
  function close(){
    if(ending)return ending
    closed=true
    fail('stopped')
    signal.removeEventListener('abort',close)
    ending=(async()=>{
      if(worker?.connected)worker.send({close:true},()=>{})
      if(worker&&worker.exitCode===null&&!worker.signalCode){
        const exited=new Promise(resolve=>worker.once('exit',resolve))
        await Promise.race([exited,sleep(700)])
        if(worker.exitCode===null&&!worker.signalCode)worker.kill('SIGTERM')
      }
      if(existsSync(path))await command(path,'shutdown').catch(()=>{})
      await rm(tmp,{recursive:true,force:true}).catch(()=>{})
    })()
    return ending
  }
  const receive=async (index,s,send)=>{
    s.throwIfAborted()
    check(!closed&&worker.connected&&!pending,'worker_unavailable')
    const abort=()=>{fail('cancelled');void close()}
    s.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(()=>{fail('worker_timeout');void close()},send?.args?.mode==='visual'?55000:15000)
    try{
      return await new Promise((resolve,reject)=>{
        pending={index,resolve,reject}
        if(send)worker.send({...send,index},err=>{if(err)fail('worker_unavailable')})
      })
    }finally{clearTimeout(timer);s.removeEventListener('abort',abort)}
  }
  try{
    const nonce=randomUUID()
    await writeFile(join(tmp,'.owner'),nonce,{flag:'wx',mode:0o600})
    await mkdir(join(tmp,'agent'),{mode:0o700})
    await exec('/usr/bin/open',['-n','-g',helper,'--args','serve','--socket',path],{signal,timeout:6500})
    for(let i=0;i<80&&!existsSync(path);i++)await sleep(100,undefined,{signal})
    const info=await command(path,'diagnostics',signal)
    check(info.protocolVersion===6&&info.parentPid===1&&info.executablePath===binary,'helper_changed')
    check(info.accessibility&&info.screenRecording,'permission_missing')
    signal.throwIfAborted()
    const required=['find_roots','observe_ui',...(writes?['act_ui']:[])]
    const env={HOME:homedir(),PATH:'/usr/bin:/bin:/usr/sbin:/sbin',TMPDIR:tmp,TERM:'xterm-256color',
      PI_OFFLINE:'1',PI_CODING_AGENT_DIR:join(tmp,'agent'),PI_CU_SOCKET_PATH:path,
      PI_COMPUTER_USE_HELPER_APP_PATH:helper,PI_COMPUTER_USE_CURSOR_OVERLAY:'false',
      PI_COMPUTER_USE_HEADLESS:String(!drive),PI_COMPUTER_USE_BROWSER_USE:String(browser),
      SKY_DAILY_FLOW:flow?drive?'drive':'flow':'',SKY_DAILY_IMAGES:String(flow&&images),
      SKY_DAILY_NONCE:nonce,SKY_DAILY_ACCESS:writes?'write':vision?'vision':'read'}
    worker=spawn(process.execPath,[pi,'--no-session','--no-context-files','--no-extensions','--no-mcp',
      '--no-skills','--no-themes','--no-prompt-templates','--no-builtin-tools',
      '--tools',['dive_local',...required].join(','),'-e',join(backend,'extensions/computer-use.ts'),
      '-e',extension,'--model','dive-local/worker','--mode','text','-p','local'],
      {cwd:tmp,env,stdio:['ignore','ignore','ignore','ipc']})
    worker.on('error',()=>fail('worker_unavailable'))
    worker.on('exit',()=>{fail('worker_unavailable');void close()})
    worker.on('message',row=>{
      if(!pending||row?.index!==pending.index){void close();return}
      const wait=pending
      pending=null
      if(row.error)wait.reject(new Fault(flow&&typeof row.error==='string'&&/^[a-z_]{1,40}$/.test(row.error)?row.error:'backend_error'))
      else wait.resolve(row.value)
    })
    signal.addEventListener('abort',close,{once:true})
    const hello=await receive(0,signal)
    check(hello?.build===build,'reload_required')
    check(hello.revision===releaseRevision,'backend_drift')
    return {close,invoke:async(name,args,s)=>{
      check(required.includes(name),'unexpected_tool')
      assertConsole()
      return receive(++seq,s,{name,args})
    }}
  }catch(e){
    await close()
    throw e instanceof Fault?e:new Fault('daily_unavailable')
  }
}
