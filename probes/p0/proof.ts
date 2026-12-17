import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {writeFileSync} from 'node:fs'
import { Type } from 'typebox'
const save = data=>writeFileSync('trace.json',JSON.stringify(data,null,2))
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
export default function(pi){
 pi.registerProvider("local-probe",{api:"offline-stream",baseUrl:"https://offline.invalid",apiKey:"local-fake",models:[{id:"fixture",name:"Fixture",reasoning:false,input:["text"],cost:{input:0,output:0,cacheRead:0,cacheWrite:0},contextWindow:32000,maxTokens:2000}],streamSimple(model,context,options){
 const out=createAssistantMessageEventStream()
 const partial={role:"assistant",content:[{type:"text",text:""}],api:model.api,provider:model.provider,model:model.id,usage:{input:0,output:0,totalTokens:0,cacheWrite:0,cacheRead:0,cost:{input:0,output:0,cacheRead:0,cacheWrite:0,total:0}},stopReason:"pending",timestamp:Date.now()}
 ;(async()=>{
 out.push({type:"start",partial});out.push({type:"text_start",contentIndex:0,partial})
 for(const d of ['{"key":','"7"}\n','{"key":"+"}\n','{"key":"2"}\n']){
   await sleep(45)
   if(options.signal?.aborted){partial.stopReason='aborted';out.push({type:'error',reason:'aborted',error:partial});out.end();return}
   partial.content[0].text+=d;out.push({type:'text_delta',delta:d,contentIndex:0,partial})
 }
 out.push({type:'text_end',content:partial.content[0].text,contentIndex:0,partial})
 partial.stopReason='stop';out.push({type:'done',reason:'stop',message:partial});out.end()
 })()
 return out
 }})
 pi.registerTool({name:'offline_test',label:'Offline',description:'offline fixture only',parameters:Type.Object({}),executionMode:'sequential',exposure:'model-only',async execute(){return {content:[{type:'text',text:'fixture'}],details:{}}}})
 pi.on('session_start',async (event,ctx)=>{
 const trace={tool:pi.getAllTools().some(t=>t.name==='offline_test'),mode:ctx.mode,model:ctx.model?.id,cases:[]}
 try{
 for(const test of ['full','cancel']){
 const ac=new AbortController(),start=performance.now(),step={test,events:[],accepted:[]};trace.cases.push(step)
 const model=ctx.modelRegistry.find('local-probe','fixture')
 if(!model)throw Error('model missing')
 const stream=ctx.modelRegistry.streamSimple(model,{messages:[{role:'user',content:'local',timestamp:Date.now()}]},{signal:ac.signal})
 let s=''
 for await (const e of stream){
 const t=Math.round(performance.now()-start);step.events.push([e.type,t])
 if (e.type==='text_delta' && !ac.signal.aborted) {
 s+=e.delta
 while(s.includes('\n')){
 const pos=s.indexOf('\n'),obj=JSON.parse(s.slice(0,pos));s=s.slice(pos+1)
 if(['7','+','2'].includes(obj.key))step.accepted.push([obj.key,t])
 if(test==='cancel') ac.abort()
 }}
 }
 }
 }catch(e){trace.error=String(e)}
 save(trace)
 })
}
