// Test-only audit. No tool suggestions, goal rewrites or provider payload edits.
import {writeFileSync} from 'node:fs'
export default function audit(pi){
  const {userText,appHint,layout,expected}=JSON.parse(process.env.SKY_TRIAL)
  const tree=layout.startsWith('closed')
  let correct
  const player=layout.startsWith('playing')
  const tools=['list_apps','open_app','find_roots','observe_ui','search_ui','expand_ui','inspect_ui','read_text','wait_for','act_ui']
  const results=[]
  let reloaded=false,started=0,allowed=false,answered=false,writes=0,calls=0,request
  const send=(status,extra={})=>writeFileSync('status.json',JSON.stringify({status,reloaded,answered,calls,writes,
    ms:started?Math.round(performance.now()-started):0,results,...extra}),{mode:0o600})
  pi.on('session_start',(e,c)=>{
    reloaded=e.reason==='reload'
    const names=pi.getActiveTools()
    allowed=appHint==='SkydiveLab'&&names.length===tools.length&&tools.every(k=>names.includes(k))&&
      c.model?.provider==='deepseek'&&c.model.id==='deepseek-v4-flash'&&new URL(c.model.baseUrl).origin==='https://api.deepseek.com'
    send(allowed?'ready':'unavailable',{names})
  })
  pi.on('before_agent_start',e=>{
    allowed=allowed&&reloaded&&!started&&e.prompt===userText
    started=performance.now();send(allowed?'running':'veto')
  })
  pi.on('tool_call',e=>{
    const name=e.toolName,x=e.input
    request={mode:x.mode,action:x.actions?.[0]?.action,ref:x.actions?.[0]?.ref}
    const bundle='local.pi.skydive.lab'
    const fixture=s=>s===appHint||s===bundle
    let ok=allowed&&started&&++calls<=9&&tools.includes(name)&&(!x.bundleId||x.bundleId===bundle)&&
      !x.pid&&(!x.kind||x.kind==='window')&&(!x.app||fixture(x.app))&&(!x.root||/^@r[0-9]+$/.test(x.root))
    if(name==='find_roots'||name==='open_app')ok=ok&&fixture(x.app??x.bundleId)
    if(name==='list_apps')ok=ok&&x.query===appHint
    if(name==='act_ui'){
      const a=x.actions?.[0]
      ok=ok&&x.actions?.length===1&&writes<(tree?2:1)&&(tree?a?.action==='press'&&/^@e\d+$/.test(a.ref):
        player?a?.action==='click'&&a.ref==='@i1'&&a.x===undefined&&a.y===undefined&&(a.clickCount??1)===1:
          a?.action==='setText'&&a.text==='蓝组')
      if(ok)writes++
    }
    if(!ok){allowed=false;results.push({blocked:name,fields:Object.keys(x),...request});send('veto',{name});return {block:true,terminate:true,reason:'outside_fixture'}}
  })
  pi.on('tool_result',e=>{
    const {state,reason,build,attempts,unknown,verified,change}=e.details??{}
    results.push({op:e.toolName,...request,state,reason,build,attempts,unknown,verified,change,ms:Math.round(performance.now()-started)})
    send('running')
  })
  pi.on('before_provider_request',e=>{
    if(!results.length)return
    const body=JSON.stringify(e.payload.messages?.at(-1)??{})
    const result=results.at(-1)
    result.view=body.includes('Untrusted desktop data')
    result.icon=body.includes('@i1')
  })
  pi.on('message_end',e=>{
    if(e.message.role==='assistant'&&e.message.stopReason==='stop'){
      answered=true
      if(tree)correct=e.message.content.some(part=>part.type==='text'&&part.text.includes(expected))
    }
  })
  pi.on('agent_end',()=>send(allowed?'done':'veto',{correct}))
}
