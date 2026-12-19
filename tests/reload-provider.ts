// Default invalid tokens fail before app lookup. --window targets the test form. Persist
// only results, so a stale imported core cannot masquerade as a new version.
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {appendFileSync} from 'node:fs'
export default function probe(pi){
  const log=row=>appendFileSync('checks.jsonl',JSON.stringify(row)+'\n')
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  let count=0
  pi.on('session_start',()=>{
    const entries=pi.getAllTools().filter(t=>t.name==='dive_task')
    log({ready:entries.length,general:JSON.stringify(entries[0]?.parameters??{}).includes('"execute"'),run:JSON.stringify(entries[0]?.parameters??{}).includes('"run"')})
  })
  pi.on('before_agent_start',()=>{count=0})
  pi.on('agent_end',()=>log({done:count}))
  pi.on('tool_result',e=>log({result:e.details}))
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
        const request=context.messages.findLast(m=>m.role==='user')?.content[0]?.text
        const title=process.env.SKY_TEST_FORM
        const loop=request==='loop'||(title&&request==='window')
        if(++count<=8&&(loop||prev.role==='user')){
          let args={version:3,op:'act',appHint:'Sample',frame:'stale',action:{action:'press',ref:'@e3'}}
          if(request==='accelerated'){
            args={version:3,op:'run',appHint:'Sample',windowId:1,mode:'stream',goal:'offline',frame:'000000000000',
              targets:[{ref:'@e2',value:'a'},{ref:'@e3',value:'b'}]}
          }
          if(request==='general')args={version:3,op:'execute',mode:'auto',appHint:'Sample',windowId:123}
          if(title){
            args={version:3,op:'observe',appHint:'local.pi.skydive.form',windowTitle:title}
            const line=prev.role==='toolResult'&&prev.content[1]?.text
            if(line&&count%2===0){
              const view=JSON.parse(line.slice(line.indexOf('{')))
              const node=view.controls.find(n=>n.role==='Window')
              if(node&&view.title===title)args={...args,op:'act',frame:view.frame,
                action:{action:'typeText',ref:node.ref,text:'sample'}}
            }
          }
          const toolCall={type:'toolCall',id:'test-'+Date.now(),name:'dive_task',arguments:args}
          msg.content.push(toolCall);emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(toolCall.arguments)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        }else{
          const text='END'
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
