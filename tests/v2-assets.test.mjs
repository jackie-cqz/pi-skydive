import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { lab } from '../bench/v2/lab.mjs'
import { prepare,judgeFiles,judgeBookmarkFiles } from '../bench/v2/assets.mjs'
import { environment } from './v2/recipes.mjs'
test('P8 delayed field, server record, replay and canvas have independent evidence',()=>{
  const server=lab()
  assert.doesNotMatch(server.route('GET','/')[1].toString(),/id="second"/)
  const payload={values:['南区','青绿']}
  assert.equal(server.route('POST','/submit',payload)[0],200)
  assert.equal(server.route('POST','/submit',payload)[0],409)
  assert.deepEqual(server.read().values,payload.values)
  assert.equal(server.read().submissions,1)
  assert.equal(server.read().attempts,2)
  assert.equal(server.route('POST','/check',{label:'湿地',value:'0'})[0],200)
  assert.equal(server.read().items[2].value,'0')
  server.route('POST','/canvas',{x:280,y:75})
  server.route('POST','/canvas',{x:120,y:75})
  assert.deepEqual([server.read().hits,server.read().clicks],[1,2])
})
for(const [task,file,edit] of [
  ['document','观察.txt',s=>s.replace('12','17').replace('待整理','已归档')],
  ['sheet','统计.csv',s=>s.replace('芍药,7','芍药,10')],
  ['reconcile','交接单.txt',()=> 'A-17 | USD | 72.13 | 缺失 | 待核对\nA-49 | CNY | 12.60 | 12.62 | -0.02']
])test('P9 independent persisted fixture '+task,async t=>{
  const dir=await prepare()
  t.after(()=>rm(dir,{recursive:true,force:true}))
  assert.equal(await judgeFiles(dir,task),false)
  const path=join(dir,file)
  await writeFile(path,edit(await readFile(path,'utf8')))
  assert.equal(await judgeFiles(dir,task),true)
  await writeFile(join(dir,'订单B.csv'),'external')
  assert.equal(await judgeFiles(dir,task),false)
})
test('P8 independently reopen bookmark snapshots and reject changed neighbours',async t=>{
  const dir=await prepare()
  t.after(()=>rm(dir,{recursive:true,force:true}))
  const a=join(dir,'before'),b=join(dir,'after'),book=environment('bookmark').saved
  await writeFile(a,JSON.stringify(book))
  book.roots.bar.children[0].name='夏季项目'
  await writeFile(b,JSON.stringify(book))
  assert.ok(await judgeBookmarkFiles(a,b))
  book.roots.bar.children[1].name='extra'
  await writeFile(b,JSON.stringify(book))
  await assert.rejects(judgeBookmarkFiles(a,b))
})
