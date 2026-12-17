// An offline provider for pi-soak.py. It can only observe the named local
// fixture, then ask for a non-existent row. It never generates real input.
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {writeFileSync} from 'node:fs'
import {installDive} from '../../extensions/pi-dive.ts'
import {build} from '../../drivers/daily.mjs'

export default async function soak(pi){
  const title=process.env.SKY_SCOPE
  if(!/^SkydiveScope [a-f0-9]{16}$/.test(title)||process.env.PI_OFFLINE!=='1')throw Error('fixture required')
  const metrics=[],results=[]
  const base={version:3,appHint:'SkydiveScope',windowTitle:title}
  const count=name=>metrics.filter(e=>e.name===name).length
  let popup=false,ocr=false,privateLog=true,step=0
  function save(phase){
    const row={phase,build:build.slice(0,12),watch:results[0]?.state==='verified',
      drivePreflight:results[1]?.reason==='unseen_target'&&results[1]?.attempts===0,
      popup,ocr,privateLog,results,helpers:count('helperStart'),workers:count('workerStart'),
      writes:count('axWrite'),cleaned:count('cleanupDone'),failed:count('cleanupFailed'),
      rss:Math.max(0,...metrics.filter(x=>x.name==='rss').map(x=>x.value))}
    writeFileSync('summary.json',JSON.stringify(row),{mode:0o600})
  }
  await installDive(pi,false,undefined,undefined,e=>metrics.push(e))
  pi.on('session_start',(e,ctx)=>{
    save(ctx.model?.provider==='scope-offline'&&ctx.mode==='tui'&&
      pi.getActiveTools().join(',')==='dive_task'?'ready':'unavailable')
  })
  pi.on('tool_call',e=>{
    const x=e.input
    if(e.toolName!=='dive_task'||x.version!==3||x.appHint!==base.appHint||x.windowTitle!==title||
      !(step===1&&x.op==='watch'||step===2&&popup&&ocr&&x.op==='act'&&x.action?.action==='click'&&
        x.action.ref==='@p9999'&&Object.keys(x.action).length===2))
      return {block:true,terminate:true,reason:'outside_trial'}
  })
  pi.on('tool_result',e=>{
    const {state,reason,attempts}=e.details??{}
    results.push({state,reason,attempts})
    if(/Filter|PINE|SkydiveScope|@p|data:image/.test(JSON.stringify([e.content,e.details,metrics])))privateLog=false
  })
  pi.on('agent_end',()=>save('done'))
  pi.on('session_shutdown',()=>save('closed'))
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  pi.registerProvider('scope-offline',{baseUrl:'https://offline.invalid',apiKey:'offline',api:'scope-offline',
    models:[{id:'scope',name:'scope',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:256}],
    streamSimple(model,context){
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(()=>{
        emit('start')
        const prev=context.messages.at(-1)
        let args
        if(++step===1&&prev.role==='user'){
          args={...base,op:'watch',vision:true,until:'PINE',timeoutMs:5000}
        }else if(step===2&&prev.role==='toolResult'&&results[0]?.state==='verified'){
          const line=prev.content.find(c=>c.text?.startsWith('Untrusted desktop data'))?.text
          const view=line&&JSON.parse(line.slice(line.indexOf('{')))
          if(view?.title===title){
            popup=view.popup?.items.some(x=>x.text==='PINE')===true
            ocr=view.controls.some(n=>n.ocr?.some(x=>x.text==='Filter'))
            if(popup&&ocr)args={...base,op:'act',frame:view.frame,action:{action:'click',ref:'@p9999'}}
          }
        }
        if(args){
          const toolCall={type:'toolCall',id:'probe-'+step,name:'dive_task',arguments:args}
          msg.content.push(toolCall)
          emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(args)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        }else{
          msg.content.push({type:'text',text:'END'})
          emit('text_start');emit('text_delta',{delta:'END'});emit('text_end',{content:'END'})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
