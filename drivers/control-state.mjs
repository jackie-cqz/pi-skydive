// The 0.5.1 bridge reports only string AXValues. Join numeric state locally
// by window identity and a unique role/identifier/label, never by row index.
import {execFile} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {constants} from 'node:fs'
import {setTimeout as sleep} from 'node:timers/promises'
import {mkdtemp,open,rm,readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {digest} from '../core/frame-id.mjs'

const root=new URL('../native/.build/',import.meta.url)
const app=fileURLToPath(new URL('Pi Skydive State.app',root))
const path=app+'/Contents/MacOS/SkydiveState'
async function query(input,signal){
  function call(name,args,data){
    return new Promise((resolve,reject)=>{
      const child=execFile(name,args,{signal,timeout:2400,maxBuffer:65536},(err,out)=>err?reject(err):resolve(out))
      child.stdin.on('error',()=>{})
      child.stdin.end(data)
    })
  }
  const expected=(await readFile(new URL('STATE.SHA256SUMS',root),'utf8')).split(' ')[0]
  if(createHash('sha256').update(await readFile(path)).digest('hex')!==expected)throw Error('bad_checksum')
  await call('/usr/bin/codesign',['--verify','--strict',app])
  signal.throwIfAborted()
  // TCC identifies a command-line child by its responsible parent. Launch
  // the signed app through LaunchServices so it uses its own authorization.
  // Selectors travel through a private FIFO. Only numeric evidence hits disk.
  const dir=await mkdtemp('/private/tmp/sky-state-')
  let pipe
  try{
    // A short-lived helper can exit before open -W attaches to it.
    // Wait for a complete response in this invocation's private directory.
    const args=['-gn','--stdout',dir+'/out']
    if(input){
      const data=Buffer.from(JSON.stringify(input)+'\n')
      if(data.length>8192)return []
      await call('/usr/bin/mkfifo',[dir+'/in'])
      pipe=await open(dir+'/in',constants.O_RDWR|constants.O_NONBLOCK)
      if((await pipe.write(data)).bytesWritten!==data.length)return []
      args.push('--stdin',dir+'/in')
    }
    try{await call('/usr/bin/open',[...args,app,...(input?[]:['--args','--status'])])}
    catch{signal.throwIfAborted();throw Error('launch_failed')}
    for(let i=0;i<60;i++){
      signal.throwIfAborted()
      const out=(await readFile(dir+'/out','utf8').catch(()=>'')).trim()
      if(!input&&['trusted','untrusted'].includes(out))return out
      if(input&&out.startsWith('[')&&out.endsWith(']'))return JSON.parse(out)
      await sleep(20,undefined,{signal})
    }
    throw Error('no_evidence')
  }finally{
    await pipe?.close()
    await rm(dir,{recursive:true,force:true})
  }
}

export async function stateStatus(){
  try{return await query(null,AbortSignal.timeout(3500))}catch{return 'unavailable'}
}

export async function enrichControls(frame,signal,read=query,webControls=false){
  const {pid,windowId,title,kind}=frame.root
  const areas=frame.nodes.filter(n=>n.role==='WebArea')
  if(!pid||!windowId||!title||kind!=='window'||areas.length&&
    (!webControls||areas.length!==1||frame.partial||frame.obstructed||frame.popup))return
  const nodes=frame.nodes.filter(n=>['CheckBox','RadioButton','DisclosureTriangle','Row','ListItem'].includes(n.role)&&
    (n.label||n.identifier)&&!n.picture&&(!areas.length||
      n.label&&['CheckBox','RadioButton'].includes(n.role)&&n.can.includes('press')))
  if(!nodes.length||nodes.length>64)return
  const controls=nodes.map(n=>({role:'AX'+n.role,identifier:n.identifier,label:n.label}))
  const keys=controls.map(n=>digest(n))
  let result
  for(let attempt=0;attempt<3;attempt++){
    try{
      result=await read({pid,windowId,title,controls},signal)
      if(!Array.isArray(result)||result.length!==0)break
      // A transient AX timeout/window list miss can return an empty array.
      // Never combine two samples or retry a partial/ambiguous selector.
      if(attempt<2)await sleep(50,undefined,{signal})
    }catch(e){
      signal.throwIfAborted()
      if(attempt===2||e.message!=='launch_failed')return
      await sleep(50,undefined,{signal})
    }
  }
  signal.throwIfAborted()
  if(!Array.isArray(result)||result.length!==nodes.length)return
  nodes.forEach((n,i)=>{
    const proof=result[i]
    if(!proof||keys.indexOf(keys[i])!==keys.lastIndexOf(keys[i]))return
    if(proof.enabled===false){n.disabled=true;n.can=[]}
    if(['CheckBox','RadioButton'].includes(n.role)){
      if(proof.enabled===true&&['0','1'].includes(proof.value)){
        n.value=!n.value||n.value===proof.value?proof.value:''
      }
    }else if(n.role==='DisclosureTriangle'){
      if(typeof proof.expanded==='boolean')n.expanded=proof.expanded
    }else if(typeof proof.selected==='boolean')n.selected=proof.selected
  })
  frame.hash=digest([frame.hash,nodes.map(n=>[n.value,n.disabled,n.expanded,n.selected])])
}
