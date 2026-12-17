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
  const base=new URL('../native/.build/vision/',import.meta.url)
  const path=fileURLToPath(new URL('LocalPreview',base))
  const expected=(await readFile(new URL('LOCAL.SHA256SUMS',base),'utf8')).split(' ')[0]
  check(createHash('sha256').update(await readFile(path)).digest('hex')===expected,'bad_checksum')
  await promisify(execFile)('/usr/bin/codesign',['--verify','--strict',path],{signal,timeout:3000})
  signal.throwIfAborted()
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
