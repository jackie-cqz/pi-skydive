import {installNestedPrivacy} from '../../../core/nested-privacy.mjs'
import {createAssistantMessageEventStream} from '@earendil-works/pi-ai'
import {writeFileSync} from 'node:fs'
import {Type} from 'typebox'
import {interlock,diagnose,releaseRevision} from '../../../drivers/pi-computer-use.mjs'
import {run} from './run.mjs'
import {currentPlatformBackend} from '../../../dist/p6/node_modules/@injaneity/pi-computer-use/src/platform/index.ts'
import {assertConsole} from './session.mjs'

// Test-only, loaded explicitly with no built-in tools, MCP, persistence or
// external model. The model has no parameters for paths, targets or actions.
export default function host(pi) {
  installNestedPrivacy(pi,'skydive_verify')
  const gate=interlock()
  const required=['find_roots','observe_ui','act_ui']
  if(process.env.SKY_VERIFY==='retention')required.push('search_ui','expand_ui','inspect_ui','read_text','wait_for')
  let started=false
  pi.on('tool_call',e=>gate.check(e))
  pi.on('session_shutdown',()=>gate.shutdown())
  pi.registerTool({
    name:'skydive_verify',label:'Verify',description:'Run isolated macOS fixture',
    parameters:Type.Object({},{additionalProperties:false}),reachesTools:()=>required,
    async execute(id,_,signal,update,ctx){
      const scenario=process.env.SKY_VERIFY
      const proof={scenario,passed:false,tools:{},images:0}
      const save=()=>writeFileSync('result.json',JSON.stringify(proof),{mode:0o600})
      const audit=()=>{
        const check=diagnose(pi.getAllTools(),ctx.tools,required)
        if(check.status!=='source_checked'||check.revision!==releaseRevision)throw Error(check.status)
      }
      try {
        if(started)throw Error('repeated')
        assertConsole()
        started=true
        audit()
        proof.source=releaseRevision
        save()
        const invoke=async(name,args,s)=>{
          if(!required.includes(name))throw Error('unexpected_tool')
          if(name==='act_ui'){
            assertConsole()
            if(['panel','vision','lifecycle','pointer'].includes(scenario))throw Error('unexpected_tool')
            if(scenario==='canvas'&&(process.env.SKY_CANVAS_PERMISSION!=='drive'||args.actions.length!==1||
               !['click','moveMouse','setText','keypress'].includes(args.actions[0].action)))throw Error('unexpected_action')
          }
          audit()
          proof.tools[name]=(proof.tools[name]??0)+1
          const result=await gate.invoke(ctx,id,name,args,s)
          const d=result.result?.details
          proof.images+=result.result?.content?.filter(c=>c.type==='image').length??0
          if(result.isError)proof.errorCode=d?.error?.code??d?.code??'tool_error'
          if(name==='act_ui') {
            const x=d?.execution
            const step=x?.steps?.[0]
            ;(proof.deliveries??=[]).push([args.actions[0].action,x?.outcome,step?.delivery,step?.deliveryPolicy,x?.verification?.status,step?.error?.code])
            if(scenario==='voice'&&args.actions[0].action==='press'&&!x?.escalatedToForeground&&!x?.backgroundAttempt&&
              step?.deliveryPolicy==='ax_only'&&step?.delivery==null&&step?.error?.code==='coordinate_unavailable'&&x?.outcome==='didnt')
              proof.closedPanelReceipt=true
            save()
            if(scenario==='canvas'&&process.env.SKY_CANVAS_PERMISSION==='drive'){
              const [delivery,policy]=args.actions[0].action==='click'?['hid','foreground']:
                [args.actions[0].action==='setText'?'ax':'pid','background']
              if(x?.escalatedToForeground||x?.backgroundAttempt||step?.delivery!==delivery||
                 step.deliveryPolicy!==policy)throw Error('bad_delivery')
              return result
            }
            if(x?.escalatedToForeground||x?.backgroundAttempt||step?.deliveryPolicy!=='ax_only'||
               !['ax','pid'].includes(step?.delivery))throw Error('bad_delivery')
          }
          return result
        }
        if(scenario==='retention') {
          const direct=await ctx.executeTool('find_roots',{bundleId:'local.pi.skydive.form'},{signal})
          proof.directBlocked=!!direct.isError&&JSON.stringify(direct).includes('desktop_scope')
          proof.active=ctx.tools.map(t=>t.name).sort()
          if(!proof.directBlocked||proof.active.some(n=>!required.includes(n)&&n!=='skydive_verify'))throw Error('allowlist_error')
        }
        await run({platform:scenario==='pointer'?currentPlatformBackend:null,scenario,invoke,proof,save,signal:AbortSignal.any([signal,AbortSignal.timeout(115000)].filter(Boolean))})
        if(scenario==='retention'){
          proof.markerInLiveBranch=JSON.stringify(ctx.sessionManager.getBranch()).includes(process.env.SKY_CANARY)
          if(proof.images)throw Error('unexpected_image')
        }
        proof.passed=true
      } catch(e) {
        proof.failure=/^[A-Za-z0-9_:-]{1,80}$/.test(e.message)?e.message:'trial_error'
        proof.line=e.stack?.split('\n').slice(1,5).map(l=>l.match(/([\w-]+\.[mc]?[jt]s:\d+:\d+)/)?.[1])
      } finally {save()}
      return {content:[{type:'text',text:proof.passed?'PASS':'STOP'}]}
    }
  })
  const cost={input:0,output:0,cacheRead:0,cacheWrite:0}
  let issued=false
  pi.registerProvider('sky-check',{baseUrl:'https://offline.invalid',apiKey:'fixture',api:'sky-check',
    models:[{id:'verify',name:'verify',reasoning:false,input:['text'],cost,contextWindow:32000,maxTokens:1024}],
    streamSimple(model){
      const out=createAssistantMessageEventStream()
      const msg={role:'assistant',content:[],api:model.api,provider:model.provider,model:model.id,
        usage:{...cost,input:0,output:0,totalTokens:0,cost:{...cost,total:0}},stopReason:'stop',timestamp:Date.now()}
      const emit=(type,extra={})=>out.push({type,contentIndex:0,partial:msg,...extra})
      queueMicrotask(()=>{
        emit('start')
        if(!issued) {
          issued=true
          const toolCall={type:'toolCall',id:'verify-1',name:'skydive_verify',arguments:{}}
          msg.content.push(toolCall);emit('toolcall_start');emit('toolcall_delta',{delta:'{}'})
          emit('toolcall_end',{toolCall});msg.stopReason='toolUse'
        } else {
          const text='complete'
          msg.content.push({type:'text',text});emit('text_start');emit('text_delta',{delta:text});emit('text_end',{content:text})
        }
        out.push({type:'done',reason:msg.stopReason,message:msg});out.end()
      })
      return out
    }
  })
}
