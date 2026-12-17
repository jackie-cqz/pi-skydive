// Explicitly loaded by the dedicated AppKit test only. For the colloquial
// trial, only the synthetic sentence goes to the external interpreter.
import { installDive } from '../../extensions/pi-dive.ts'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { writeFileSync,renameSync } from 'node:fs'
import { formTrial } from './scope.mjs'
import { diagnose } from '../../drivers/pi-computer-use.mjs'
import { interpret,utterance } from './understand.mjs'

export default async function probe(pi) {
  const goal=process.env.SKY_P7_GOAL
  const paid=process.env.SKY_P7_MODEL==='deepseek'
  const free=paid && process.env.SKY_P7_LANGUAGE==='natural'
  let registry
  const save=trace=>{
    writeFileSync('proof.tmp',JSON.stringify(trace),{mode:0o600})
    renameSync('proof.tmp','proof.json')
  }
  const trial=formTrial({pid:Number(process.env.SKY_PROBE_PID),marker:process.env.SKY_PROBE_MARKER,goal,paid,save})
  const trace=trial.trace
  await installDive(pi,false,undefined,trial)
  pi.on('session_start',(_,ctx)=>{
    registry=ctx.modelRegistry
    trace.source=diagnose(pi.getAllTools(),undefined,['find_roots','observe_ui','act_ui']).status
    save(trace)
  })
  let issued=false
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  pi.registerProvider('sky-p7',{baseUrl:'https://offline.invalid',apiKey:'fixture',api:'sky-p7',
    models:[{id:'p7check',name:'p7check',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model,context,options) {
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:0,output:0,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(async()=>{
        emit('start')
        const input=context.messages.filter(m=>m.role==='user').at(-1)?.content
        const natural=typeof input==='string'?input:input?.find(c=>c.type==='text')?.text
        let request=natural
        if(!issued && free) {
          request=null
          try {
            if(natural===utterance) {
              const parsed=await interpret(natural,registry,options?.signal)
              trace.interpretation=parsed.usage
              trace.parsed=parsed.goal===goal
              if(trace.parsed)request=parsed.goal
            }
          } catch { trace.parsed=false }
          save(trace)
        }
        if(!issued && request===goal) {
          issued=true
          trace.outerCalls=1
          save(trace)
          const toolCall={type:'toolCall',id:'p7-check',name:'dive_task',
            arguments:{version:2,op:'task',appHint:'SkydiveForm',goal:request}}
          msg.content.push(toolCall)
          emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(toolCall.arguments)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        } else {
          const text='P7_FINISHED'
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
