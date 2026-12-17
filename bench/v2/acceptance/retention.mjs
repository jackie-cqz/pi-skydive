import {form} from './stops.mjs'
import {backend,bind} from './run.mjs'
import {locate,rejectOverlays} from '../../../core/observe.mjs'
import {requireThat as check} from '../../../core/policy.mjs'
export async function retention({proof,invoke,signal}){
  const marker=process.env.SKY_CANARY
  check(/^Canary-[a-f0-9]{20}$/.test(marker),'no_marker')
  await form(async w=>{
    const driver=backend(async(name,args,s)=>{
      const result=await invoke(name,args,s)
      if(name==='find_roots')proof.matches=result.result.details.windows.map(r=>[r.windowTitle===w.title,r.isOnscreen,r.isMinimized,r.pairing?.confidence])
      return result
    })
    try{
      const frame=rejectOverlays(await bind(driver,w.query,r=>r.title===w.title,signal))
      const first=f=>locate(f,{role:'field',label:'分类'})
      const n=first(frame)
      check(n.identifier==='sky-group'&&n.value==='','foreign_field')
      const inspected=await driver.inspect(frame,n,signal)
      proof.inspect=inspected.ref===n.ref
      const expanded=await driver.inspect(frame,n,signal,2)
      proof.expand=expanded.ref===n.ref
      const found=await driver.search(frame,'分类',signal)
      proof.search=found.includes(n)
      const fresh=rejectOverlays(await driver.observe(signal))
      check(first(fresh).value===''&&first(fresh).identifier===n.identifier,'changed')
      const result=await driver.act(fresh,first(fresh),{action:'setText',ref:first(fresh).ref,text:marker},signal)
      check(first(result).value===marker,'write_mismatch')
      const page=await driver.readText(result,first(result),signal)
      proof.read=page.text===marker
      const ready=await invoke('wait_for',{stateId:result.id,text:'代号',until:'present',timeoutMs:2500},signal)
      proof.ready=!ready.isError&&ready.result.details.found===true
      proof.sample=w.events().filter(e=>e.event==='group'&&e.first===marker).length===1
      check(proof.inspect&&proof.expand&&proof.search&&proof.read&&proof.ready&&proof.sample,'probe_failed')
    }finally{driver.close()}
  })
}
