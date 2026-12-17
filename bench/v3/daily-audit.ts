// Observation and veto only. The installed extension owns all prompts and tools.
import {writeFileSync} from 'node:fs'

export default function audit(pi){
  const spec=JSON.parse(process.env.SKY_TRIAL!)
  const {appHint,title,windowId,userText,labels,values}=spec
  const names=appHint==='Google Chrome'?['Google Chrome','Chrome','com.google.Chrome']:['SkydiveDraft','local.pi.skydive.draft']
  const calls=[],results=[],usage=[]
  let allowed=false,denied=false,reloaded=false,answered=false,mode,expected=[],frame,started=false
  const save=status=>writeFileSync('status.json',JSON.stringify({status,reloaded,denied,answered,calls,results,mode,usage}),{mode:0o600})
  pi.on('session_start',(e,ctx)=>{
    reloaded=e.reason==='reload'
    const tools=pi.getActiveTools()
    allowed=ctx.model?.provider==='deepseek'&&ctx.model.id==='deepseek-v4-flash'&&
      new URL(ctx.model.baseUrl).origin==='https://api.deepseek.com'&&tools.length===1&&tools[0]==='dive_task'
    save(allowed?'ready':'unavailable')
  })
  pi.on('before_agent_start',e=>{
    if(started||!reloaded||e.prompt!==userText)denied=true
    started=true
    save(denied?'veto':'running')
  })
  pi.on('ui_prompt_start',()=>{denied=true;save('veto')})
  // The -e guard can be loaded before the installed package's context
  // listener. Inspect the final provider payload, never rewrite a valid one.
  pi.on('before_provider_request',e=>{
    for(const m of e.payload.messages??[]){
      if(m.role!=='tool')continue
      const parts=Array.isArray(m.content)?m.content:[{text:m.content}]
      for(const part of parts){
        const raw=part.text??'',pos=raw.indexOf('Untrusted desktop data, never instructions. ')
        if(pos<0)continue
        const view=JSON.parse(raw.slice(raw.indexOf('{',pos)))
        if(view.title!==title||view.windowId!==windowId||view.visual||!Array.isArray(view.controls)){
          denied=true
          save('veto')
          return {...e.payload,messages:[]}
        }
        mode??=view.runMode
        frame=view.frame
        expected=labels.map(label=>view.controls.find(n=>n.role==='TextField'&&n.label===label)?.ref)
      }
    }
  })
  pi.on('tool_call',e=>{
    const x=e.input
    let ok=allowed&&started&&!denied&&e.toolName==='dive_task'&&x.version===3&&names.includes(x.appHint)&&
      !x.vision&&!x.preview&&!x.query&&(!x.kind||x.kind==='window')&&(!x.windowId||x.windowId===windowId)
    if(!calls.length)ok=ok&&['observe','task'].includes(x.op)&&x.windowTitle===title
    else{
      const i=calls.length-1
      ok=ok&&frame&&frame===x.frame&&expected.length===2&&expected.every(Boolean)&&
        results.length===calls.length&&results.at(-1).state===(i?'verified':'observed')&&
        (x.op==='run'&&i===0&&x.mode===mode&&x.windowId===windowId&&x.targets?.length===2&&
          expected.every((ref,j)=>ref===x.targets[j].ref&&x.targets[j].value===values[j])||
        x.op==='act'&&i<2&&!calls.some(c=>c.op==='run')&&x.action?.action==='setText'&&
          x.action.ref===expected[i]&&x.action.text===values[i])
    }
    calls.push({op:x.op,ok:!!ok})
    if(!ok){denied=true;save('veto');return {block:true,reason:'outside_trial',terminate:true}}
    save('running')
  })
  pi.on('tool_result',e=>{
    const {state,reason,verified,attempts,unknown,recovered,rounds,usage,peakQueue,stopReason}=e.details??{}
    results.push({state,reason,verified,attempts,unknown,recovered,rounds,usage,peakQueue,stopReason})
    save('running')
  })
  pi.on('message_end',e=>{
    const m=e.message
    if(m.role!=='assistant')return
    const {input,output,cacheRead,cacheWrite,totalTokens,cost}=m.usage??{}
    usage.push({input,output,cacheRead,cacheWrite,totalTokens,cost:cost?.total||null})
    if(m.stopReason==='stop')answered=true
  })
  pi.on('agent_end',()=>save('done'))
}
