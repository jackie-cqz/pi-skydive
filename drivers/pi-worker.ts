import {setTimeout as sleep} from 'node:timers/promises'
import {findShortcut} from '../core/action.mjs'
import {requestGate,capabilities,protocol} from './lease.mjs'
// Launched by daily.mjs with a private IPC pipe and a blank Pi profile.
// The local provider issues one fixed call and never sees a desktop payload.
import {createVisualOCR,inspectVisual,visualDispatch} from './visual-session.mjs'
import {VERSION} from '@earendil-works/pi-coding-agent'
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {Type} from 'typebox'
import {diagnose,interlock,releaseRevision,outlineTools,workerTools} from './pi-computer-use.mjs'
import {previewWindow,pixelTiles,visualProbe} from './local-preview.mjs'
import {fingerprint} from '../core/bootstrap.mjs'
import {closeOrphan,platformEntry,build,pinned} from './daily.mjs'
import {assertConsole} from './console.mjs'
import {documentScope,expectedDelivery} from '../core/acceleration.mjs'
import {Fault,requireThat as check} from '../core/policy.mjs'
import {flowRoots,surface,prepare,digest,needsDrive,singleMain,verifyMain} from '../core/surface.mjs'
import {rootKey,roots,observeFrame,rejectOverlays} from '../core/observe.mjs'

