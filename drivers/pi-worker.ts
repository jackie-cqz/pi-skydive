// Launched by daily.mjs with a private IPC pipe and a blank Pi profile.
// The local provider issues one fixed call and never sees a desktop payload.
import {VERSION} from '@earendil-works/pi-coding-agent'
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {Type} from 'typebox'
import {diagnose,interlock,releaseRevision} from './pi-computer-use.mjs'
import {previewWindow} from './local-preview.mjs'
import {closeOrphan} from './daily.mjs'
import {assertConsole} from './console.mjs'
import {requireThat as check} from '../core/policy.mjs'
import {rootKey,roots,observeFrame,rejectOverlays} from '../core/observe.mjs'

export default function localWorker(pi){
  if(!process.send||!process.connected||VERSION!=='1.4.0'||process.env.PI_OFFLINE!=='1'||
    process.env.PI_COMPUTER_USE_HEADLESS!=='true'||!process.env.PI_CU_SOCKET_PATH)return
  const writes=process.env.SKY_DAILY_ACCESS==='write'
  const required=['find_roots','observe_ui',...(writes?['act_ui']:[])]
  const gate=interlock()
  pi.on('tool_call',e=>gate.check(e))
  pi.on('session_shutdown',()=>gate.shutdown())
  let started=false,issued=false
  pi.registerTool({name:'dive_local',label:'Local',description:'One private desktop session',
    parameters:Type.Object({},{additionalProperties:false}),reachesTools:()=>required,
    async execute(id,_,signal,update,ctx){
      const audit=()=>{
        const status=diagnose(pi.getAllTools(),ctx.tools,required)
        check(status.status==='source_checked'&&status.revision===releaseRevision&&
          ctx.tools.every(t=>t.name==='dive_local'||required.includes(t.name)),'backend_drift')
      }
      check(!started,'repeated')
      started=true
      audit()
      const life=new AbortController()
      const active=AbortSignal.any([life.signal,signal,AbortSignal.timeout(180000)].filter(Boolean))
      let candidates,frame,busy=false,seq=0,previewed=false
      const stop=()=>life.abort()
      const handle=async({name,args,index,close})=>{
        if(close===true){stop();return}
        if(busy||active.aborted||index!==++seq||!required.includes(name)){stop();return}
        busy=true
        try{
          audit()
          assertConsole()
          const visual=name==='observe_ui'&&args.mode==='visual'
          let chosen=frame?.root
          if(name==='find_roots'){
            check(!candidates&&args.kind==='window'&&(args.app||args.bundleId),'bad_scope')
          }else if(name==='observe_ui'){
            chosen??=candidates?.find(w=>w.ref===args.root)
            check(chosen?.available&&args.root===chosen.ref,'bad_scope')
            if(visual){
              check(process.env.SKY_DAILY_ACCESS==='vision'&&frame?.complete&&!previewed&&args.readText==='never','bad_scope')
              previewed=true
            }else check(args.mode==='semantic','bad_scope')
          }else{
            const a=args.actions[0]
            check(writes&&frame?.complete&&args.stateId===frame.id&&performance.now()-frame.at<2000&&
              args.actions.length===1&&['setText','press'].includes(a.action)&&
              frame.nodes.some(n=>n.ref===a.ref&&n.visible&&(a.action==='setText'?n.canSet:n.canPress)),'bad_scope')
          }
          const reply=await gate.invoke(ctx,id,name,args,active)
          active.throwIfAborted()
          const d=reply.result?.details
          check(!reply.isError&&d?.tool===name,'backend_error')
          if(name==='find_roots'){
            candidates=roots(d,args)
          }else{
            if(name==='act_ui'){
              const x=d.execution,step=x?.steps?.[0]
              check(!x?.escalatedToForeground&&!x?.backgroundAttempt&&step?.deliveryPolicy==='ax_only'&&
                step.delivery==='ax','unexpected_delivery')
            }
            check(rootKey(d.target)===rootKey(chosen),'target_changed')
            frame=rejectOverlays(observeFrame(d,chosen,frame))
          }
          if(visual){
            const count=await previewWindow(reply.result.content,active)
            process.send?.({index,value:{count}})
            return
          }
          // Do not forward rendered trees, image content or diagnostic text.
          const keys=name==='find_roots'?['tool','windows','totalMatches','returned','hasMore']:
            ['tool','status','kind','target','capture','view','baseStateId','outline','execution']
          const details=Object.fromEntries(keys.map(k=>[k,d[k]]))
          process.send?.({index,value:{isError:false,result:{details}}})
        }catch{if(process.connected)process.send?.({index,error:true});stop()}
        finally{busy=false}
      }
      process.once('disconnect',stop)
      process.on('message',handle)
      process.send?.({index:0,value:releaseRevision})
      if(!active.aborted)await new Promise<void>(resolve=>active.addEventListener('abort',()=>resolve(),{once:true}))
      process.off('message',handle)
      process.off('disconnect',stop)
      gate.shutdown()
      if(!process.connected)await closeOrphan().catch(()=>{})
      else process.disconnect?.()
      return {content:[{type:'text',text:'closed'}]}
    }
  })
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  pi.registerProvider('dive-local',{baseUrl:'https://offline.invalid',apiKey:'local',api:'dive-local',
    models:[{id:'worker',name:'Local',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model){
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:0,output:0,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(()=>{
        emit('start')
        if(!issued){
          issued=true
          const toolCall={type:'toolCall',id:'local-1',name:'dive_local',arguments:{}}
          msg.content.push(toolCall);emit('toolcall_start');emit('toolcall_delta',{delta:'{}'})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        }else{
          const text='closed'
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
