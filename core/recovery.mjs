import {setTimeout as sleep} from 'node:timers/promises'
import {Fault,requireThat as check} from './policy.mjs'
import {flowRoots,identity,digest} from './surface.mjs'
import {attachIdentity} from '../drivers/profiles.mjs'
import {processForWindow} from '../drivers/applications.mjs'

// No write capability, activation, focus changes or reuse of the old native
// reference. Each probe enumerates fresh roots after retiring the writer.
export async function reconcile({before,manager,api,query,enrich,active,signal,trace,count}){
  const {root}=before
  const timeout=AbortSignal.timeout(5500)
  const live=AbortSignal.any([signal,timeout])
  const q={kind:root.kind,pid:root.pid,bundleId:root.bundleId}
  const same=w=>digest(identity(w))===digest(identity(root))
  async function instance(){
    const fresh=processForWindow(await api.runningApp(query,live),root.pid)
    check(fresh.bundleId===root.bundleId&&fresh.pid===root.pid&&
      fresh.processStart===root.processStart,'target_changed')
    return fresh
  }
  try{
    for(const pause of [0,180,420]){
      if(pause)await sleep(pause,undefined,{signal:live})
      active()
      const process=await instance()
      const profile=await api.verifiedProfile?.(process)
      check(!!profile===!!root.profile,'target_changed')
      active()
      trace.mark('readbackProbe')
      const reader=await manager.acquire({signal:live,key:null,flow:true,writes:false,
        drive:false,browser:true,images:false,retain:false,trace})
      try{
        const read=async(name,args)=>{
          active();count()
          const result=await reader.invoke(name,args,live)
          active()
          return result
        }
        const d=(await read('find_roots',q)).result.details
        const windows=flowRoots(d,q).filter(w=>w.windowId===root.windowId)
        if(!windows.length)continue
        check(windows.length===1,'target_changed')
        const window=attachIdentity(windows[0],process,profile)
        check(same(window),'target_changed')
        if(window.reason==='window_offscreen')continue
        check(window.available,'readback_unavailable')
        const result=await read('observe_ui',{root:window.ref,mode:'semantic'})
        const observed=attachIdentity(result.frame.root,await instance(),profile)
        check(same(observed),'target_changed')
        await enrich?.(result.frame,live)
        active()
        return result
      }finally{await reader.close(false)}
    }
  }catch(e){
    signal.throwIfAborted()
    if(!timeout.aborted)throw e
  }
  throw new Fault('readback_unavailable')
}
