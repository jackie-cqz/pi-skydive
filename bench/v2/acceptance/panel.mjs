import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {closeChild} from './run.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {monitorPanel,startStopPanel} from '../../../drivers/stop-panel.mjs'

export async function panel({proof,signal}){
  let unexpected=0
  const normal=await startStopPanel(()=>unexpected++,signal)
  normal.close()
  for(const mode of ['button','eof']){
    const dir=mode==='button'?'../../../dist/acceptance/':'../../../native/.build/system/'
    const name=mode==='button'?'panel-qa':'SkydiveStop'
    const binary=fileURLToPath(new URL(dir+name,import.meta.url))
    execFileSync('/usr/bin/codesign',['--verify','--strict',binary])
    proof.stage=mode
    const p=spawn(binary,['session'],{stdio:['pipe','pipe','ignore']})
    const done=once(p,'close',{signal:AbortSignal.timeout(9000)})
    done.catch(()=>{})
    const task=new AbortController()
    let events='',cancelled=0,control
    p.stdout.setEncoding('utf8').on('data',data=>events+=data)
    try{
      control=await monitorPanel(p,()=>{cancelled++;task.abort()},signal)
      check(events==='READY\n'&&!task.signal.aborted,'wrong_panel')
      if(mode==='eof')p.stdin.end()
      const [code]=await done
      proof[mode]={code,cancelled,aborted:task.signal.aborted,sequence:events==='READY\nSTOP\n'}
      check(code===0&&cancelled===1&&task.signal.aborted&&proof[mode].sequence,'missing_stop')
    }catch(e){proof.status={exit:p.exitCode,signal:p.signalCode,ready:events.startsWith('READY')};throw e}finally{control?.close();await closeChild(p)}
  }
  check(!unexpected,'unexpected_stop')
  delete proof.stage
  proof.cleanClose=true
}
