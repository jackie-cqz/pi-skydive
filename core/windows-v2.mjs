import {rootKey} from './observe.mjs'
import {digest,reconcile,verifySources} from './office.mjs'
import {requireThat} from './policy.mjs'
import {interruptible} from './controller.mjs'

// One backend can have only one current state. Source readers cannot act.
// The previous binding is discarded, even when two windows have the same title.
export function windowSet(entries,backend,signal) {
  const identities=new Set()
  requireThat(entries.length>=1 && entries.filter(e=>e.access==='write').length<=1,'write_scope')
  const slots=new Map()
  for(const {key,root,access} of entries) {
    const id=rootKey(root)
    requireThat(key && !slots.has(key) && !identities.has(id) && root.available && root.kind==='window' &&
      ['read','write'].includes(access),'ambiguous_root')
    identities.add(id)
    slots.set(key,{root,id,access})
  }
  let bound,busy=false,closed=false
  const lock=async fn=>{
    signal.throwIfAborted()
    requireThat(!busy&&!closed,'window_busy')
    busy=true
    try {
      const result=await interruptible(fn(),signal)
      requireThat(!closed,'stopped')
      return result
    } finally {busy=false}
  }
  async function select(key) {
    bound=null
    const slot=slots.get(key)
    requireThat(slot,'unknown_window')
    const {bundleId,pid}=slot.root
    const matches=(await backend.find({bundleId,pid,kind:'window'},signal)).filter(w=>rootKey(w)===slot.id)
    requireThat(matches.length===1 && matches[0].available,'target_changed')
    const frame=await backend.bind(matches[0],signal)
    requireThat(frame.complete && rootKey(frame.root)===slot.id,'target_changed')
    bound={slot,frame}
    return frame
  }
  return {
    select:key=>lock(()=>select(key)),
    act:(frame,node,action)=>lock(async()=>{
      requireThat(bound?.frame===frame && bound.slot.access==='write','write_scope')
      const slot=bound.slot
      bound=null
      const next=await backend.act(frame,node,action,signal)
      requireThat(next.complete && rootKey(next.root)===slot.id,'target_changed')
      bound={slot,frame:next}
      return next
    }),
    close(){closed=true;bound=null;backend.close()}
  }
}

// Read A/B twice, including source versions, without exposing object IDs to
// the model. Re-observe C only after both source checks have passed.
export async function handoff(windows,parseSource,resolveOutput,approve,judge) {
  const read=async id=>parseSource(await windows.select(id))
  const sources=[await read('A'),await read('B')]
  const summary=reconcile(...sources)
  const first=resolveOutput(await windows.select('C'))
  requireThat(first.canSet && first.value==='' && first.identifier,'wrong_destination')
  requireThat(await approve(summary.body),'cancelled')
  verifySources(summary,await read('A'),await read('B'))
  const current=await windows.select('C'),output=resolveOutput(current)
  requireThat(output.identifier===first.identifier && output.value==='' && output.canSet,'destination_changed')
  const next=await windows.act(current,output,{action:'setText',ref:output.ref,text:summary.body})
  const after=resolveOutput(next)
  requireThat(after.identifier===output.identifier && after.value===summary.body,'unverified_action')
  const result=await judge()
  requireThat(digest(result.sources)===summary.sources && result.body===summary.body,'judge_rejected')
  return {differences:summary.differences,sourceWrites:0,destinationWrites:1}
}

export function childBinding(parent,previous,candidates,trigger) {
  requireThat(['menu','sheet','dialog','popover'].includes(trigger.kind) && trigger.objectId &&
    trigger.expiresAt>trigger.now && trigger.at<=trigger.now && trigger.epoch===trigger.currentEpoch,'stale_trigger')
  const matches=candidates.filter(c=>c.kind===trigger.kind && !previous.some(p=>rootKey(p)===rootKey(c)) &&
    c.available && c.pid===parent.pid && c.bundleId===parent.bundleId && c.parentId===parent.windowId &&
    c.objectId===trigger.objectId && c.createdAt>=trigger.at && c.createdAt<=trigger.now)
  requireThat(matches.length===1,'unproven_child')
  return matches[0]
}
