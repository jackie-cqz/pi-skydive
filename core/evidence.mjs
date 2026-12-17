import { isDeepStrictEqual } from 'node:util'
import { requireThat } from './policy.mjs'
import { locate,normal,rejectOverlays } from './observe.mjs'

// Only labels declared in the locally approved scope may cross into a planner
// request. No titles, raw values, element refs or text from unrelated controls.
export function authorizedView(frame,rules,completed) {
  rejectOverlays(frame)
  requireThat(frame.complete,'truncated')
  return rules.map(({id,intent,target,old,value},index)=>{
    const n=locate(frame,target,true)
    return {id,intent,done:completed.has(index),present:!!n,
      ...(n?{writable:n.canPress||n.canSet,atGoal:value===undefined?undefined:n.value===value,
        matchesOld:old===undefined?undefined:n.value===old}:{})}
  })
}

export function resolveIntent(rules,raw) {
  const rule=rules.find(r=>isDeepStrictEqual(raw,r.intent))
  requireThat(rule,'denied_intent')
  return rule
}

function effect(rule,frame) {
  if(rule.receipt) return !!locate(frame,rule.receipt,true)
  const node=locate(frame,rule.target,true)
  if(rule.intent.op==='wait') return !!node
  return !!node && node.value===rule.value
}

export function ledger(contract) {
  const completed=new Set(),attempted=new Set(),changed=new Set(),skipped=new Set()
  let pending
  function check(frame) {
    rejectOverlays(frame)
    for(const i of completed) {
      const r=contract.rules[i]
      if(!r.transient) requireThat(effect(r,frame),'prior_changed')
    }
  }
  return {
    completed,check,
    get uncertain(){return pending!=null},
    counts(){return {attempts:attempted.size,changes:changed.size,verified:completed.size,
      skipped:skipped.size,unknown:pending==null?0:1}},
    prepare(rule,frame) {
      const i=contract.rules.indexOf(rule)
      requireThat(i>=0 && pending==null,'unverified_action')
      check(frame)
      if(completed.has(i)) {
        requireThat(!rule.transient && effect(rule,frame),'duplicate_action')
        return
      }
      requireThat(rule.after.every(j=>completed.has(j)),'out_of_order')
      const node=locate(frame,rule.target,rule.intent.op==='wait')
      if(rule.intent.op==='wait') return {wait:true}
      if(rule.receipt) requireThat(!effect(rule,frame),'preexisting_receipt')
      else if(effect(rule,frame)) {skipped.add(i);completed.add(i);return}
      requireThat(rule.intent.op!=='verify' && !attempted.has(i),'condition_failed')
      if(rule.old!==undefined) requireThat(node.value===rule.old,'old_value')
      const action=rule.intent.op==='set'?{action:'setText',ref:node.ref,text:rule.value}:
        {action:'press',ref:node.ref}
      requireThat(action.action==='setText'?node.canSet:node.canPress,'unsupported_action')
      return {node,action}
    },
    admit(rule) {
      const i=contract.rules.indexOf(rule)
      requireThat(i>=0 && !attempted.has(i) && pending==null,'duplicate_action')
      attempted.add(i);pending=i
    },
    verify(rule,frame) {
      rejectOverlays(frame)
      const i=contract.rules.indexOf(rule)
      requireThat(effect(rule,frame),'missing_evidence')
      if(pending!=null) {
        requireThat(i===pending,'out_of_order')
        changed.add(i);pending=undefined
      }
      completed.add(i)
      check(frame)
    },
    finish(frame) {
      check(frame)
      requireThat(frame.complete && !this.uncertain && completed.size===contract.rules.length,'incomplete_goal')
      if(contract.receipt) requireThat(locate(frame,contract.receipt),'missing_evidence')
      requireThat(contract.rules.some(r=>!r.transient),'missing_evidence')
    }
  }
}

export function fingerprint(view) {
  return JSON.stringify(view.map(n=>[normal(n.id),n.present,n.done,n.atGoal,n.matchesOld]))
}
