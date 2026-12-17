// An offline model for exercising the installed public tool in an ordinary TUI.
// No backend registration, approval hook, window query or plugin import.
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {writeFileSync} from 'node:fs'
export default function modelOnly(pi){
  const prompts:string[]=[]
  writeFileSync('prompts.json','[]')
  pi.on('ui_prompt_start',event=>{
    prompts.push(event.kind)
    writeFileSync('prompts.json',JSON.stringify(prompts))
  })
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  pi.on('session_start',()=>{
    const names=pi.getAllTools().map(x=>x.name)
    writeFileSync('registry.json',JSON.stringify({entry:names.filter(n=>n==='dive_task').length,
      exposed:names.filter(n=>['find_roots','observe_ui','act_ui','dive_local'].includes(n)).length}))
  })
  pi.registerProvider('daily-check',{baseUrl:'https://offline.invalid',apiKey:'offline',api:'daily-check',
    models:[{id:'dailycheck',name:'dailycheck',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model,context){
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:0,output:0,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(()=>{
        emit('start')
        const prev=context.messages.at(-1)
        const textIn=prev.role==='user'?prev.content[0]?.text:''
        const launch=textIn==='打开「local.pi.skydive.canvas」'
        const natural=textIn==='在「SkydiveForm」中，在「分类」填写「蓝组」，等待「代号」出现后填写「K-11」，再点击「预览」，核对「预览完成」'
        if(launch||natural||textIn==='DIVE_QA_TASK'){
          const toolCall={type:'toolCall',id:'daily-1',name:'dive_task',
            arguments:launch?{version:2,op:'open',appHint:'local.pi.skydive.canvas',goal:textIn}:
            {version:2,op:'task',appHint:'SkydiveForm',goal:textIn,steps:[
              {op:'set',role:'field',label:'分类',old:'',value:'蓝组'},
              {op:'wait',role:'field',label:'代号'},
              {op:'set',role:'field',label:'代号',old:'',value:'K-11'},
              {op:'press',role:'button',label:'预览',receipt:'预览完成'}]}}
          msg.content.push(toolCall);emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(toolCall.arguments)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        }else{
          const result=prev.role==='toolResult'&&prev.toolName==='dive_task'
          const text=result?'DAILY_TOOL_DONE':'UNEXPECTED_MODEL'
          if(result)writeFileSync('result.json',JSON.stringify({status:prev.details,leaked:/SkydiveForm |P7-|sky-group|sky-code|AXWindow|data:image|蓝组|K-11/.test(JSON.stringify(prev))}))
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
