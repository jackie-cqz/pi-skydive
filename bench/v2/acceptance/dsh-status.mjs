import {randomUUID} from 'node:crypto'
import {realpathSync} from 'node:fs'
import {dirname,join} from 'node:path'
import assert from 'node:assert/strict'
export const name='skydive-readiness'
export const inject=['agents','tools','computerUse','subprocess','systemPrompt']
export function apply(ctx){
  const base=dirname(realpathSync(process.env.DSH_HOME))
  assert.match(base,/^\/private\/tmp\/sky-dsh-[a-zA-Z0-9_-]+$/)
  assert.equal(realpathSync(process.cwd()),join(base,'empty'))
  async function check(){
    for(let i=0;i<40&&!ctx.computerUse?.providerName;i++)await new Promise(resolve=>setTimeout(resolve,300))
    console.log('SERVICES',!!ctx.computerUse,!!ctx.subprocess,!!ctx.systemPrompt,ctx.computerUse?.providerName)
    const obs=await ctx.agents.create({sessionId:randomUUID(),meta:{cwd:process.cwd()}})
    try{
      const {results}=await ctx.tools.execute({agent:obs.agent,signal:AbortSignal.timeout(15000),
        calls:[{type:'tool-call',name:'cua_flow',id:randomUUID(),arguments:JSON.stringify({op:'status'})}]})
      const r=results[0].result
      if(r.isError)throw Error('status_failed '+r.error.message.slice(0,210))
      const {caps,transport}=r.value
      const booleans=Object.fromEntries(Object.entries(caps).filter(([,v])=>typeof v==='boolean'))
      const permissions=Object.fromEntries(['accessibility','screenRecording'].map(key=>[key,
        typeof caps.permissions?.[key]==='boolean'?caps.permissions[key]:null]))
      console.log('READY '+JSON.stringify({booleans,permissions,transport:typeof transport==='string'?transport:'unknown'}))
    }finally{await obs.dispose?.()}
  }
  setTimeout(()=>check().then(()=>process.exit(0),e=>{console.error(e.message.slice(0,230));process.exit(1)}),700)
}
