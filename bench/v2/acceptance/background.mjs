import {spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {setTimeout as sleep} from 'node:timers/promises'
import {backend,bind,closeChild} from './run.mjs'
import {form} from './stops.mjs'
import {locate,rejectOverlays} from '../../../core/observe.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
const binary=fileURLToPath(new URL('../../../dist/acceptance/monitor',import.meta.url))
export async function background({invoke,signal,proof}){
  await form(async w=>{
    const front=spawn(binary,[],{stdio:['ignore','pipe','ignore']})
    let data=''
    front.stdout.setEncoding('utf8').on('data',s=>data+=s)
    let lastAt=0
    front.stdout.on('data',()=>{lastAt=performance.now()})
    const guard=()=>{
      check(front.exitCode==null&&!front.signalCode,'monitor_stopped')
      const line=data.split('\n').at(-2)
      check(line&&performance.now()-lastAt<550,'no_monitor')
      const row=JSON.parse(line)
      proof.monitor=row
      check(row.changes.length===0,'background_interference')
    }
    const d=backend(async(name,args,s)=>{
      if(name==='act_ui')guard()
      const result=await invoke(name,args,s)
      if(name==='act_ui')check(result.result?.details?.execution?.steps?.[0]?.delivery==='ax','non_ax')
      return result
    })
    try{
      for(let i=0;i<60&&!data.includes('\n');i++)await sleep(100,undefined,{signal})
      await sleep(150)
      guard()
      await bind(d,w.query,r=>r.title===w.title,signal)
      for(const [role,label,text,id] of [['field','分类','蓝组','sky-group'],['field','代号','K-11','sky-code'],['button','预览',null,'sky-preview']]){
        const f=rejectOverlays(await d.observe(signal))
        const n=locate(f,{role,label})
        check(n.identifier===id&&(!text||n.value===''),'target_changed')
        const action=text?{action:'setText',text,ref:n.ref}:{action:'press',ref:n.ref}
        const after=await d.act(f,n,action,signal,text?undefined:{text:'预览完成',until:'present',timeoutMs:2000})
        if(text)check(locate(after,{role,label}).value===text,'unknown_input')
        await sleep(label==='分类'?1100:240)
        guard()
      }
      const events=w.events()
      const last=events.at(-1)
      proof.target=last?.clicks===1&&last.first==='蓝组'&&last.second==='K-11'&&last.receipt==='预览完成'
      check(proof.target&&proof.monitor.samples>=50,'unverified')
    }finally{d.close();await closeChild(front)}
  })
}
