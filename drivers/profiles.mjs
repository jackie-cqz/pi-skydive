import {readFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import {digest} from '../core/frame-id.mjs'

// Trust is established by the signed resolver (including launch date), our
// local build path and its manifest. UI labels alone never enable fast writes.
const path=fileURLToPath(new URL('../dist/v3/SkydiveBench.app',import.meta.url))
export async function verifiedProfile(process){
  if(!process.processStart||process.bundleId!=='local.pi.skydive.bench'||process.path!==path)return
  const bytes=await readFile(path+'/Contents/MacOS/SkydiveBench')
  const expected=await readFile(path+'.sha256','utf8')
  if(createHash('sha256').update(bytes).digest('hex')!==expected.trim())return
  return benchProfile
}

export const benchProfile=Object.freeze({
  title:/^SkydiveBench [a-f0-9]{16}$/,
  fields:Object.freeze({'sky-1':'分类','sky-2':'负责人','sky-3':'项目','sky-4':'地点','sky-5':'颜色','sky-6':'备注'}),
  copy:Object.freeze({from:'sky-source',label:'本轮代号',to:'sky-2'}),
  receipt:'本地模拟已提交'
})

export function attachIdentity(root,process,profile){
  if(process.processStart&&process.pid===root.pid)root.processStart=process.processStart
  if(root.processStart&&root.kind==='window'&&root.title?.trim()){
    root.documentKey=digest(root.title)
    if(profile?.title.test(root.title))root.profile=profile
  }
  return root
}
