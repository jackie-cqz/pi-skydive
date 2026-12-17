import {interruptible} from './controller.mjs'
import {requireThat as check} from './policy.mjs'

// One promise owns the native path. A producer may reserve exactly one slot
// behind it. Cancellation wakes a blocked offer even if a driver never replies.
export function serialWriter({step,signal,fail,trace}){
  let running,candidate,error,closed=false,peak=0
  const frozen=Promise.withResolvers()
  const stop=()=>{closed=true;candidate=undefined;frozen.resolve()}
  signal.addEventListener('abort',stop,{once:true})
  function pump(item){
    running=Promise.resolve().then(()=>{
      signal.throwIfAborted()
      check(!closed,'cancelled')
      return step(item)
    }).catch(e=>{
      error=e;stop();fail(e)
    }).finally(()=>{
      running=undefined
      if(!closed&&candidate){
        const next=candidate
        candidate=undefined
        pump(next)
      }
    })
  }
  async function wait(){
    if(running)await interruptible(running,signal)
    if(error)throw error
    signal.throwIfAborted()
  }
  return {
    discardPending:stop,
    async offer(item){
      while(candidate)await Promise.race([wait(),frozen.promise])
      signal.throwIfAborted()
      check(!closed,'cancelled')
      trace.mark('admitted')
      if(!running)pump(item)
      else{candidate=item;peak=1;trace.mark('queuePeak')}
    },
    async drain(){while(running)await wait();if(error)throw error},
    async close(){stop();signal.removeEventListener('abort',stop);await running},
    get peak(){return peak}
  }
}