export default function localWorker(pi){
  const drive=process.env.SKY_DAILY_FLOW==='drive'
  const flow=drive||process.env.SKY_DAILY_FLOW==='flow'
  if(!process.send||!process.connected||VERSION!=='1.4.0'||process.env.PI_OFFLINE!=='1'||
    process.env.PI_COMPUTER_USE_HEADLESS!==String(!drive)||!process.env.PI_CU_SOCKET_PATH)return
  const writes=process.env.SKY_DAILY_ACCESS==='write'
  const native=flow&&process.env.SKY_DAILY_NATIVE==='true'
  const required=workerTools(writes,native)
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
      const leaseId=process.env.SKY_LEASE_ID,capability=capabilities(process.env)
      const connection=requestGate(leaseId,capability)
      const ocr=createVisualOCR()
      let mediaStage,probe,statusProbe,queryText,sequence,candidates,frame,lookId,visualSession,checkMain,scope,readbackOrigin,previewed=false
      let echoReads=0
      const scrub=()=>{
        echoReads=0
        statusProbe?.close()
        statusProbe=undefined
        probe?.close()
        probe=undefined
        ocr.clear()
        mediaStage=queryText=sequence=candidates=frame=lookId=visualSession=checkMain=scope=readbackOrigin=undefined
        previewed=false
      }
      const stop=()=>{connection.revoke();life.abort()}
      const handle=async(row)=>{
        let {name,args,index,requestId,generation,op}=row
        if(op==='REVOKE'||op==='CLOSE'||active.aborted){stop();return}
        let dispatched
        const replyToParent=payload=>{
          if(process.connected&&!active.aborted)
            process.send?.({index,leaseId,generation,requestId,dispatched,rss:process.memoryUsage.rss(),...payload})
        }
        try{
          connection.enter(row)
          check(build===fingerprint(),'reload_required')
          audit()
          assertConsole()
          if(op==='BEGIN'||op==='END'){
            scrub()
            if(op==='BEGIN'){
              scope=row.scope
              if(scope?.discovery)check(native&&!writes&&!drive&&scope.pid>0&&scope.processStart&&scope.bundleId,'lease_scope')
              if(scope)check(scope.build===build&&scope.backendRevision===releaseRevision&&scope.helperHash===pinned&&
                scope.access===(writes?'write':'read')&&scope.drive===drive&&
                String(scope.browser)===process.env.PI_COMPUTER_USE_BROWSER_USE&&
                String(scope.images)===process.env.SKY_DAILY_IMAGES,'lease_scope')
            }
            replyToParent({value:{ack:op,at:performance.timeOrigin+performance.now()}})
            return
          }
          check(required.includes(name),'unexpected_tool')
          if(native&&outlineTools.includes(name)){
            check(frame&&!frame.obstructed&&!frame.popup&&args.stateId===frame.id,'stale_state')
            for(const ref of [args.ref,args.scopeRef])if(ref!==undefined)
              check(frame.nodes.some(n=>n.ref===ref&&!n.picture),'unseen_target')
            if(checkMain)check(await checkMain(true),'window_uncertain')
            const reply=await gate.invoke(ctx,id,name,args,active)
            const d=reply.result?.details
            check(!reply.isError&&d?.tool===name,'outline_unavailable')
            // Never forward unfiltered outlines, notes or backend diagnostics.
            // A search can trigger a new OCR capture and invalidate old refs.
            if(name==='wait_for')check(d.baseStateId===frame.id,'stale_state')
            else if(name!=='read_text')check(d.stateId===frame.id,'stale_state')
            const visible=new Set(frame.nodes.map(n=>n.ref))
            const value=name==='search_ui'?{refs:d.matches.map(n=>n.ref).filter(ref=>visible.has(ref)),more:d.hasMore}:
              name==='wait_for'?{found:d.found===true,timedOut:d.timedOut===true}:
              name==='read_text'?{text:d.text.slice(0,4096),offset:d.offset,more:d.hasMore||d.text.length>4096}:
              {ref:d.target?.ref}
            replyToParent({value})
            return
          }
          // Private single-action flag. It selects the stricter point
          // preflight, never a different delivery or a sequence grant.
          const verifyPoint=name==='act_ui'&&flow&&writes&&drive&&args.verifyPoint===true
          if(verifyPoint)check(frame?.visual&&args.actions?.length===1&&args.actions[0].action==='click'&&
            !args.actions[0].ref&&sequence===undefined,'bad_scope')
          const visual=name==='observe_ui'&&args.mode==='visual'
          const footer=flow&&visual&&args.footer===true
          const iconScan=args.iconScan
          if(iconScan!==undefined){
            check(native&&footer&&(iconScan==='locate'&&!writes&&!drive||
              iconScan==='verify'&&writes&&drive&&args.mediaStage==='results'&&!frame),'bad_scope')
          }
          if(footer){
            mediaStage=args.mediaStage
            if(mediaStage!==undefined)check(drive&&writes&&['entry','echo','results'].includes(mediaStage)&&sequence===undefined,'bad_scope')
            args={...args}
            delete args.iconScan
            delete args.footer
            delete args.mediaStage
          }else if(name==='observe_ui')mediaStage=undefined
          const checkClick=visual&&args.checkClick===true
          if(checkClick){
            check(flow&&drive&&writes&&!frame,'bad_scope')
            if(args.sequence===true)sequence=0
            // This hint is private to the worker, never a backend argument.
            args={root:args.root,mode:args.mode}
          }
          let chosen=frame?.root
          if(name==='find_roots'){
            if(scope)check(args.pid===scope.pid&&args.bundleId===scope.bundleId&&args.kind===scope.kind,'lease_scope')
            check(!candidates&&(args.kind==='window'||flow&&['sheet','dialog','popover','menu'].includes(args.kind))&&(args.app||args.bundleId),'bad_scope')
          }else if(name==='observe_ui'){
            // The local probe provides bilingual full-frame OCR plus toolbar
            // detail. Do not serialize a second OCR pass in the backend.
            if(visual&&(sequence!==undefined||footer))args={...args,readText:'never'}
            chosen??=candidates?.find(w=>w.ref===args.root)
            check(chosen?.available&&args.root===chosen.ref,'bad_scope')
            // Bind a read-only discovery lease on its first observation.
            // A subsequent BEGIN must discover and bind the window again.
            if(scope?.discovery&&!frame){
              check(chosen.pid===scope.pid&&chosen.bundleId===scope.bundleId,'lease_scope')
              scope={...scope,windowId:chosen.windowId,documentKey:digest(chosen.title)}
            }
            if(scope)check(chosen.windowId===scope.windowId&&digest(chosen.title)===scope.documentKey,'lease_scope')
            if(visual&&!flow){
              check(process.env.SKY_DAILY_ACCESS==='vision'&&frame?.complete&&!previewed&&args.readText==='never','bad_scope')
              previewed=true
            }else check(visual||args.mode==='semantic','bad_scope')
          }else{
            const a=args.actions[0]
            if(flow){
              check(writes&&frame&&args.stateId===frame.id&&performance.now()-frame.at<5000&&
                args.actions.length===1&&(drive===needsDrive(a.action)||sequence===1&&a.action==='visualType'||
                  mediaStage==='entry'&&(a.action==='visualType'||a.action==='keypress'&&findShortcut(a.keys))||
                  ['entry','echo'].includes(mediaStage)&&a.action==='confirmSearch'),'bad_scope')
              if(sequence!==undefined)check(sequence===0&&a.action==='click'&&!a.ref||
                sequence===1&&a.action==='visualType'||sequence===2&&a.action==='click'&&a.ref?.startsWith('@p'),'bad_scope')
              args={stateId:frame.id,actions:[prepare(frame,a)]}
            }else check(writes&&frame?.complete&&args.stateId===frame.id&&performance.now()-frame.at<2000&&
              args.actions.length===1&&['setText','press'].includes(a.action)&&
              frame.nodes.some(n=>n.ref===a.ref&&n.visible&&(a.action==='setText'?n.canSet:n.canPress)),'bad_scope')
          }
          if(scope&&frame)check(digest(frame.root.title)===scope.documentKey&&
            frame.root.windowId===scope.windowId&&frame.root.pid===scope.pid,'lease_scope')
          const caretInput=name==='act_ui'&&['visualType','confirmSearch'].includes(args.actions[0].action)
          if(checkMain&&name!=='find_roots'&&!await checkMain(name==='observe_ui'||verifyPoint||caretInput)){
            if(name==='act_ui'){
              replyToParent({value:{blocked:'window_uncertain'}})
              return
            }
            throw new Fault('window_uncertain')
          }
          // The public act_ui uses PID delivery for wheel/drag, which AppKit
          // canvases may silently ignore. Choose one physical delivery up front.
          const input=name==='act_ui'?args.actions[0]:undefined
          if(input?.action==='keypress'&&findShortcut(input.keys)){
            const {currentPlatformBackend:platform}=await import(platformEntry)
            const front=await platform.getFrontmost(active)
            if(front.pid!==frame.root.pid||front.windowId!==frame.root.windowId||front.bundleId!==frame.root.bundleId){
              replyToParent({value:{blocked:'focus_changed'}})
              return
            }
          }
          if(input&&(verifyPoint||sequence!==undefined||['visualType','confirmSearch'].includes(input.action)||input.ref?.startsWith('@p'))){
            const {currentPlatformBackend:platform}=await import(platformEntry)
            dispatched=performance.timeOrigin+performance.now()
            const value=await visualDispatch(platform,visualSession,frame,input,active)
            // Retain a dispatched insertion's origin only for its immediate
            // readbacks. An intervening action or lease reset ends the proof.
            queryText=readbackOrigin=undefined
            if(sequence!==undefined)sequence=value.blocked?3:sequence+1
            if(!value.blocked&&input.action==='visualType'){
              echoReads=2
              readbackOrigin=frame.caret.box
              if(sequence===2||mediaStage==='entry'&&frame.caret.searchStart)queryText=input.text
            }
            visualSession=undefined
            replyToParent({value})
            return
          }
          if(drive&&input&&!input.ref&&['moveMouse','drag','scroll'].includes(input.action)){
            check(frame.visual&&lookId,'bad_scope')
            const {currentPlatformBackend:platform}=await import(platformEntry)
            const {action,x,y,...params}=input
            const pid=frame.root.pid
            const front=await platform.getFrontmost(active)
            check(front.pid===pid&&front.windowId===frame.root.windowId,'focus_changed')
            active.throwIfAborted()
            dispatched=performance.timeOrigin+performance.now()
            const response=await platform.act({action,lookId,pid,policy:'foreground',
              target:input.path?.[0]??{x,y},params:{...params,delivery:'hid'}},{signal:active,timeoutMs:6000})
            lookId=undefined
            check(!response.error&&response.performed?.delivery==='hid','unexpected_delivery')
            replyToParent({value:{frame,outcome:response.outcome,delivery:'hid'}})
            return
          }
          active.throwIfAborted()
          if(input)dispatched=performance.timeOrigin+performance.now()
          let reply
          try{reply=await gate.invoke(ctx,id,name,args,active)}
          catch(error){
            if(name==='observe_ui'&&!(error instanceof Fault))throw new Fault('observation_failed')
            throw error
          }
          active.throwIfAborted()
          const d=reply.result?.details
          check(!reply.isError&&d?.tool===name,name==='observe_ui'?'observation_failed':'backend_error')
          if(name==='find_roots'){
            const main=flow&&singleMain(d,args)
            if(main){
              checkMain=async(reading)=>{
                try{
                  const {currentPlatformBackend:platform}=await import(platformEntry)
                  probe??=await visualProbe(active,true)
                  return await verifyMain(main,()=>platform.getFrontmost(active),probe,reading)
                }catch{active.throwIfAborted();return false}
              }
            }
            d.mainVerified=!!checkMain&&await checkMain(true)
            // AX and WindowServer may publish their foreground state a frame
            // apart after a reopen. Retry the original geometry proof only.
            if(main&&!d.mainVerified){
              await sleep(120,undefined,{signal:active})
              d.mainVerified=await checkMain(true)
            }
            candidates=flow?flowRoots(d,args):roots(d,args)
          }else{
            if(name==='act_ui'&&!drive){
              if(!expectedDelivery(frame,input,d.execution,flow)){
                const step=d.execution?.steps?.[0]
                if(flow&&input.action==='setText'&&step?.delivery==='pid'){
                  check(step.outcome==='worked','pid_effect_unconfirmed')
                  check(step.evidence?.value===input.text,'pid_value_unconfirmed')
                }
                throw new Fault('unexpected_delivery')
              }
            }
            check(rootKey(d.target)===rootKey(chosen),'root_changed')
            if(flow){
              // 0.5.1 also reports target_closed for a temporarily unlisted
              // window. Preserve the exact status after checking AX delivery
              // and the source state. Neither status proves a field value.
              if(name==='act_ui'&&!drive&&(input.action==='setText'||native&&input.action==='press')&&d.status!=='ok'){
                check(d.baseStateId===frame.id,'state_changed')
                check(d.target.windowTitle===chosen.title,'title_changed')
                check(d.execution.steps[0].delivery==='ax','pid_readback_unavailable')
                throw new Fault(['target_closed','post_action_observation_failed'].includes(d.status)?d.status:'unexpected_status')
              }
              frame=surface(d,chosen,frame)
              if(scope)check(digest(frame.root.title)===scope.documentKey,'target_changed')
              frame.visual=visual
              if(scope?.pageKey){
                const root={...frame.root,processStart:scope.processStart,documentKey:scope.documentKey}
                check(documentScope({...frame,root})?.key===scope.pageKey,'document_changed')
              }
              lookId=d.lookId
            }else frame=rejectOverlays(observeFrame(d,chosen,frame))
          }
          if(visual&&!flow){
            const count=await previewWindow(reply.result.content,active)
            replyToParent({value:{count}})
            return
          }
          if(flow&&name!=='find_roots'){
            const image=visual?reply.result.content.find(c=>c.type==='image'):undefined
            if(visual)check(image?.data?.length&&image.data.length<=16*1024*1024,'no_image')
            const x=d.execution
            const visualHash=image?digest(image.data):undefined
            let tiles
            const metrics=image&&process.env.SKY_VISUAL_METRICS==='1'?{}:undefined
            visualSession=undefined
            if(image){
              const {currentPlatformBackend:platform}=await import(platformEntry)
              probe??=await visualProbe(active,true)
              if(mediaStage==='results'||native&&footer)statusProbe??=await visualProbe(active,true)
              const results=await Promise.all([
                sequence===undefined||sequence===0?pixelTiles(image,frame.size,active):undefined,
                inspectVisual(platform,frame,image,active,{origin:readbackOrigin,checkClick,ocr,visualHash,metrics,sequence,queryText,probe,footer,mediaStage,statusProbe,native,iconScan})
              ])
              tiles=results[0]
              visualSession=results[1]
              if(visualSession&&tiles)visualSession.tiles=tiles
              if(readbackOrigin&&(--echoReads<=0||sequence!==2&&mediaStage!=='echo'))queryText=readbackOrigin=undefined
            }
            replyToParent({metrics,value:{frame,tiles,alternate:visualSession?.alternate,alternateHash:visualSession?.alternateHash,visualHash,
              image:!checkClick&&process.env.SKY_DAILY_IMAGES==='true'?image:undefined,
              outcome:x?.outcome,delivery:x?.steps?.[0]?.delivery}})
            return
          }
          // Never forward backend diagnostic text.
          const keys=name==='find_roots'?['tool','windows','totalMatches','returned','hasMore','mainVerified']:
            ['tool','status','kind','target','capture','view','baseStateId','outline','execution']
          const details=Object.fromEntries(keys.map(k=>[k,d[k]]))
          replyToParent({value:{isError:false,result:{details}}})
        }catch(e){replyToParent({error:e instanceof Fault?e.message:true});stop()}
        finally{connection.leave()}
      }
      process.once('disconnect',stop)
      process.on('message',handle)
      process.send?.({index:0,leaseId,value:{revision:releaseRevision,build,protocol,pid:process.pid,capability}})
      if(!active.aborted)await new Promise<void>(resolve=>active.addEventListener('abort',()=>resolve(),{once:true}))
      process.off('message',handle)
      process.off('disconnect',stop)
      scrub()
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
