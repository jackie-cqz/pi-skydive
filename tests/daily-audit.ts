// Real-model test only. No provider, tools, model instructions or approval callbacks.
// Reject calls outside the named test case before they can have effects.
import {writeFileSync} from 'node:fs'
import {selector} from '../core/task-v2.mjs'
export default function audit(pi){
  const expected=JSON.parse(process.env.SKY_CASE)
  const save=(file,data)=>writeFileSync(file+'.json',JSON.stringify(data),{mode:0o600})
  let calls=0
  const prompts:string[]=[]
  save('prompts',prompts)
  pi.on('ui_prompt_start',event=>{
    prompts.push(event.kind)
    save('prompts',prompts)
  })
  pi.on('session_start',(_e,ctx)=>{
    const names=pi.getAllTools().map(x=>x.name)
    if(ctx.model?.provider!=='deepseek'||ctx.model.id!=='deepseek-v4-flash'||
      new URL(ctx.model.baseUrl).origin!=='https://api.deepseek.com')throw Error('unexpected model')
    save('registry',{entry:names.filter(n=>n==='dive_task').length,
      exposed:names.filter(n=>['find_roots','observe_ui','act_ui','dive_local'].includes(n)).length})
  })
  pi.on('tool_call',e=>{
    const x=e.input
    let ok=++calls===1 && e.toolName==='dive_task' && [2,3].includes(x.version) && expected.ops.includes(x.op)
    if(ok){
      try{
        const q=selector(x.appHint)
        ok=[expected.bundle,expected.app,...(expected.aliases??[])].includes(q.bundleId??q.app)
      }catch{ok=false}
    }
    if(ok&&x.steps)save('shape',x.steps.map(s=>({op:s.op,role:s.role,fields:Object.keys(s)})))
    save('call',{ok,tool:e.toolName,version:x.version,op:x.op,appHint:ok?x.appHint:undefined,verbatim:x.goal===expected.request,
      steps:ok?x.steps?.map(s=>s.op):undefined})
    if(!ok)return {block:true,reason:'outside_live_case'}
  })
  pi.on('tool_result',e=>{
    if(e.toolName!=='dive_task')return
    const {state,reason,attempts,verified,unknown,matches}=e.details??{}
    const leaked=/SkydiveForm |P7-|sky-group|sky-code|AXWindow|data:image|蓝组|K-11|\.app["/]|\/Applications\/|windowTitle|appHandle/.test(JSON.stringify([e.content,e.details]))
    save('result',{state,reason,attempts,verified,unknown,matches,leaked})
  })
}
