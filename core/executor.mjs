import {nativeChange} from './native-view.mjs'
import {findShortcut,findWindow} from './action.mjs'
import {setTimeout as sleep} from 'node:timers/promises'
import {sameCaret,popupTarget,visualReceipt,usableCaret,atCaret,editorAllowed} from './visual.mjs'
import {compatible,rebind,localPixels,sameSubject,afterVisibilityLoss,afterWebEdit} from './anchors.mjs'
import {controlState} from './progress.mjs'
import {Fault,requireThat as check} from './policy.mjs'
import {prepare,digest,identity} from './surface.mjs'
import {documentScope,independentFields} from './acceleration.mjs'
import {stable} from './transitions.mjs'

const same=(a,b)=>digest(a)===digest(b)
// A click outside the old caret's neighbouring tiles does not need a
// blinking cursor to bind. Text writes and the readback still sample it.
export function clickCheck(previous,action){
  if(!previous?.visual||action?.action!=='click')return false
  if(action.ref?.startsWith('@p'))return true
  const point=action.ref?previous.words?.get(action.ref)?.center:action
  if(!point||!Number.isFinite(point.x)||!Number.isFinite(point.y))return false
  const box=previous.frame.caret?.box
  if(!box)return true
  const [x,y,w,h]=box,margin=32+64+16
  return point.x<x-margin||point.x>x+w+margin||point.y<y-margin||point.y>y+h+margin
}

function wordClick(previous,frame,request){
  const word=previous.words?.get(request.ref)
  check(word,'unseen_target')
  check(request.action==='click'&&request.x===undefined&&request.y===undefined&&
    (request.clickCount??1)===1&&(request.button??'left')==='left','invalid_action')
  const hits=frame.nodes.flatMap(n=>n.ocr).filter(t=>t.text===word.text)
  check(frame.visual&&!frame.partial&&!frame.popup&&!frame.obstructed&&hits.length===1&&
    same(hits[0].box,word.box)&&same(frame.size,previous.frame.size),'target_changed')
  return {action:'click',...word.center}
}

export function exactInsertion(before,after,text){
  if(!text||after.length!==before.length+text.length)return false
  let prefix=0,suffix=0
  while(prefix<before.length&&before[prefix]===after[prefix])prefix++
  while(suffix<before.length&&before.at(-1-suffix)===after.at(-1-suffix))suffix++
  const at=after.indexOf(text,before.length-suffix)
  return at>=0&&at<=prefix
}

export function bind(previous,current,requested,metrics={}){
  if(requested.ref?.startsWith('@t'))requested=wordClick(previous,current.frame,requested)
  if(requested.ref!==undefined)check(previous.refs.has(requested.ref),'unseen_target')
  const a=previous.frame,b=current.frame
  check(same(identity(a.root),identity(b.root)),'target_changed')
  check(sameSubject(a,b),'subject_changed')
  if(requested.action==='keypress'&&requested.ref===undefined&&findShortcut(requested.keys)){
    // A query-filtered observation may omit its own window from the page.
    // Bind the actual window in both snapshots, never assume a ref number.
    findWindow(a)
    findWindow(b)
  }
  const changed=a.hash!==b.hash
  if(changed)check(compatible(a,b),'tree_changed')
  const popup=requested.ref?.startsWith('@p')
  const visualText=['visualType','confirmSearch'].includes(requested.action)
  if(popup){
    const row=popupTarget(a,b,requested.ref)
    check(row,'overlay_changed')
    requested={...requested,ref:row.ref}
  }else if(visualText){
    check(sameCaret(a,b),'focus_changed')
  }else if(requested.ref!==undefined){
    const prior=a.nodes.find(n=>n.ref===requested.ref)
    const fresh=changed?rebind(a,b,requested.ref):b.nodes.find(n=>n.ref===requested.ref&&same(prior,n))
    check(fresh,'target_changed')
    requested={...requested,ref:fresh.ref}
    if(changed)metrics.rebound=true
  }
  const action=prepare(b,requested)
  if(!visualText&&!action.ref&&(changed||previous.visualHash!==current.visualHash)){
    check(localPixels(previous,current,action,metrics),'pixels_changed')
    metrics.localMatch=true
  }
  return action
}

