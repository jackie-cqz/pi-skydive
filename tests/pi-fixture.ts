// Loaded only in a disposable Pi TUI by scripts/check-tui.py.
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { fixturePlanner } from '../core/planner.mjs'
import { taskFor } from '../core/policy.mjs'
import { writeFileSync } from 'node:fs'

export default function (pi) {
  const cost = {input:0,output:0,cacheRead:0,cacheWrite:0}
  let outer = 0
  let nestedCalls = 0
  pi.registerProvider('dive-offline', {
    baseUrl:'https://offline.invalid', apiKey:'fixture', api:'dive-offline',
    models:[{id:'fixture',name:'Fixture',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model, context, options) {
      const out = createAssistantMessageEventStream()
      const msg = {role:'assistant', content:[], api:model.api, provider:model.provider, model:model.id,
        usage:{...cost,input:20,output:5,totalTokens:25,cost:{...cost,total:0}},stopReason:'pending',timestamp:Date.now()}
      const emit = (type, extra = {}) => out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(async () => {
        emit('start')
        const nested = context.messages.length === 1 && typeof context.messages[0].content === 'string' &&
          context.messages[0].content.startsWith('You plan one scoped local desktop task.')
        if (nested) {
          if (++nestedCalls === 2) {
            const cancelled = () => {
              writeFileSync('cancelled','yes',{flag:'wx'})
              msg.stopReason = 'aborted'
              out.push({type:'error',reason:'aborted',error:msg})
              out.end()
            }
            options.signal.addEventListener('abort',cancelled,{once:true})
            writeFileSync('waiting','yes',{flag:'wx'})
            return
          }
          writeFileSync('nested.json', JSON.stringify(context), {flag:'wx'})
          const block = {type:'text',text:''}
          msg.content.push(block)
          const task = taskFor('7+2')
          for await (const e of fixturePlanner({split:9})({task,index:0,mode:'stream',signal:options.signal})) {
            if (e.type === 'done') break
            if (e.type === 'text_delta') block.text += e.delta
            emit(e.type,{...e,content:block.text})
          }
          msg.stopReason = 'stop'
        } else if (++outer === 1 || outer === 3) {
          const toolCall = {type:'toolCall',id:'call_'+outer,name:'dive_task',
            arguments:outer===1?{goal:'7+2'}:{goal:'desktop',desktop:{app:'excel',steps:[
              {op:'verify',label:'B2',value:'5'},{op:'cell',label:'B3',old:'4',value:'8'}
            ]}}}
          msg.content.push(toolCall)
          emit('toolcall_start')
          emit('toolcall_delta',{delta:JSON.stringify(toolCall.arguments)})
          emit('toolcall_end',{toolCall})
          msg.stopReason = 'toolUse'
        } else {
          const results = context.messages.filter(m => m.role === 'toolResult')
          writeFileSync('results.json',JSON.stringify(results))
          const text = outer===2?'OFFLINE_FIXTURE_DONE':'OFFLINE_DESKTOP_DONE'
          msg.content.push({type:'text',text})
          emit('text_start')
          emit('text_delta',{delta:text})
          emit('text_end',{content:text})
          msg.stopReason = 'stop'
        }
        out.push({type:'done',reason:msg.stopReason,message:msg})
        out.end()
      })
      return out
    }
  })
}
