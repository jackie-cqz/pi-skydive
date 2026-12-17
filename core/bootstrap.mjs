import {createHash} from 'node:crypto'
import {readdirSync,readFileSync} from 'node:fs'
import {registerHooks} from 'node:module'

const root=new URL('../',import.meta.url)
export function fingerprint(){
  const hash=createHash('sha256')
  const files=['package.json','bench/p4/live.mjs','bench/p4/compare.mjs','bench/p1/check.mjs']
  for(const dir of ['extensions','core','drivers']){
    for(const file of readdirSync(new URL(dir+'/',root)).sort())
      if(/\.(ts|mjs|json)$/.test(file))files.push(dir+'/'+file)
  }
  for(const file of files)hash.update(file+'\0').update(readFileSync(new URL(file,root))).update('\0')
  return hash.digest('hex')
}

// Pi reloads the TS factory but Node retains native ESM dependencies by URL.
// Propagate the same content key to our relative imports, including lazy imports.
// Do not change the resolution of any other extension or bare specifier.
let hook
export async function loadRuntime(){
  hook??=registerHooks({
    resolve(name,context,next){
      const parent=context.parentURL
      if(!parent?.startsWith(root.href)||!parent.includes('?skydive=')||
         !name.startsWith('.')||!name.endsWith('.mjs'))return next(name,context)
      const url=new URL(name,parent)
      if(!url.href.startsWith(root.href))return next(name,context)
      url.search=new URL(parent).search
      return next(url.href,context)
    }
  })
  const build=fingerprint()
  const runtime=await import(new URL('core/entry.mjs?skydive='+build,root).href)
  if(runtime.build!==build||fingerprint()!==build)throw Error('skydive_reload_required')
  return runtime
}
