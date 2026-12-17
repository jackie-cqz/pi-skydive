// Run only inside the caller's disposable TMPDIR. Real npm output module,
// no desktop transport, session profile, external provider or Swift app.
import {copyFileSync,realpathSync,readdirSync,statSync,readFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {auditPackage,releaseRevision} from '../drivers/pi-computer-use.mjs'
const root=realpathSync(tmpdir())
assert.equal(root,realpathSync(process.cwd()))
assert.match(root,/\/sky-cache-[\w-]+$/)
const pkg=new URL('../dist/p6/node_modules/@injaneity/pi-computer-use/',import.meta.url)
assert.equal(auditPackage(fileURLToPath(pkg)).revision,releaseRevision)
// Node does not strip TypeScript under node_modules. This module has no
// runtime imports beyond built-ins, so use its unmodified bytes in TMPDIR.
copyFileSync(new URL('src/output.ts',pkg),root+'/output.mts')
const api=await import(root+'/output.mts')
const cache=()=>readdirSync(root).filter(f=>f.startsWith('pi-computer-use-output-'))
const marker=randomBytes(22).toString('hex')
function run(text){
  return api.applyOutputEnvelope('observe_ui',{content:[{type:'text',text}],details:{}})
}
run(marker)
const smallCached=cache().length
assert.equal(smallCached,0)
let permissions,stored,preview
try{
  const result=run('x'.repeat(api.MODEL_TEXT_MAX_BYTES+1)+marker)
  assert.equal(cache().length,1)
  const dir=root+'/'+cache()[0]
  const files=readdirSync(dir)
  assert.equal(files.length,1)
  const path=dir+'/'+files[0]
  permissions=[dir,path].map(p=>(statSync(p).mode&0o777).toString(8))
  stored=readFileSync(path,'utf8').includes(marker)
  preview=JSON.stringify(result).includes(marker)
}finally{api.clearStoredOutputs()}
const cleared=cache().length===0
assert.deepEqual(permissions,['700','600'])
assert.ok(stored&&!preview&&cleared)
console.log(JSON.stringify({revision:releaseRevision,smallCached,permissions,stored,preview,cleared}))
