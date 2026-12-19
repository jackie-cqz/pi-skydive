import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync} from 'node:fs'
import {crc32,deflateSync} from 'node:zlib'
import {visualProbe} from '../drivers/local-preview.mjs'

// Lossless, in-memory greyscale frames with controlled pixel changes. No
// capture permission or live application is needed to test the native probe.
function chunk(name,data){
  const out=Buffer.alloc(12+data.length)
  out.writeUInt32BE(data.length)
  out.write(name,4)
  data.copy(out,8)
  out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4)
  return out
}
function frame(...strokes){
  const w=480,h=96,header=Buffer.alloc(13)
  header.writeUInt32BE(w)
  header.writeUInt32BE(h,4)
  header[8]=8
  const pixels=Buffer.alloc((w+1)*h)
  for(const x of strokes)for(let y=24;y<(x<0?27:44);y++)pixels[(w+1)*y+Math.abs(x)+1]=255
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}
const built=existsSync(new URL('../native/.build/vision/VisualProbe',import.meta.url))
test('native blink detector excludes distant animated edges but rejects ambiguous or unstable local evidence',
  {skip:!built&&'run npm run build:vision first'},async()=>{
    const probe=await visualProbe(AbortSignal.timeout(10000))
    const detect=(...images)=>probe(['blink'],JSON.stringify(images))
    const idle=frame(),noisy=frame(320,325),active=frame(70,320,325)
    const valid=await detect(idle,active,idle,active)
    assert.deepEqual(valid.box,[70,24,1,20])
    assert.notEqual(valid.phases[0],valid.phases[1])
    const ambiguous=frame(70,250,320,325)
    for(const timeline of [
      [idle,noisy,idle,noisy], [idle,ambiguous,idle,ambiguous],
      // A small unrelated mark in the caret patch is not another
      // candidate, but makes the intermediate frame unsafe.
      [idle,active,frame(70,-120,320,325),idle], [idle,idle,active,active]
    ])assert.deepEqual(await detect(...timeline),{})
  })

test('the scoped native probe handles concurrent queued requests and revocation',
  {skip:!built},async()=>{
    const controller=new AbortController()
    const probe=await visualProbe(controller.signal,true)
    try{
      const patch=x=>probe(['patch','70','24','1','20'],Buffer.from(frame(x),'base64'))
      const [on,off,same]=await Promise.all([patch(70),patch(150),patch(70)])
      assert.notEqual(on.value,off.value)
      assert.deepEqual(on,same)
      controller.abort()
      await assert.rejects(patch(70),{name:'AbortError'})
    }finally{probe.close()}
  })
