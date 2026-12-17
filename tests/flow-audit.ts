// Test-only scope guard. No model, prompt, tool registration or action plan.
import {writeFileSync} from 'node:fs'
export default function audit(pi){
  const reopen=process.env.SKY_AUDIT_REOPEN==='1'
  const visual=process.env.SKY_AUDIT_VISUAL==='1'
  const calls=[],results=[],prompts=[]
  let model=false,reloaded=false
  const save=(done=false)=>writeFileSync('flow-check.json',JSON.stringify({model,reloaded,calls,results,prompts,done}),{mode:0o600})
  pi.on('session_start',(event,ctx)=>{
    reloaded=event.reason==='reload'
    model=ctx.model?.provider==='deepseek'&&ctx.model.id==='deepseek-v4-flash'&&
      new URL(ctx.model.baseUrl).origin==='https://api.deepseek.com'
    save()
  })
  pi.on('ui_prompt_start',e=>{prompts.push(e.kind);save()})
  pi.on('tool_call',e=>{
    const x=e.input
    const op=x?.op
    const action=x?.action?.action
    const ok=model&&e.toolName==='dive_task'&&x.version===3&&
      ['SkydiveForm','local.pi.skydive.form'].includes(x.appHint)&&
      (['observe','task','watch','act','windows'].includes(op)||reopen&&op==='open')&&calls.length<18&&
      (op!=='act'||(reopen?action==='setText'&&x.action.text==='蓝组':visual? action==='click'||(action==='visualType'&&x.action.text==='52727'):['setText','press'].includes(action)))
    calls.push({op,action,ok,version:x.version,vision:x.vision})
    save()
    if(!ok)return {block:true,reason:'outside_test'}
  })
  pi.on('tool_result',e=>{
    const {state,reason,verified,attempts,delivery,rebound,visualInput,popupClick,reopened,visibleWindow,build}=e.details??{}
    const payload=/TEST-|P7-|本地模拟已发送|@e\d|sky-group|data:image/.test(JSON.stringify([e.content,e.details]))
    results.push({state,reason,verified,attempts,delivery,rebound,visualInput,popupClick,reopened,visibleWindow,build,payload})
    save()
  })
  pi.on('agent_end',()=>save(true))
}
