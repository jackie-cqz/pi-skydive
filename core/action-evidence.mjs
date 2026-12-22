import {requireThat as check} from './policy.mjs'
import {digest,identity} from './frame-id.mjs'
import {navigationEvidence} from './navigation.mjs'
import {transitionCheck} from './transitions.mjs'
import {searchFocus,atCaret,existingSearch} from './visual.mjs'
import {hasResults,playbackProof} from './playback.mjs'
import {descendants,lists,staticRoles,treeKey,scopedFrame,selectableRows,nodeKey,isSelected,readProperty} from './task-view.mjs'
import {unique} from './planner-view.mjs'
import {literalMatch} from './task-scope.mjs'

const center=([x,y,w,h])=>({x:x+w/2,y:y+h/2})
const eq=(a,b)=>digest(a)===digest(b)
const listFor=(f,label)=>unique(f.nodes.filter(n=>lists.includes(n.role)&&n.label===label))
const expanded=n=>n&&(n.expanded===true||n.value==='1')
export function materialize(c,task){
  const {node,op,g,container,radio,box,item}=c
  const press={action:'press',ref:node.ref}
  const transition={id:'n1',op,label:node.label,container:container?.label}
  switch(op){
    case 'set':return [{action:'setText',ref:node.ref,text:g.value}]
    case 'ensure':case 'choose':return [press,g]
    case 'advance':case 'reveal':return [press,transition]
    case 'selectRow':return [radio?press:{action:'click',...center(node.box)},transition]
    case 'scrollPage':return [{action:'scroll',ref:node.ref,scrollY:3},transition]
    case 'openMenu':return [press,{...transition,name:g.value}]
    case 'popup':return [{action:'click',ref:item.ref},{...transition,label:task.title}]
    case 'pickMenu':return [{action:'click',ref:item.ref},{...transition,label:g.value,container:g.label}]
    case 'find':return [{action:'keypress',keys:['cmd','f']},transition]
    case 'search':return [{action:'visualType',text:task.title}]
    case 'confirmSearch':return [{action:'confirmSearch',text:task.title},transition]
    case 'focus':return [{action:'click',...center(box)},{...transition,box}]
    case 'resume':return [{action:'click',...center(box),clickCount:1},{...transition,label:task.title}]
    case 'play':return [{action:'click',...center(box),clickCount:2},{...transition,label:task.title}]
    default:check(false,'invalid_action')
  }
}

function listEvidence(c,before,after,ledger){
  const list=c.container,next=listFor(after,list.label)
  check(next&&nodeKey(before,list)===nodeKey(after,next)&&eq(list.box,next.box),'list_changed')
  const outside=(frame,container)=>{
    const excluded=new Set(descendants(frame,container))
    const rows=selectableRows(frame,container)
    for(const n of frame.nodes){
      if(n.role!=='Group'||!n.identifier||!rows.some(r=>isSelected(r)&&r.identifier===n.identifier&&r.label===n.label))continue
      const properties=descendants(frame,n)
      check(properties.every(p=>staticRoles.includes(p.role)&&!p.can.length&&!p.picture),'detail_not_bound')
      excluded.add(n)
      for(const p of properties)excluded.add(p)
    }
    return treeKey(frame,n=>excluded.has(n))
  }
  check(outside(before,list)===outside(after,next),'subject_changed')
  const rows=selectableRows(after,next)
  const keys=(f,l)=>selectableRows(f,l).map(n=>nodeKey(f,n))
  const prev=keys(before,list),now=keys(after,next)
  if(c.op==='scrollPage'){
    ledger.pages.add(digest(prev))
    check(now.length&&!ledger.pages.has(digest(now)),'scroll_stalled')
    ledger.scrolls++
    return
  }
  check(eq(prev,now),'list_changed')
  const content=(f,parent)=>descendants(f,parent).map(n=>[nodeKey(f,n),n.box,n.can,n.disabled,
    n.role==='RadioButton'?null:n.value])
  check(eq(content(before,list),content(after,next)),'list_changed')
  const chosen=unique(rows.filter(isSelected))
  check(chosen&&nodeKey(after,chosen)===nodeKey(before,c.node),'selection_unconfirmed')
}

export function verifyAction(c,task,ledger,before,result,transition){
  const f=result.frame
  scopedFrame(f)
  check(eq(identity(before.root),identity(f.root))&&eq(before.size,f.size),'target_changed')
  if(['set','ensure','choose'].includes(c.op))
    return transitionCheck(before,f,c.g,task.goals,{recovered:result.reconciled,finalRead:true})
  if(c.op==='advance'){
    const p=readProperty(f,task)
    check(p&&!f.nodes.some(n=>n.role==='Button'&&n.label===c.node.label),'detail_not_bound')
    check(!f.nodes.some(n=>n.can.includes('setText')||n.can.includes('typeText')),'unexpected_transition')
    ledger.advanced=true
  }else if(c.op==='reveal'){
    const d=unique(f.nodes.filter(n=>n.role==='DisclosureTriangle'&&n.label===c.node.label))
    const list=listFor(f,c.node.label)
    check(expanded(d)&&nodeKey(before,c.node)===nodeKey(f,d)&&list&&list.parent===d.parent&&
      !listFor(before,c.node.label)&&literalMatch(task,list.label),'expand_unconfirmed')
    const added=new Set([d,list,...descendants(f,list)])
    check(treeKey(before,n=>n===c.node)===treeKey(f,n=>added.has(n)),'unexpected_transition')
  }else if(c.op==='selectRow'||c.op==='scrollPage')listEvidence(c,before,f,ledger)
  else if(c.op==='openMenu'||c.op==='pickMenu'){
    const peer=unique(f.nodes.filter(n=>n.role===c.node.role&&n.label===c.node.label))
    check(peer&&nodeKey(before,c.node)===nodeKey(f,peer)&&eq(peer.box,c.node.box),'overlay_changed')
    navigationEvidence(transition,before,f,ledger)
  }
  else if(c.op==='focus'||c.op==='find'){
    check(f.caret?.searchStart||searchFocus(f,f.nodes)?.position==='near'||existingSearch(f,task.title),'focus_unconfirmed')
    ledger.focused=true
  }else if(c.op==='search'){
    check(atCaret(f,task.title)||f.queryEcho?.text===task.title||hasResults(f,task.title),'text_not_verified')
    ledger.typed=true
    ledger.searchStart=!!before.caret?.searchStart
  }else if(c.op==='confirmSearch'||c.op==='popup'){
    check(hasResults(f,task.title),'results_unconfirmed')
    ledger.confirmed=true
  }else if(c.op==='play'||c.op==='resume'){
    check(playbackProof(f,task.title,task.artist),'playback_unconfirmed')
    ledger.played=true
  }else check(false,'invalid_transition')
  return true
}
