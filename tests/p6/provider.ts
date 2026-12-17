// Offline provider, real Pi tools. Restrict all requests to the probe PID,
// its exact root and semantic observations. Never record real screen content.
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { writeFileSync } from 'node:fs'
import { diagnose } from '../../drivers/pi-computer-use.mjs'
export default function probe(pi) {
  const marker=process.env.SKY_PROBE_MARKER
  const pid=Number(process.env.SKY_PROBE_PID)
  if(!/^P6-[a-f0-9]{12}$/.test(marker)||!Number.isSafeInteger(pid)||pid<=1)throw Error('Missing probe')
  const args={version:2,op:'watch',appHint:'SkydiveProbe',goal:'仅读取测试标记',until:marker}
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  let issued=false,ref,match=false
  const trace={calls:[],frames:0,markerSeen:0,images:0,ownWindow:false}
  const save=()=>writeFileSync('proof.json',JSON.stringify(trace),{mode:0o600})
  pi.on('session_start',()=>{
    const {backend,version,revision,files,status}=diagnose(pi.getAllTools(),undefined,['find_roots','observe_ui'])
    trace.source={backend,version,revision,files,status}
    save()
  })
  pi.on('tool_call',async e=>{
    const {toolName:name,input:x}=e
    trace.calls.push(name)
    save()
    if(name==='dive_task' && x.op==='watch' && x.appHint===args.appHint && x.until===marker)return
    if(e.parentToolCallId==='p6-check' && name==='find_roots' && x.app==='SkydiveProbe' && x.kind==='window')return
    if(e.parentToolCallId==='p6-check' && name==='observe_ui' && match && x.root===ref && x.mode==='semantic')return
    return {block:true,reason:'probe_scope'}
  })
  pi.on('tool_result',async e=>{
    const d=e.details
    trace.images+=e.content?.filter(c=>c.type==='image').length??0
    if(e.toolName==='find_roots'){
      const w=d?.windows?.[0]
      trace.candidates=d?.totalMatches
      match=!!w && d.totalMatches===1 && w.pid===pid && w.bundleId==='local.pi.skydive.probe' &&
        w.windowTitle==='SkydiveProbe '+marker && w.kind==='window' && w.isOnscreen && !w.isMinimized
      trace.ownWindow=match
      if(match)ref=w.windowRef
    }
    if(e.toolName==='observe_ui' && d?.target?.pid===pid){
      ref=d.target.windowRef
      trace.frames++
      const seen=n=>!!n && (n.role==='AXStaticText' && [n.title,n.value,n.description].includes(marker)||
        n.children?.some(seen))
      if(seen(d.outline?.root))trace.markerSeen++
    }
    if(e.isError)trace.toolError=e.toolName
    if(e.toolName==='dive_task')trace.status={state:d?.state,reason:d?.reason,verified:d?.verified,writes:d?.writes}
    save()
  })
  pi.registerProvider('sky-proof',{baseUrl:'https://offline.invalid',apiKey:'fixture',api:'sky-proof',
    models:[{id:'p6check',name:'p6check',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model) {
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:0,output:0,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(()=>{
        emit('start')
        if(!issued) {
          issued=true
          const toolCall={type:'toolCall',id:'p6-check',name:'dive_task',arguments:args}
          msg.content.push(toolCall)
          emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(args)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        } else {
          const text='P6_FINISHED'
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
