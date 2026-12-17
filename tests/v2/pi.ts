// Loaded only with the isolated PTY launcher. No macOS service or network.
import { installDive } from '../../extensions/pi-dive.ts'
import { tools } from '../../drivers/pi-computer-use.mjs'
import { world } from './world.mjs'
import { environment } from './recipes.mjs'
import { Type } from 'typebox'
import { createAssistantMessageEventStream } from '@earendil-works/pi-ai'
import { readFileSync,writeFileSync } from 'node:fs'

export default async function fixture(pi) {
  const scene=world()
  const views=[]
  const bookmark=environment('bookmark')
  const finder=environment('finder')
  let backend=scene
  let dispatchedBeforeEnd=false
  const schemas=process.env.PI_V2_SCHEMA?JSON.parse(readFileSync(process.env.PI_V2_SCHEMA,'utf8')):{}
  for(const name of tools)pi.registerTool({name,label:name,description:'memory only',parameters:schemas[name]??Type.Object({},{additionalProperties:true}),
    async execute(_,args){return (await backend.invoke(name,args)).result}})
  await installDive(pi,true,kind=>kind==='bookmark'?bookmark:finder)
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  let outer=0
  pi.registerProvider('v2-fixture',{baseUrl:'https://offline.invalid',apiKey:'fixture',api:'v2-fixture',
    models:[{id:'fixture',name:'Fixture',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model,context){
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:11,output:4,totalTokens:15,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(async()=>{
        emit('start')
        const first=context.messages[0].content
        const nested=typeof first==='string' && first.startsWith('Operate only the confirmed window.')
        const input=context.messages.filter(m=>m.role==='user').at(-1)
        const content=JSON.stringify(input?.content)
        const book=content?.includes('夏季项目'),search=content?.includes('搜索并选择')
        if(!nested && (outer++<2||outer===4&&book||outer===6&&search)) {
          const natural=typeof input.content==='string'?input.content:input.content.find(c=>c.type==='text').text
          const goal=book?{version:2,op:'task',appHint:'Chrome',goal:natural.split('，')[0],
            constraints:['网址不变','重名停止','只保存一次'],until:'重新打开后名称正确，原网址和分组未变'}:
            search?{version:2,op:'task',appHint:'访达',goal:natural}:{version:2,op:'task',appHint:'Safari',goal:natural}
          if(book||search)backend=book?bookmark:finder
          const toolCall={type:'toolCall',id:'call_'+outer,name:outer===1?'find_roots':'dive_task',
            arguments:outer===1?{}:goal}
          msg.content.push(toolCall);emit('toolcall_start');emit('toolcall_delta',{delta:JSON.stringify(toolCall.arguments)})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        } else {
          let text
          if(nested) {
            const view=JSON.parse(first.split('\n').at(-1)).observation
            views.push(view)
            const lines=view[2].present?[view[2].intent,{op:'finish'}]:[view[0].intent,view[1].intent,{op:'refresh'}]
            text=lines.map(l=>JSON.stringify(l)+'\n').join('')
          } else {
            const results=context.messages.filter(m=>m.role==='toolResult')
            writeFileSync('result.json',JSON.stringify({views,results,bookmark:bookmark.ops,finder:finder.ops,dispatchedBeforeEnd,tools:scene.calls.map(c=>c.tool),
              writes:scene.writes,values:scene.values()}))
            text='V2_TEST_DONE'
          }
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        if(nested && views.length===1) {
          const until=performance.now()+1500
          while(!scene.writes.length && performance.now()<until)await new Promise(r=>setTimeout(r,5))
          dispatchedBeforeEnd=scene.writes.length===1
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
