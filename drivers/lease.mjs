import {randomUUID} from 'node:crypto'
import {digest} from '../core/frame-id.mjs'
import {Fault,requireThat as check} from '../core/policy.mjs'
import {interruptible} from '../core/controller.mjs'

export const protocol=2
export function capabilities(env){
  return digest(['SKY_DAILY_ACCESS','SKY_DAILY_FLOW','SKY_DAILY_IMAGES','SKY_DAILY_NATIVE','PI_COMPUTER_USE_HEADLESS',
    'PI_COMPUTER_USE_BROWSER_USE','PI_COMPUTER_USE_HELPER_APP_PATH','PI_CU_SOCKET_PATH'].map(k=>env[k]))
}

// Connection counters survive END. An invalid transition poisons the connection.
export function requestGate(leaseId,capability){
  let sequence=0,generation=0,active=false,busy=false,invalid=false,partition
  const used=new Set()
  return {
    enter(row){
      try{
        check(!invalid&&!busy&&row.leaseId===leaseId&&row.index===sequence+1&&
          typeof row.requestId==='string'&&row.requestId.length>0&&!used.has(row.requestId),'ipc_sequence')
        sequence++;used.add(row.requestId)
        if(row.op==='BEGIN'){
          check(!active&&row.generation===generation+1&&row.capability===capability,'ipc_generation')
          const target=digest(row.scope)
          check(!partition||row.scope&&partition===target,'lease_scope')
          partition=target
          active=true;generation++
        }else{
          check(active&&row.generation===generation&&['CALL','END'].includes(row.op),'ipc_generation')
          if(row.op==='END')active=false
        }
        busy=true
      }catch(e){invalid=true;throw e}
    },
    leave(){busy=false},
    revoke(){invalid=true}
  }
}

export function createManager({open,idleMs=12000,lifeMs=150000,taskMs=90000,now=()=>performance.now()}){
  const sessionId=randomUUID()
  let slot,epoch=0,tail=Promise.resolve(),draining=Promise.resolve(),unsafe=false
  function destroy(s){
    if(!s)return draining
    if(s.closing)return s.closing
    if(slot===s)slot=undefined
    clearTimeout(s.idle);clearTimeout(s.expire);clearInterval(s.monitor)
    s.life.abort(new Fault('lease_invalid'))
    const closing=(async()=>{
      try{
        const remote=await s.ready
        if(remote)await remote.close()
      }catch(e){if(s.remote||e?.message==='cleanup_failed')unsafe=true}
    })()
    s.closing=closing
    draining=Promise.all([draining,closing]).then(()=>{})
    return draining
  }
  function close(){epoch++;return destroy(slot)}
  async function acquire(options){
    const {key,signal,trace,retain=false,watch=false}=options
    const start=epoch
    let unlock
    const prior=tail
    tail=new Promise(resolve=>{unlock=resolve})
    await prior
    let s,released=false,busy=false,timer
    const requested=key?{...key,sessionId}:null
    const scope=digest(requested)
    const checkActive=()=>{
      signal.throwIfAborted()
      check(start===epoch,'cancelled')
      check(!unsafe,'cleanup_failed')
      if(s){s.life.signal.throwIfAborted();check(slot===s,'lease_invalid')}
    }
    const revoke=()=>{void destroy(s)}
    const done=async(valid=true)=>{
      if(released)return
      released=true
      try{
        if(valid&&!busy&&slot===s&&s?.remote){
          checkActive()
          await s.remote.end?.(signal,trace)
          checkActive()
          if(retain&&key&&s.remote.begin&&s.remote.end){
            s.idle=setTimeout(()=>destroy(s),idleMs)
            s.idle.unref?.()
            return
          }
        }
        await destroy(s)
        check(!unsafe,'cleanup_failed')
      }catch(e){await destroy(s);throw e}
      finally{
        signal.removeEventListener('abort',revoke);clearTimeout(timer)
        trace?.mark('release')
        unlock()
      }
    }
    try{
      checkActive()
      trace?.mark('leaseAcquire')
      if(slot&&(!key||scope!==slot.scope||slot.deadline-now()<taskMs+1500||slot.remote?.closed)){
        trace?.mark('invalidate')
        await destroy(slot)
      }
      await draining
      checkActive()
      if(!slot){
        trace?.mark('leaseMiss')
        const life=new AbortController()
        const leaseId=randomUUID()
        const ttl=watch?175000:lifeMs
        s=slot={life,leaseId,deadline:now()+ttl,scope}
        s.expire=setTimeout(revoke,ttl)
        s.expire.unref?.()
        s.ready=Promise.resolve().then(()=>open({...options,signal:life.signal,leaseId}))
        s.ready.then(remote=>{s.remote=remote},()=>{})
      }else{
        s=slot;clearTimeout(s.idle)
        trace?.mark('leaseHit')
      }
      signal.addEventListener('abort',revoke,{once:true})
      if(!watch){timer=setTimeout(revoke,taskMs);timer.unref?.()}
      const operation=AbortSignal.any([signal,s.life.signal])
      const remote=await interruptible(s.ready,operation)
      checkActive()
      await remote.begin?.(requested,operation,trace)
      checkActive()
      if(!s.monitor&&remote.health&&key){
        let testing=false
        s.monitor=setInterval(async()=>{
          if(testing||slot!==s||s.busy)return
          testing=true
          try{await remote.health()}catch{revoke()}finally{testing=false}
        },1500)
        s.monitor.unref?.()
      }
      return {
        signal:operation,
        async invoke(name,args,requestSignal=signal){
          checkActive()
          check(!released&&!busy,'lease_busy')
          const live=AbortSignal.any([operation,requestSignal])
          live.throwIfAborted()
          busy=s.busy=true
          try{
            const out=await interruptible(remote.invoke(name,args,live,trace),live)
            checkActive()
            return out
          }catch(e){revoke();throw e}
          finally{busy=s.busy=false}
        },
        close:done
      }
    }catch(e){await done(false);throw e}
  }
  return {acquire,close,get active(){return !!slot}}
}
