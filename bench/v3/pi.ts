// Installed only by paid.py, in an otherwise empty Pi TUI in a private cwd.
// The real agent chooses tool arguments. This independent guard can only veto.
import {writeFileSync} from 'node:fs'
import {installDive} from '../../extensions/pi-dive.ts'
import {build} from '../../drivers/daily.mjs'
import {values,labels,request} from './fixture.mjs'

export default async function audit(pi){
  const count=Number(process.env.SKY_COUNT),group=process.env.SKY_GROUP
  const direct=group==='F'
  let frame
  const multi=count>1&&['C','D'].includes(group)
  let start=0,allowed=false,expected=[],denied=false,step=0
  const events=[],calls=[],results=[],usage=[]
  const mark=(name,value=1,at=performance.now())=>events.push({name,value,ms:at-start})
  function save(status){
    writeFileSync('status.json',JSON.stringify({status,build:build.slice(0,12),events,calls,results,usage,denied,
      origin:performance.timeOrigin+start}),{mode:0o600})
  }
  await installDive(pi,false,undefined,undefined,(e,base)=>mark(e.name,e.value,base+e.ms))
  pi.on('session_start',(e,ctx)=>{
    allowed=ctx.model?.provider==='deepseek'&&ctx.model.id==='deepseek-v4-flash'&&
      new URL(ctx.model.baseUrl).origin==='https://api.deepseek.com'&&
      pi.getActiveTools().every(name=>name==='dive_task')&&pi.getActiveTools().includes('dive_task')
    save(allowed?'ready':'unavailable')
  })
  pi.on('before_agent_start',e=>{
    start=performance.now()
    mark('turnStart')
    if(e.prompt!==request(count))allowed=false
    e.systemPromptOptions.appendSystemPrompt+='\n仅处理本次自建 SkydiveBench 表单。应用名请用 SkydiveBench。先用 version 3 op observe，不传筛选条件。'+
      (direct?'若观察返回 nextRun，原样使用一次，否则停止。':multi?'接着用一次 op run，按用户原顺序，mode 取 '+(group==='D'?'stream':'batch')+'，字段值照抄。':'之后按用户顺序，每次只做一次 op act setText，使用最新 frame。')+
      '每次 act 或 run 的返回内容已经包括最新独立回读。最后一项成功后直接简单答复，不再调用任何工具。任何失败立即报告，禁止重试和其它操作。'
    save('running')
  })
  for(const phase of ['turn_start','before_provider_request','ui_prompt_start','message_start']){
    pi.on(phase,()=>{mark(phase);save('running')})
  }
  pi.on('context',e=>{
    const last=e.messages.at(-1)
    if(last?.role!=='toolResult')return
    const line=last.content?.find(c=>c.text?.startsWith('Untrusted desktop data'))?.text
    if(!line)return
    const view=JSON.parse(line.slice(line.indexOf('{')))
    if(view.title!==process.env.SKY_TITLE||view.windowId!==Number(process.env.SKY_WINDOW)){
      allowed=false
      return {messages:e.messages.map(m=>m.role==='toolResult'?{...m,content:[]}:m)}
    }
    frame=view.nextRun?.frame
    expected=labels.slice(0,count).map((label,i)=>({
      ref:view.controls.find(n=>n.role==='TextField'&&n.label===label)?.ref,value:values[i]}))
  })
  pi.on('tool_call',e=>{
    const x=e.input
    let ok=allowed&&!denied&&e.toolName==='dive_task'&&x.version===3&&x.appHint==='SkydiveBench'&&
      !x.vision&&!x.preview&&!x.query&&calls.length<count+1
    if(!calls.length)ok=ok&&['observe','task'].includes(x.op)
    else if(direct)ok=ok&&calls.length===1&&x.op==='run'&&x.mode==='direct'&&frame&&x.frame===frame&&
      x.windowId===Number(process.env.SKY_WINDOW)&&!x.targets&&!x.goal&&!x.action
    else if(multi)ok=ok&&calls.length===1&&x.op==='run'&&x.mode===(group==='C'?'batch':'stream')&&
      expected.length===count&&x.targets?.length===count&&expected.every((n,i)=>n.ref&&n.ref===x.targets[i].ref&&n.value===x.targets[i].value)
    else ok=ok&&x.op==='act'&&x.action?.action==='setText'&&expected[step]?.ref&&
      x.action.ref===expected[step].ref&&x.action.text===expected[step++].value
    calls.push({op:x.op,ok:!!ok})
    if(!ok){denied=true;save('veto');return {block:true,reason:'outside_trial',terminate:true}}
  })
  pi.on('tool_result',e=>{
    const {state,reason,verified,attempts,unknown,rounds,usage,peakQueue,stopReason}=e.details??{}
    if(/VAL-|SkydiveBench|sky-[0-9]|@e[0-9]|data:image/.test(JSON.stringify([e.content,e.details])))denied=true
    results.push({modelRequests:e.details?.modelRequests,state,reason,verified,attempts,unknown,rounds,usage,peakQueue,stopReason})
    save('running')
  })
  pi.on('message_end',e=>{
    const m=e.message
    if(m.role!=='assistant')return
    const {input,output,cacheRead,cacheWrite,totalTokens,cost}=m.usage??{}
    usage.push({input,output,cacheRead,cacheWrite,totalTokens,cost:cost?.total??null})
    if(m.stopReason==='stop')mark('outerAnswerEnd')
  })
  pi.on('agent_end',()=>save('done'))
}
