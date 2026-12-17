import {spawn,execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {once} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {backend,bind,closeChild} from './run.mjs'
import {locate,rejectOverlays} from '../../../core/observe.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
import {voiceInput} from '../../../drivers/voice.mjs'
export async function voice({proof,invoke,signal}){
  let prompts=0,inserts=0
  await voiceInput({mode:'tui',hasUI:true,ui:{getEditorText:()=>'',confirm:async()=>{prompts++;return false},setEditorText:()=>inserts++}},signal)
  check(prompts===1&&!inserts,'draft_accepted')
  proof.declined=true
  const dir=fileURLToPath(new URL('../../../native/.build/voice/',import.meta.url))
  const app=dir+'Pi Skydive Voice.app'
  execFileSync('/usr/bin/shasum',['-a','256','-c','SHA256SUMS'],{cwd:dir})
  execFileSync('/usr/bin/codesign',['--verify','--strict',app])
  for(const method of ['hostCancel','buttonCancel']){
    const p=spawn(app+'/Contents/MacOS/Voice',['draft'],{stdio:['pipe','pipe','ignore']})
    const exited=once(p,'exit')
    let bytes=0
    p.stdout.on('data',chunk=>bytes+=chunk.length)
    p.stdin.on('error',()=>{})
    const d=backend(invoke)
    const row=proof[method]={}
    try{
      await once(p,'spawn')
      const query={pid:p.pid,kind:'window',bundleId:'local.pi-skydive.voice'}
      const frame=rejectOverlays(await bind(d,query,r=>r.title==='Pi Skydive · 本地语音草稿',signal))
      const cancel=locate(frame,{role:'button',label:'取消'})
      check(cancel.canPress&&frame.root.pid===p.pid,'wrong_panel')
      row.panel=true
      if(method==='hostCancel')p.stdin.end()
      else{
        const action={action:'press',ref:cancel.ref}
        // A closing panel may disappear before post-action observation.
        await invoke('act_ui',{stateId:frame.id,actions:[action]},signal).catch(e=>{
          if(e.message!=='bad_delivery'||!proof.closedPanelReceipt)throw e
          row.noPostFrame=true
        })
      }
      const result=await Promise.race([exited,sleep(4000,null,{signal})])
      check(result?.[0]===0,'not_cancelled')
      await sleep(100)
      row.exit=result[0]
      row.bytes=bytes
      check(bytes===0,'voice_output')
    }finally{d.close();await closeChild(p)}
  }
}
