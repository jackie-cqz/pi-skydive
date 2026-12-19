import {execFile,spawn} from 'node:child_process'
import {readFile} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import {promisify} from 'node:util'
import {requireThat as check} from '../core/policy.mjs'
import {imagePolicy} from '../core/experience.mjs'

export async function previewWindow(content,signal){
  const policy=imagePolicy({mode:'visual',consent:{capture:true,ocr:true},
    capabilities:{windowOnly:true,localOCR:true}})
  const images=content.filter(c=>c.type==='image')
  check(policy.ocr&&!policy.send&&images.length===1&&images[0].data?.length<=16*1024*1024,'no_image')
  const path=await checkedPreview(signal)
  const count=await new Promise((resolve,reject)=>{
    const child=execFile(path,['preview'],{signal,timeout:46000,maxBuffer:4096},(err,out)=>{
      if(err||!/^\d{1,3}$/.test(out))reject(Error('ocr_failed'))
      else resolve(Number(out))
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(Buffer.from(images[0].data,'base64'))
  })
  check(count<=100,'invalid_response')
  return count
}

async function checkedPreview(signal){
  const base=new URL('../native/.build/vision/',import.meta.url)
  const path=fileURLToPath(new URL('LocalPreview',base))
  const expected=(await readFile(new URL('LOCAL.SHA256SUMS',base),'utf8')).split(' ')[0]
  check(createHash('sha256').update(await readFile(path)).digest('hex')===expected,'bad_checksum')
  await promisify(execFile)('/usr/bin/codesign',['--verify','--strict',path],{signal,timeout:3000})
  signal.throwIfAborted()
  return path
}

// Older installations may not have the tile helper. Fall back to requiring
// equality of the entire screenshot, never to accepting unchecked pixels.
export async function pixelTiles(image,[width,height],signal){
  try{
    const path=await checkedPreview(signal)
    const result=await new Promise((resolve,reject)=>{
      const child=execFile(path,['tiles'],{signal,timeout:2000,maxBuffer:1024*1024},(err,out)=>{
        if(err)reject(err)
        else resolve(out)
      })
      child.stdin.on('error',()=>{})
      child.stdin.end(Buffer.from(image.data,'base64'))
    })
    const data=JSON.parse(result)
    if(data.width===width&&data.height===height&&Array.isArray(data.tiles)&&
       data.tiles.length===Math.ceil(width/64)*Math.ceil(height/64)&&
       data.tiles.every(t=>typeof t==='string'&&t.length===44))return data.tiles
  }catch{signal.throwIfAborted()}
}

// The probe can list geometry for a single PID or analyse in-memory images.
// It has no input privileges and never requests screen capture itself.
export async function visualProbe(signal,reuse=false){
  const base=new URL('../native/.build/vision/',import.meta.url)
  const path=fileURLToPath(new URL('VisualProbe',base))
  const expected=(await readFile(new URL('PROBE.SHA256SUMS',base),'utf8')).split(' ')[0]
  check(createHash('sha256').update(await readFile(path)).digest('hex')===expected,'bad_checksum')
  await promisify(execFile)('/usr/bin/codesign',['--verify','--strict',path],{signal,timeout:3000})
  const single=(args,input)=>new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const child=execFile(path,args,{signal,timeout:args.includes('detail')||['ocr','regions'].includes(args[0])?18000:3500,maxBuffer:512*1024},(err,out)=>{
      if(err)return reject(Error(args[0]+'_failed'))
      try{resolve(JSON.parse(out))}catch(e){reject(e)}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
  if(!reuse)return single
  signal.throwIfAborted()
  const child=spawn(path,['serve'],{stdio:['pipe','pipe','ignore']})
  let pending,dead=false,tail=Promise.resolve(),received=false
  const close=()=>{
    if(dead)return
    dead=true
    signal.removeEventListener('abort',close)
    child.kill()
    pending?.reject(Error('probe_closed'))
  }
  signal.addEventListener('abort',close,{once:true})
  child.once('error',close).once('exit',close)
  child.stdin.on('error',close)
  child.stdout.on('error',close).on('data',data=>{
    if(!pending||pending.size+data.length>512*1024)return close()
    pending.chunks.push(data)
    pending.size+=data.length
    if(data.at(-1)!==10)return
    try{
      const value=JSON.parse(Buffer.concat(pending.chunks).toString())
      received=true
      pending.resolve(value)
    }catch{close()}
  })
  const request=async(args,input)=>{
    signal.throwIfAborted()
    const command=Buffer.from(JSON.stringify(args)),bytes=Buffer.from(input??'')
    check(command.length<=4096&&bytes.length<=64*1024*1024,'probe_limit')
    const header=Buffer.alloc(8)
    header.writeUInt32BE(command.length,0)
    header.writeUInt32BE(bytes.length,4)
    const timer=setTimeout(close,args.includes('detail')||['ocr','regions'].includes(args[0])?18000:3500)
    try{
      return await new Promise((resolve,reject)=>{
        if(dead)return reject(Error('probe_closed'))
        pending={resolve,reject,chunks:[],size:0}
        child.stdin.write(Buffer.concat([header,command,bytes]))
      })
    }catch(error){
      // Existing installations can still use the one-shot signed probe.
      if(!received&&!signal.aborted)return single(args,input)
      throw error
    }finally{clearTimeout(timer);pending=undefined}
  }
  const run=(args,input)=>{
    const result=tail.then(()=>request(args,input))
    tail=result.catch(()=>{})
    return result
  }
  run.close=close
  return run
}
