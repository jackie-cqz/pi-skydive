import {receiver} from '../native.mjs'
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import assert from 'node:assert/strict'

assert.deepEqual(process.argv.slice(2),['--paid-deepseek'])
const form=await receiver(1,'pair')
try{
  const command='from run import pair; import sys; pair(sys.argv[1],int(sys.argv[2]))'
  const child=spawn('python3',['-B','-c',command,form.title,String(form.windowId)],
    {cwd:new URL('.',import.meta.url),stdio:'inherit',timeout:140000})
  const [exit]=await once(child,'exit')
  const status=await form.read('status','status')
  assert.equal(exit,0)
  assert.deepEqual(status.values,['蓝组'])
  assert.equal(form.rows.filter(r=>r.event==='effect').length,1)
  assert.equal(status.count,0)
  console.log('PASS independent receiver confirmed one edit')
}finally{await form.close()}
