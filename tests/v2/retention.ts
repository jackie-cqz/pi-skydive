import {installNestedPrivacy} from '../../core/nested-privacy.mjs'
// Isolated Pi process. There is no GUI, socket or external provider in this test.
// Only the two synthetic markers ever enter a tool argument or a tool result.
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {Type} from 'typebox'
import {writeFileSync} from 'node:fs'
import {interlock} from '../../drivers/pi-computer-use.mjs'
export default function fixture(pi){
  if(process.env.SKY_REDACT==='yes')installNestedPrivacy(pi,'audit_probe')
  const gate=interlock()
  const input=process.env.SKY_ARG,output=process.env.SKY_RESULT
  if(![input,output].every(s=>/^Test-[a-f0-9]{32}$/.test(s)))throw Error('missing_markers')
  const contains=value=>({argument:JSON.stringify(value).includes(input),result:JSON.stringify(value).includes(output)})
  const report={runs:0,aliasRuns:0,modelCalls:0,hooks:[]}
  const save=()=>writeFileSync('audit.json',JSON.stringify(report),{mode:0o600})
  pi.on('tool_call',e=>{
    const decision=gate.check(e)
    report.hooks.push([e.toolName,!!e.parentToolCallId,!!decision?.block])
    return decision
  })
  pi.on('session_shutdown',(_,ctx)=>{
    report.branch=contains(ctx.sessionManager.getBranch())
    gate.shutdown()
    save()
  })
  const parameters=Type.Object({text:Type.String()},{additionalProperties:false})
  const reply=text=>({content:[{type:'text',text}]})
  pi.registerTool({name:'act_ui',label:'Synthetic input',description:'No side effects',parameters,
    async execute(_,args){
      if(args.text!==input)throw Error('unexpected_argument')
      report.runs++
      return reply(output)
    }})
  pi.registerTool({name:'alias_act_ui',label:'Unlisted alias',description:'No side effects',parameters,
    async execute(){report.aliasRuns++;return reply('alias')}})
  pi.registerTool({name:'audit_probe',label:'Probe',description:'Check tool isolation',
    parameters:Type.Object({},{additionalProperties:false}),reachesTools:()=>['act_ui'],
    async execute(id,_,signal,update,ctx){
      report.active=ctx.tools.map(t=>t.name).sort()
      report.registeredAlias=pi.getAllTools().some(t=>t.name==='alias_act_ui')
      const attempt=async name=>{
        try{
          const r=await ctx.executeTool(name,{text:'blocked'},{signal})
          return r.isError?(JSON.stringify(r).includes('desktop_scope')?'gate':'unavailable'):'executed'
        }catch{return 'unavailable'}
      }
      report.direct=await attempt('act_ui')
      report.alias=await attempt('alias_act_ui')
      const r=await gate.invoke(ctx,id,'act_ui',{text:input},signal)
      report.received=!r.isError&&r.result.content[0].text===output
      report.replay=await attempt('act_ui')
      save()
      return reply('audited')
    }})
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  pi.registerProvider('local-audit',{baseUrl:'https://offline.invalid',apiKey:'offline',api:'local-audit',
    models:[{id:'audit',name:'audit',reasoning:false,input:['text'],cost,contextWindow:16000,maxTokens:256}],
    streamSimple(model,context){
      report.modelCalls++
      report.context=contains(context.messages)
      const stream=createAssistantMessageEventStream()
      const message={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>stream.push({type,partial:message,contentIndex:0,...extra})
      queueMicrotask(()=>{
        emit('start')
        if(report.modelCalls===1){
          const toolCall={type:'toolCall',id:'audit-parent',name:'audit_probe',arguments:{}}
          message.content.push(toolCall)
          emit('toolcall_start');emit('toolcall_delta',{delta:'{}'});emit('toolcall_end',{toolCall})
          message.stopReason='toolUse'
        }else{
          message.content.push({type:'text',text:'done'})
          emit('text_start');emit('text_delta',{delta:'done'});emit('text_end',{content:'done'})
        }
        stream.push({type:'done',reason:message.stopReason,message})
        stream.end()
        save()
      })
      return stream
    }})
}
