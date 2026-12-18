import {execFile} from 'node:child_process'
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
export async function visualProbe(signal){
  const base=new URL('../native/.build/vision/',import.meta.url)
  const path=fileURLToPath(new URL('VisualProbe',base))
  const expected=(await readFile(new URL('PROBE.SHA256SUMS',base),'utf8')).split(' ')[0]
  check(createHash('sha256').update(await readFile(path)).digest('hex')===expected,'bad_checksum')
  await promisify(execFile)('/usr/bin/codesign',['--verify','--strict',path],{signal,timeout:3000})
  return (args,input)=>new Promise((resolve,reject)=>{
    signal.throwIfAborted()
    const child=execFile(path,args,{signal,timeout:args.includes('detail')||args[0]==='ocr'?18000:3500,maxBuffer:512*1024},(err,out)=>{
      if(err)return reject(Error(args[0]+'_failed'))
      try{resolve(JSON.parse(out))}catch(e){reject(e)}
    })
    child.stdin.on('error',()=>{})
    child.stdin.end(input)
  })
}
