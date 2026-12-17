// Measurement harness only. Production prompts and tools are unchanged.
// A separate audit hook may veto actions outside the generated task.
import {installDive} from '../../extensions/pi-dive.ts'
import {auditTrial} from './daily-audit.ts'
export default async function paired(pi){
  const events=[]
  const mark=(name,value=1,at=performance.now())=>events.push({name,value,ms:performance.timeOrigin+at})
  await installDive(pi,false,undefined,undefined,(e,base)=>mark(e.name,e.value,base+e.ms))
  pi.on('before_agent_start',()=>{mark('turnStart')})
  pi.on('before_provider_request',()=>{mark('before_provider_request')})
  pi.on('message_end',e=>{if(e.message.role==='assistant'&&e.message.stopReason==='stop')mark('outerAnswerEnd')})
  auditTrial(pi,events)
}
