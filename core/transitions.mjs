import {requireThat as check} from './policy.mjs'
import {digest,identity} from './frame-id.mjs'
import {perFrame,compatible,afterWebEdit,afterPress,afterVisibilityLoss} from './anchors.mjs'
import {documentScope} from './acceleration.mjs'
import {binding,locateGroup,displayedGroup} from './planner-view.mjs'

function assertIdentity(a,b){
  check(digest(identity(a.root))===digest(identity(b.root))&&digest(a.size)===digest(b.size),'target_changed')
  const old=documentScope(a),now=documentScope(b)
  check(old&&now&&(!old.web||old.key===now.key),'document_changed')
}

// Replace only the authorized state delta before comparing the rest. Never
// mask a changed ancestor, another selected object, or a missing order number.
const signature=perFrame(frame=>{
  const paths=new Map()
  const rows=[]
  for(const n of frame.nodes){
    const parent=paths.get(n.parent)
    const key=digest([parent,n.role,n.label,n.identifier])
    paths.set(n.ref,key)
    if(n.role==='StaticText'&&/^(clock|timer|sky-clock)$/i.test(n.identifier)&&/^\d+(?:\.\d+)?$/.test(n.value))continue
    rows.push([key,n.subrole,n.value,n.can,n.disabled,n.selected,n.focus,n.box])
  }
  return digest(rows)
})

export function stable(a,b){
  assertIdentity(a,b)
  check(compatible(a,b)&&signature(a)===signature(b),'tree_changed')
}

// For a single show action, the new group may be seen but never acted
// on. All other runs still require an explicit choice in the user goals.
function withoutReveals(before,after,checkbox,goals,finalRead=false){
  const additions=new Set(finalRead&&goals.length===1?displayedGroup(before,after,checkbox):undefined)
  for(const choose of goals.filter(k=>k.op==='choose')){
    if(locateGroup(before,choose.label))continue
    const group=locateGroup(after,choose.label)
    if(!group)continue
    check(group.group.parent===checkbox.parent&&group.options.some(n=>n.label===choose.value),'unexpected_group')
    check(!group.group.focus&&!group.options.some(n=>n.focus),'focus_changed')
    additions.add(group.group)
    for(const option of group.options)additions.add(option)
  }
  return additions.size?{...after,nodes:after.nodes.filter(n=>!additions.has(n))}:after
}

export function lateReveal(before,after,g,goals,{finalRead=false}={}){
  const current=binding(after,g)
  check(g.op==='ensure'&&g.value&&current.done,'state_unconfirmed')
  const clean=withoutReveals(before,after,current.node,goals,finalRead)
  stable(before,clean)
  return clean!==after
}

export function transitionCheck(before,after,g,goals,{recovered=false,finalRead=false}={}){
  assertIdentity(before,after)
  const old=binding(before,g),current=binding(after,g)
  check(!old.done&&current.done,'state_unconfirmed')
  if(g.op==='expect'){
    const stripped={...after,nodes:after.nodes.filter(n=>n!==current.node)}
    stable(before,stripped)
    return false
  }
  const changed=old.options??[old.node]
  const replacements=current.options??[current.node]
  check(changed.length===replacements.length,'target_changed')
  let base=before
  if(recovered)base=afterVisibilityLoss(before,after)
  else if(g.op==='set')base=afterWebEdit(before,after,old.node.ref)
  else base=afterPress(before,after,old.node,current.node)
  const masked={...base,nodes:base.nodes.map(n=>{
    const index=changed.findIndex(k=>k.ref===n.ref)
    if(index<0)return n
    const next=replacements[index]
    return {...n,value:next.value,selected:next.selected}
  })}
  const clean=g.op==='ensure'&&g.value?withoutReveals(before,after,current.node,goals,finalRead):after
  stable(masked,clean)
  return clean!==after||documentScope(before).key!==documentScope(after).key
}
