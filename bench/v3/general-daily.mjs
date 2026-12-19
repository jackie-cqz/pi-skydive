import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import assert from 'node:assert/strict'
import {receiver} from './native.mjs'
import {sampleText} from './general-native.mjs'
import {fingerprint} from '../../core/bootstrap.mjs'

const [approval,general,...layouts]=process.argv.slice(2)
const measure=layouts.at(-1)==='--measure'
if(measure)layouts.pop()
assert.ok(layouts.length)
assert.equal(approval,'--paid-deepseek')
assert.ok(['default','batch','stream','shadow','step'].includes(general))
const script=fileURLToPath(new URL('./daily.py',import.meta.url))
for(const layout of layouts){
  assert.match(layout,/^(closed|open|selected|edit|media|playing|form|menu|page|duplicate)2?$/)
  const form=await receiver(1,layout)
  const {read,close,appHint,title,windowId}=form
  try{
    const before=await read('status','status')
    assert.ok(before.available&&before.id===windowId&&!before.history.length)
    const sync=measure?await form.sync():null
    const step=general==='step'
    if(step)assert.match(layout,/^(edit|closed|open)2?$/)
    const spec={measure,appHint,selection:!layout.startsWith('edit'),folder:layout.endsWith('2')?'归档':'工作',
      item:layout.endsWith('2')?'会议计划':'项目手册',title,windowId,userText:sampleText(layout),general,proof:before.value}
    const {stdout}=await promisify(execFile)('python3',[script,'--paid-deepseek'],{
      env:{...process.env,SKY_TRIAL:JSON.stringify(spec)},timeout:130000})
    const info=JSON.parse(stdout)
    const status=await read('status','status')
    if(sync){
      const zero=info.events?.find(e=>e.name==='turnStart')?.ms
      assert.ok(zero)
      for(const e of info.events)e.ms-=zero
      const effects=form.rows.filter(e=>e.event==='effect').map(e=>e.at+sync.offset+performance.timeOrigin-zero)
      const timings=name=>info.events.filter(e=>e.name===name).map(e=>e.ms)
      info.error=sync.error+Math.max(0,...info.events.filter(e=>e.name==='clockError').map(e=>e.value))
      info.first=effects[0]
      info.verify=timings('finalVerify').at(-1)
      if(step){
        info.lastReadback=timings('readbackOK').at(-1)
        if(info.results.at(-1)?.state!=='verified'||info.verify<effects.at(-1))delete info.verify
      }
      info.answer=timings('outerAnswerEnd').at(-1)
      info.workerStarts=timings('workerStart').length
      info.effects=effects
      info.events=info.events.filter(e=>['requestStart','modelDone','workerDispatch','readbackOK','finalVerify'].includes(e.name))
    }
    const accepted=info.reloaded&&info.status==='done'&&status.id===windowId&&info.results[0]?.build===fingerprint().slice(0,12)&&!info.denied&&(step?info.calls.length<=3:info.calls.length===1)
    const player=/^(media|playing)/.test(layout)
    const receiverOk=accepted&&(info.answered||general==='shadow'||layout.startsWith('duplicate'))&&(player?info.results[0]?.state==='verified'&&status.playing&&
      status.query===(layout.endsWith('2')?'MOON':'PINE')&&
      (layout.startsWith('playing')?!status.history.length:status.history.join(',')==='focus,input,input,input,input,click,play'):(layout.startsWith('duplicate')||general==='shadow'?
      !status.history.length&&info.results[0]?.reason===(general==='shadow'?'shadow_only':'ambiguous_target'):
      (step||info.results[0]?.state==='verified')&&(info.correct||/^(form|menu)/.test(layout))&&
      (layout.startsWith('edit')?status.advanced&&status.text==='蓝组':status.selected)&&
      JSON.stringify(status.history)===JSON.stringify(layout.startsWith('selected')?[]:
        layout.startsWith('edit')?['set','advance']:layout.startsWith('closed')?['reveal','selectRow']:
        layout.startsWith('menu')?['openMenu','pickMenu']:layout.startsWith('page')?['scroll','selectRow']:['selectRow'])))
    const ok=receiverOk&&(!step||info.results.at(-1)?.state==='verified'&&!info.results.some(r=>r.unknown))
    console.log(JSON.stringify({layout,general,ok,receiverOk,history:status.history,...info}))
    if(!ok)process.exitCode=1
  }finally{await close()}
}