// A matching delivery can shorten the wait, never replace readback. For web
// edits the keyboard event may also move focus to the field it just wrote.
function matchesEdit(before,ack,action){
  const page=documentScope(before)
  if(!page||page.key!==documentScope(ack.frame)?.key||
    ack.delivery!==(page.web?'pid':'ax'))return false
  const prior=ack.delivery==='pid'?afterWebEdit(before,ack.frame,action.ref):before
  return rebind(prior,ack.frame,action.ref,true)?.value===action.text&&
    compatible(prior,ack.frame,new Map([[action.ref,action.text]]))
}

function stillPending(before,frame,action,web){
  const prior=web?afterWebEdit(before,frame,action.ref):before
  const previous=before.nodes.find(n=>n.ref===action.ref)
  const field=rebind(prior,frame,action.ref,true)
  if(!field||field.value!==previous.value)return false
  // A complete, unchanged document is required even for a read-only retry.
  // A competing edit or a partial value goes straight to verification.
  stable(prior,frame)
  return true
}

export function executor({invoke,root,visual,active,signal,insertions,effects,stats,trace,dispatch,recover,recoverPress,allow,moreWrites,lightReadback=false,earlyUntil=0,delay=180}){
  let current,busy=false
  async function observe(checkClick=false){
    active()
    const value=await invoke('observe_ui',{root:root.ref,mode:visual?'visual':'semantic',
      ...(checkClick===true&&visual?{checkClick:true}:{})})
    active()
    check(same(identity(root),identity(value.frame.root)),'target_changed')
    root=value.frame.root
    trace.mark('observeReady')
    return current=value
  }
  async function readback(ack,before,action){
    root=ack.frame.root
    const start=performance.now(),earlyMs=32
    const ordinary=lightReadback&&!visual&&!stats.recovered&&!stats.readbackLag&&action.action==='setText'&&
      ack.delivery==='ax'&&ack.outcome==='worked'&&independentFields(before).some(n=>n.ref===action.ref)&&
      documentScope(before).key===documentScope(ack.frame)?.key&&same(identity(before.root),identity(root))
    const immediate=ordinary||stats.verified<earlyUntil&&ack.delivery==='ax'&&root.profile===before.root.profile
    const adaptive=moreWrites&&!stats.recovered&&!visual&&delay>earlyMs
    const canProbe=delay&&action.action==='setText'&&ack.outcome==='worked'&&
      (ordinary||(immediate||adaptive)&&matchesEdit(before,ack,action))
    const sample=async deadline=>{
      const left=deadline-(performance.now()-start)
      if(left>0)await sleep(Math.ceil(left),undefined,{signal})
      return observe()
    }
    // AX acknowledgements often omit numeric state. Probe a stateful
    // native control independently and settle an unchanged tree once.
    if(lightReadback&&!visual&&delay&&!stats.recovered&&action.action==='press'&&
        ack.delivery==='ax'&&ack.outcome==='worked'&&same(identity(before.root),identity(root))){
      const scope=documentScope(before),ackScope=documentScope(ack.frame)
      const target=before.nodes.find(n=>n.ref===action.ref)
      if(scope&&!scope.web&&ackScope&&!ackScope.web&&target?.box&&!target.disabled&&
          (target.label||target.identifier)&&['DisclosureTriangle','Row','RadioButton','CheckBox','Switch','ListItem'].includes(target.role)){
        trace.mark('readbackProbe')
        const probe=await sample(0)
        const changed=nativeChange(before,probe.frame,action)
        if(['expansion_changed','selection_changed','value_changed'].includes(changed))return probe
        if(probe.frame.hash!==before.hash||documentScope(probe.frame)?.key!==scope.key)return probe
        trace.mark('readbackLag')
        return sample(delay)
      }
    }
    // Give a submitted query time to replace the suggestion overlay.
    if(!canProbe)return sample(action.action==='confirmSearch'&&delay?Math.max(delay,200):delay)
    // Deadlines are relative to the response, so a slow observation
    // consumes the wait budget. Never shorten the last field's wait.
    if(immediate||(!stats.readbackLag&&moreWrites(before,action))){
      trace.mark(immediate?'readbackProbe':'readbackEarly')
      const probe=await sample(immediate?0:earlyMs)
      // Native AX acknowledgements can contain a transient editor or
      // the old value. Only the independent observation can prove a write.
      if(ordinary){
        const fresh=probe.frame
        if(documentScope(fresh)?.key!==documentScope(before).key)
          throw new Fault('readback_changed')
        if(rebind(before,fresh,action.ref,true)?.value===action.text)return probe
      }
      if(!stillPending(before,probe.frame,action,ack.delivery==='pid'))return probe
      if(immediate){
        if(ordinary){stats.readbackLag=1;trace.mark('readbackLag')}
        return sample(delay)
      }
      stats.readbackLag=1
      trace.mark('readbackLag')
    }
    const settled=await sample(delay)
    if(!stillPending(before,settled.frame,action,ack.delivery==='pid'))return settled
    if(!stats.readbackLag)trace.mark('readbackLag')
    stats.readbackLag=1
    return sample(delay+Math.min(2*delay,240))
  }
  async function executeOne(snapshot,request,validate=()=>{},transition){
    active()
    check(!busy&&current===snapshot,'stale_state')
    const before=current.frame,action=prepare(before,request)
    check(!allow||allow(before,action),'user_restricted')
    const target=before.nodes.find(n=>n.ref===action.ref)
    const visualText=action.action==='visualType'
    if(action.action==='setText'&&target.value===action.text)
      return {next:current,state:'verified',extra:{verified:1},skipped:true}
    if(visualText||action.action==='typeText'){
      const field=visualText?before.caret.box[1]:target.identifier||target.label||[target.parent,target.ref]
      const insertion=digest([identity(root),field,action.text])
      check(!insertions.has(insertion),'already_typed')
      insertions.add(insertion)
    }
    const wire=action.action==='typeText'&&target.value===''&&target.can.includes('setText')
      ?{...action,action:'setText'}:action
    const key=digest([identity(root),{...action,ref:target&&[target.role,target.identifier,target.label,target.box]}])
    active()
    dispatch(key)
    if(transition)check((transition.id?.startsWith('n')&&
      ['selectRow','scrollPage','reveal','openMenu','pickMenu','focus','popup'].includes(transition.op))||action.action==='press'&&
      (transition.op==='ensure'&&target.role==='CheckBox'||transition.op==='choose'&&target.role==='RadioButton')||
      transition.op==='advance'&&action.action==='press'&&target?.role==='Button'&&target.label===transition.label&&/^(下一步|详情|Next|Details)$/iu.test(target.label)||
      transition.op==='find'&&action.action==='keypress'&&findShortcut(action.keys)||
      transition.op==='confirmSearch'&&action.action==='confirmSearch'||
      ['play','resume'].includes(transition.op)&&action.action==='click'&&!action.ref&&action.button==='left'&&
      action.clickCount===(transition.op==='play'?2:1),'invalid_transition')
    const pending=effects.reserve(before,action,transition)
    busy=true
    current=undefined
    stats.attempts++
    stats.unknown++
    try{
      let ack,next,recovered=false
      try{
        ack=await invoke('act_ui',{stateId:before.id,actions:[wire]})
      }catch(e){
        if(!(e instanceof Fault)||!['post_action_observation_failed','target_closed'].includes(e.message)||
            visual||!target?.label&&!target?.identifier)throw e
        const doc=documentScope(before)
        if(!doc)throw e
        active()
        if(wire.action==='setText'&&recover)next=await recover(before)
        else if(wire.action==='press'&&recoverPress&&!transition&&!doc.web&&
          ['DisclosureTriangle','RadioButton','CheckBox','Switch'].includes(target.role)&&
          target.box&&!target.disabled&&rebind(before,before,target.ref)){
          next=await recoverPress(before,wire)
          check(documentScope(next.frame)?.key===doc.key,'readback_changed')
        }else throw e
        recovered=true
      }
      if(ack?.blocked){
        pending?.cancelBeforeSend()
        stats.attempts--;stats.unknown--
        dispatch(undefined)
        return {state:'paused',extra:{reason:ack.blocked}}
      }
      if(!recovered)next=await readback(ack,before,wire)
      // One delivered effect may span multiple paints. Keep the reservation
      // open throughout. Never dispatch again or combine refs across frames.
      let validated=false
      const op=transition?.op
      const resample=async()=>{
        active()
        const first=next.frame
        check(!first.obstructed&&!first.partial&&same(first.size,before.size)&&
          same(identity(first.root),identity(before.root)),'target_changed')
        const fresh=await observe(),last=fresh.frame
        check(last.visual&&!last.partial&&!last.obstructed&&same(last.size,first.size)&&
          same(identity(last.root),identity(first.root)),'target_changed')
        if(first.popup&&last.popup)check(same(first.popup.scope,last.popup.scope),'overlay_changed')
        if(visualText)check(sameSubject(before,first,{allowNew:true}),'subject_changed')
        if(first.caret&&last.caret&&op!=='popup'){
          const [x,y,,h]=first.caret.box,[u,v,,d]=last.caret.box
          check(Math.abs(y-v)<=3&&Math.abs(h-d)<=3&&(visualText?u>=x-3:Math.abs(u-x)<=3),'focus_changed')
        }
        next=fresh
        trace.mark('visualResample')
      }
      if(visual&&visualText){
        const f=next.frame
        const missing=!visualReceipt(before,f,action.text)
        const pending=before.caret.searchStart&&!f.popup&&!atCaret(f,action.text)
        if((missing||pending)&&!f.partial&&!f.obstructed&&editorAllowed(f)&&
          (!f.caret||Math.abs(f.caret.box[1]-before.caret.box[1])<=3)&&
          (!f.popup||f.popup.rows.filter(r=>r.text===action.text).length<=1))await resample()
      }
      if(visual&&['focus','find','popup','play','resume','confirmSearch'].includes(op)){
        try{validate(next);validated=true}catch(error){
          const f=next.frame
          const pending=error instanceof Fault&&(
            (op==='focus'||op==='find')&&!usableCaret(f)&&['focus_unconfirmed','need_visual_focus'].includes(error.message)||
            op==='popup'&&['destination_unverified','inspection_inconclusive'].includes(error.message)||
            op==='confirmSearch'&&error.message==='results_unconfirmed'||
            (op==='play'||op==='resume')&&error.message==='playback_unconfirmed')
          if(!pending)throw error
          await resample()
        }
      }
      let proof
      if(!transition&&!recovered&&pending?.candidate){
        const first=next.frame
        const candidate=pending.candidate(first)
        if(candidate&&(candidate==='output_changed'||!sameSubject(before,first,{allowNew:true})||
            !nativeChange(before,first,action))){
          next=await observe()
          proof=pending.corroborate(first,next.frame)
          check(proof,'readback_changed')
          trace.mark('readbackCorroborated')
        }
      }
      const after=next.frame
      active()
      check(same(identity(before.root),identity(after.root)),'target_changed')
      if(!transition&&!proof)check(sameSubject(before,after,{allowNew:true}),'subject_changed')
      if(recovered&&wire.action==='setText'){
        const expected={...before,nodes:before.nodes.map(n=>n===target?{...n,value:wire.text}:n)}
        check(documentScope(before).key===documentScope(after)?.key&&compatible(afterVisibilityLoss(expected,after),after),'readback_changed')
        next.reconciled=true
      }
      const text=['typeText','setText'].includes(action.action)
      const prior=wire.action==='setText'&&ack?.delivery==='pid'?afterWebEdit(before,after,action.ref):before
      const field=text&&rebind(prior,after,action.ref,true)
      const verified=visualText?visualReceipt(before,after,action.text):
        !!field&&(action.action==='setText'?field.value===action.text:exactInsertion(target.value,field.value,action.text))
      if((text||visualText)&&!verified)
        return {next,state:'unverified',extra:{reason:'text_not_verified',unknown:1,delivery:ack?.delivery}}
      if(!validated)validate(next)
      active()
      if(recovered){stats.recovered=(stats.recovered??0)+1;trace.mark('readbackRecovered')}
      const receipt=transition?pending.confirmTransition():pending?.settle(after,before.root.profile?.receipt,proof)
      if(!pending||receipt)stats.unknown--
      if(verified||receipt){stats.verified++;trace.mark('readbackOK')}
      const state=controlState(after)
      return {next,state:verified||receipt?'verified':'dispatched',effect:verified||receipt||state!==controlState(before)?state:undefined,
        extra:{verified:verified||receipt?1:0,outcome:ack?.outcome,delivery:ack?.delivery,
          ...(recovered?{recoveredReadback:true}:{}),
          ...(pending&&!receipt?{unknown:1}:{}),...(visualText?{visualInput:true}:{}),
          ...(action.ref?.startsWith('@p')?{popupClick:true}:{}),changed:before.hash!==after.hash}}
    }finally{busy=false;pending?.settle()}
  }
  return {observe,executeOne,readback,get current(){return current}}
}
