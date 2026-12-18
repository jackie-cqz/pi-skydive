import {requireThat as check} from './policy.mjs'
import {digest,identity} from './frame-id.mjs'
import {sameSubject,compatible,afterWebEdit,afterVisibilityLoss} from './anchors.mjs'
import {documentScope} from './acceleration.mjs'
import {binding,locateGroup} from './planner-view.mjs'

function assertIdentity(a,b){
  check(digest(identity(a.root))===digest(identity(b.root))&&digest(a.size)===digest(b.size),'target_changed')
  const old=documentScope(a),now=documentScope(b)
  check(old&&now&&(!old.web||old.key===now.key),'document_changed')
}

// Replace only the authorized state delta before comparing the rest. Never
// mask a changed ancestor, another selected object, or a missing order number.
function signature(frame){
  const paths=new Map()
  const rows=[]
  for(const n of frame.nodes){
    const parent=paths.get(n.parent)
    const key=digest([parent,n.role,n.label,n.identifier])
    paths.set(n.ref,key)
    if(n.role==='StaticText'&&/^(clock|timer|sky-clock)$/i.test(n.identifier)&&/^\d+(?:\.\d+)?$/.test(n.value))continue
    rows.push([key,n.value,n.can,n.disabled,n.selected,n.focus,n.box])
  }
  return digest(rows)
}

export function stable(a,b){
  assertIdentity(a,b)
  check(sameSubject(a,b)&&compatible(a,b)&&signature(a)===signature(b),'tree_changed')
}

export function transitionCheck(before,after,g,goals,recovered=false){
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
  const masked={...base,nodes:base.nodes.map(n=>{
    const index=changed.findIndex(k=>k.ref===n.ref)
    if(index<0)return n
    const next=replacements[index]
    return {...n,value:next.value,selected:next.selected}
  })}
  const additions=new Set()
  if(g.op==='ensure'&&g.value){
    for(const choose of goals.filter(k=>k.op==='choose')){
      if(locateGroup(before,choose.label))continue
      const group=locateGroup(after,choose.label)
      if(!group)continue
      const parent=group.group.parent
      check(parent===current.node.parent&&group.options.some(n=>n.label===choose.value),'unexpected_group')
      additions.add(group.group)
      for(const option of group.options)additions.add(option)
    }
  }
  const clean={...after,nodes:after.nodes.filter(n=>!additions.has(n))}
  stable(masked,clean)
  return !!additions.size||documentScope(before).key!==documentScope(after).key
}
